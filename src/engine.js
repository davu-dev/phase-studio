import { encodeAudio } from './platform/encode.js'
import { devices, commitDevices, stopDevices } from './platform/devices.js'
import { renderOptions } from './strudel/workspace.js'
import { configureCaptures } from './arrange/csoundNotes.js'
import { capturedWindows } from './arrange/played.js'
import { checkpointAt, commitHistory } from './strudel/history.js'
import { joinClock } from './platform/tabClock.js'
import { performancePlan, planRange, enterPerformance, collectPerformance } from './strudel/performance.js'
import { timeAt, cpsAt } from './strudel/clock.js'
import { commitWindow } from './strudel/hooks.js'
import { localSelectors } from './strudel/profile.js'
import { startLanguage } from './strudel/evaluate.js'
import { createSampleHost } from './platform/sampleSources.js'
import { sampleLibrary } from './sampler/buffers.js'
import { resolveVoice, soundKey } from './synthVoices.js'
import { createAudioHost, prepareAudio } from './strudel/audio.js'
import { discardDough } from './strudel/extensions/dough/host.js'
import { voices } from './strudel/instruments.js'
import { drumNames } from './synthDrums.js'
import { createSynth, supportsSound } from './synth.js'
import { regionAt, regionBuffer, regionTicks, scheduleRegion, sourceRate } from './sampler/regions.js'
import { mixLevel, mixTracks } from './project.js'
import { orbitGroup } from './mix/orbits.js'
import { fxReader } from './mix/automation.js'
import { createMixGraph } from './mix/graph.js'
import { encodeStems } from './mix/stems.js'
import { performanceTrace } from './visual/capture.js'
import { previewKey } from './arrange/previews.js'
import { outputTime } from './platform/outputTime.js'
import { patternCode } from './visual/code.js'
import { scoreInput } from './studio/song.js'
import { handoff, playback, renderPlan, sampleRate, scheduleWindow, songEnd } from './studio/transport.js'
import { ticksAt, ticksPerCycle } from './studio/time.js'
import { listenToBeats } from './studio/metronome.js'
import { liveContext, releaseAudio, startTransport } from './liveAudio.js'

// A program handles one request at a time. If user JavaScript stalls, kill
// only that worker. A new edit never overwrites a working live program until
// the first batch of replacement notes has compiled and scheduled.
function openProgram(signal, samples) {
  let session, captured
  function request(data) { return session.request(data) }
  return {
    generation:samples?.generation,
    timing:timing=>request({timing}),
    paint:paint=>request({paint}),
    hydraFrame:hydraFrame=>request({hydraFrame}),
    dispatch:commit=>session.port.postMessage({commit}),
    deliver:commit=>request({commit,acknowledge:true}),
    async compile(song, range) {
      captured=song.mode==='arrange' && song.clips.flatMap((c,index)=>c.performance && !c.muted &&
        (!range || c.start < range.end && c.start + c.length > range.start) ? [{...c,index}] : [])
      await samples.setup()
      session = await startLanguage(signal,samples)
      const metadata = await request({ song: scoreInput(song), run: samples.generation })
      if (captured?.length) await configureCaptures(metadata, captured, samples.reviewOrchestra)
      samples.verifyRegistry()
      // After the last awaited samples() call, tell the worker which
      // selectors can outlast their step. No URLs, grants or bytes cross.
      if (samples.registry.size) {
        const locals = localSelectors(song)
        session.port.postMessage({ sampleNames:[...samples.registry.keys()].filter(name => !locals.has(name)) })
      }
      return metadata
    },
    async query(plan, from, until, recover = false) {
      let windows = plan.scenes ? plan.scenes.windows(from,until) : [...plan.windows(from, until)]
      if (recover && windows.length) windows[0].range.resumeAudio = true
      let batches
      if (captured?.length) {
        windows=capturedWindows(captured,windows,plan.mapped ? plan.grid : plan.bpm)
        batches=[]
        let count=0
        for (const window of windows) {
          const batch=await request(window)
          count+=batch.length
          if (count>65536) throw Error('More than 65,536 events in one captured window. Shorten the range.')
          batches.push(batch)
        }
      } else batches = windows.length === 1
        ? [await request(windows[0])]
        : await request({ windows })
      return windows.flatMap((window, index) => {
        const events = scheduleWindow(plan, window, batches[index])
        for (const event of events) event.pass = plan.passAt(window.output)
        return events
      })
    },
    close() {
      session?.close()
    },
  }
}

export async function compositionReport(input, signal) {
  const worker = await startLanguage(signal)
  try {
    return await worker.request({ composition: input })
  } finally {
    worker.close()
  }
}

// Resume onsets are in score order, oldest first. A short hit can already
// have ended at a seek while still cutting off an earlier, longer voice.
function pruneResumedSamples(events) {
  const groups = new Map()
  let start
  for (const event of events) {
    if (!event.elapsed || !event.canChoke) continue
    if (event.start !== start) {
      start = event.start
      groups.clear()
    }
    const group = event.value.cut ?? event.value.scut
    let held = groups.get(group)
    if (held && (event.value.cut != null || held[0].elapsed !== event.elapsed)) {
      for (const earlier of held) {
        if (event.elapsed >= .01) earlier.samplePlan = undefined
        // A finished trigger has no new voice to schedule the rest of
        // its fade. Restore it on every member of the previous stack.
        else if (!event.samplePlan) earlier.samplePlan.chokeElapsed = event.elapsed
      }
      groups.delete(group)
      held = null
    }
    if (!event.samplePlan) continue
    if (held) held.push(event)
    else groups.set(group, [event])
  }
}

function checkStrudelSound(song, media, event, file) {
  // The sampler skips speed-zero hits without resolving or downloading them.
  if (event.silent || event.value._phaseExtension || event.sample || Number(event.value.speed) === 0) return
  const sound = event.value.s ?? event.value.sound
  if (!sound) return
  const key = soundKey(sound)
  if (voices.has(key)) return
  if (!supportsSound(String(sound), song.patches, song.instruments) ||
      (key.startsWith('gm_') && !media.instruments.has(key) && !song.patches?.some(p=>p.slug===key)))
    throw Object.assign(Error(file.name+': Unavailable Strudel sound “'+sound+'”. Load its samples first.'),{fileId:file.id})
}

// Shared signal path for playback and offline rendering. Track gain follows
// each synth's effects, so muting also silences its delay and reverb tails.
function mixer(context, destination, song, media, levels = Object.create(null), options = {}) {
  const { patches = [] } = song
  const files = new Map(song.patterns.map(p => [p.id, { id: p.id, name: p.name, source: patternCode(p, media.instruments) }]))
  // A neutral bus preserves Strudel's orbit channels and onsets.
  const bus = context.createGain()
  bus.connect(destination)
  const tracks = new Map()
  const channels = mixTracks(song)
  const automate = fxReader(song.lanes)
  const orbits = orbitGroup()
  const clips = new Map(song.clips?.map(clip => [clip.id, clip]))
  const assets = new Map(song.assets?.map(asset => [asset.id, asset]))
  const regions = new Map()
  const captured = new Map()
  const patchesByName = new Set(patches.map(p => p.slug))
  function rack(channel) {
    // Explicit Sound Lab patches keep their own signal path. Every resolved
    // sample, stock oscillator or kit hit uses one SuperDough effects chain.
    const soundLab = createSynth(context, channel, patches, media)
    const audio = createAudioHost(context, channel, media, { ...options, orbits })
    return {
      tap: audio.tap,
      buses: audio.buses,
      trigger(event, onset, cps) {
        const key = soundKey(event.value.s ?? event.value.sound)
        if (event.value._phaseExtension || event.sample || media.instruments.has(key) || (!patchesByName.has(key) &&
            (!key || voices.has(key) || Object.hasOwn(drumNames, key)))) {
          if (!event.replayed) event.value = automate(event.trackId, event.tick, event.value)
          return audio.trigger(event, onset, cps)
        }
        return soundLab.trigger(event.value, onset, event.duration, cps, undefined,
          event.gateLimit, event.elapsed, event.sample, event.samplePlan)
      },
      stop(when) {
        soundLab.stop(when)
        audio.stop(when)
      },
    }
  }
  for (const track of channels) {
    const channel = context.createGain()
    channel.gain.value = levels[track.id] ??
      (options.outputTrack === track.id ? track.volume : mixLevel(track, channels)) ?? 1
    tracks.set(track.id, { channel, synth: rack(channel) })
  }
  const routing = createMixGraph(context, bus, tracks, {...options,lanes:song.lanes,buses:song.buses,master:song.master})
  routing.mix(levels, channels, true)
  function capturedRack(clipId, trackId) {
    if (!captured.has(clipId)) {
      const gain = context.createGain()
      gain.connect(tracks.get(trackId).channel)
      captured.set(clipId, { gain, synth:rack(gain) })
    }
    return captured.get(clipId)
  }
  return {
    track(id, clipId) { return clipId == null ? tracks.get(id)?.channel : capturedRack(clipId, id).gain },
    tap(id) {
      for (const group of [tracks, captured]) {
        for (const { synth } of group.values()) {
          const tap = synth.tap?.(id)
          if (tap) return tap
        }
      }
    },
    mix: routing.mix,
    peak: routing.peak,
    analyse: routing.analyse,
    write: routing.write,
    schedule(events, origin, bpm, trace, plan, from, until) {
      routing.schedule(events,origin,plan,from,until)
      const cps = bpm / 240
      if (events.some(e => e.elapsed && 'samplePlan' in e)) pruneResumedSamples(events)
      for (const event of events) {
        if (event.silent) {
          if (event.csound && event.start + origin >= context.currentTime - .06)
            trace?.queue(event, event.start + origin, event.pass)
          continue
        }
        const { synth:instrument, channel } = tracks.get(event.trackId)
        let synth = instrument
        const time = origin + event.start
        if (event.captured) {
          const replay = capturedRack(event.clipId, event.trackId)
          if (event.volume != null) {
            if (event.initial) replay.gain.gain.setValueAtTime(event.volume,time)
            else replay.gain.gain.setTargetAtTime(event.volume,time,.008)
            continue
          }
          if (event.sampleId && event.sample?.assetId !== event.sampleId)
            throw Error('Captured sample unavailable. Restore the original pinned pack before replay.')
          synth = replay.synth
        }
        if (event.sourceFrame != null) {
          // If a tab wakes up mid-window, recover only missed entries.
          // A long region may already be sounding across many refills.
          const key = (event.launchStart ?? event.pass) + ':' + event.clipId
          const buffer = media.buffers.get(event.value.assetId)
          if (!buffer || regions.has(key)) continue
          const when = Math.max(time, context.currentTime)
          const remaining = event.duration - (when - time)
          if (remaining <= 0) continue
          const clock = plan?.mapped ? plan.grid : bpm
          const tick = event.tick + regionTicks(event.tick,when - time,clock)
          const source = clips.get(event.clipId)
          const clip = event.launchStart == null ? source :
            {...source,start:event.launchStart,length:event.launchEnd-event.launchStart}
          const region = regionAt(clip, assets.get(event.value.assetId), tick, clock)
          if (!region) continue
          region.frames = Math.min(region.frames, remaining * sourceRate(buffer, region))
          const voice = scheduleRegion(context, buffer, region, when, channel, media.reserve)
          regions.set(key, voice)
          voice.source.onended = () => regions.delete(key)
          continue
        }
        const file = files.get(event.fileId)
        event.code = file.source
        for (const loc of event.locations ?? []) {
          if (loc.fileId && loc.fileId !== file.id) loc.code = files.get(loc.fileId)?.source
        }
        checkStrudelSound(song, media, event, file)
        // Skip expired notes if a tab has been suspended, instead of firing
        // the entire backlog on the first available sample.
        if (time < context.currentTime - 0.06) {
          discardDough(event)
          continue
        }
        try {
          const onset = Math.max(time, context.currentTime)
          if ('samplePlan' in event && !event.samplePlan) continue
          if (event.samplePlan && event.elapsed) {
            event.duration = event.samplePlan.length || event.samplePlan.remaining
            event.durationTicks = regionTicks(event.tick,event.duration,plan?.mapped ? plan.grid : bpm)
          }
          const triggered = synth.trigger(event, onset, event.cps ?? cps)
          if (!triggered) discardDough(event)
          if (triggered && trace) {
            event.played = true
            trace.queue(event, onset, event.pass)
          }
        } catch (cause) {
          throw Object.assign(new Error(`${file.name}: ${cause.message}`), { fileId: file.id })
        }
      }
      routing.connectBuses()
    },
    stop(time = context.currentTime, synthRelease = time) {
      for (const voice of regions.values()) voice.stop(time)
      regions.clear()
      media.groups.clear()
      for (const { synth } of tracks.values()) synth.stop(synthRelease)
      for (const { synth } of captured.values()) synth.stop(synthRelease)
      setTimeout(() => {
        routing.close()
        bus.disconnect()
      }, Math.max(0, time - context.currentTime) * 1000 + 80)
    },
  }
}

let context, monitor, analyser, mixBus, print
export async function recordMix() {
  if (!current || !mixBus || print) throw Error('Start playback before recording a live mix.')
  const source = mixBus
  const { startPrint } = await import('./strudel/print.js')
  const take = await startPrint(source,()=>current && source===mixBus && !print)
  print = take
  take.result = take.result.finally(()=>{if(print===take) print=undefined})
  return take
}
let volume = 0.8
let current = null
let pending = null
let lastTrace

let sounding, recording, stoppedTake
const transitions = []

function clockTick(session, now) {
  const seconds = Math.max(0, now - session.origin)
  return session.plan.tickAt(session.plan.dynamic ? seconds : Math.floor(session.plan.ticksAt(seconds)))
}

function enterSession(session, tick, now = session.origin) {
  const { song, tracks } = session
  recording.start ??= tick
  recording.bpm ??= song.bpm
  enterPerformance(recording,session,now)
  if (session.csound) {
    recording.played.requiresCapture = true
    if (session.csound.orchestra.trim()) recording.played.orchestra = session.csound.orchestra
  }
  recording.sampleMap ??= session.sampleMap
  recording.changes.push({ tick, song, tracks, seconds:now-recording.origin })
}

// A successful schedule can be ahead of the audible graph. Retain the
// previous graph's trace and mix until the handoff actually reaches audio.
function advanceTrace() {
  if (!context) return
  const now = context.currentTime
  while (transitions.length && transitions[0].origin <= now) {
    const next = transitions.shift()
    if (sounding) {
      if (recording?.played) collectPerformance(recording,sounding,next.origin)
      sounding.trace.advance(next.origin - (sounding.plan.dynamic ? 0 : .01), sounding.levels)
    }
    sounding = next
    const { song, plan, trace, options } = next
    lastTrace = {
      trace, ...(plan.dynamic && {tempoHistory:plan.tempoHistory,arrangeBpm:song.bpm}), bpm: plan.bpm, patches: [...(song.patches ?? []), ...next.media.instruments.values()].map(({ slug }) => ({ slug })),
      projectId: song.id, mode: song.mode, revision: song.revision,
      preview: song.mode==='arrange'?previewKey(song):undefined,
      from: plan.tickAt(0), loop: song.mode === 'arrange' ? options.loop ?? song.loop : null,
    }
    if (recording && (!recording.waitFor || recording.waitFor === next)) {
      recording.waitFor = undefined
      enterSession(next, lastTrace.from)
    }
  }
  if (!sounding || !lastTrace) return
  const { trace, plan, levels } = sounding
  if (recording?.played) collectPerformance(recording,sounding,now)
  trace.advance(Math.min(now, (transitions[0]?.origin ?? Infinity) - 0.01), levels)
  const output = plan.dynamic ? elapsed(sounding) : Math.min(plan.length, Math.floor(plan.ticksAt(elapsed(sounding))))
  lastTrace.pass = plan.passAt(output)
  lastTrace.end = plan.tickAt(output)
}

export function beginPerformance() {
  if (current && !current.plan.dynamic) throw Error('Switch to Live before capturing a performance.')
  advanceTrace()
  stoppedTake = undefined
  // A queued handoff was scheduled before capture rules applied. Its
  // tracks or tempo may differ, so begin with the final incoming session.
  recording = { changes: [], waitFor: transitions.at(-1) }
  if (sounding && !recording.waitFor) enterSession(sounding, clockTick(sounding, context.currentTime), context.currentTime)
}

export function finishPerformance() {
  if (!recording) {
    const take = stoppedTake
    stoppedTake = undefined
    return take
  }
  advanceTrace()
  const { start, bpm, changes, played } = recording
  const end = sounding && clockTick(sounding, context.currentTime)
  recording = undefined
  if (!played || !(end > start)) return
  return { start, end, bpm, changes, played }
}

function checkSession(song, sampleMap) {
  if (!recording) return
  const first = recording.changes[0]?.song ?? current?.song
  const different = key => first && (song[key].length !== first[key].length ||
    song[key].some((row, i) => row.id !== first[key][i].id))
  // A take copies its first song. Unlike synth knobs, sample edits have
  // no automation lane and must stay fixed throughout the performance.
  const instruments = s => (s.instruments ?? []).map(({name,...settings})=>settings)
  const changed = key => first && song[key] !== first[key] && JSON.stringify(song[key]) !== JSON.stringify(first[key])
  if (song.mode !== 'live' ||
      different('tracks') || different('patches') || different('patterns') ||
      (first && song.instruments !== first.instruments && JSON.stringify(instruments(song)) !== JSON.stringify(instruments(first))) ||
      changed('samplePacks') || changed('sampleLocks') ||
      (first && sampleMap != null && sampleMap !== (recording.sampleMap ?? current?.sampleMap)))
    throw Error('Capture uses a fixed track and sound list. Finish capture before changing tracks, instruments or sample packs.')
}

export function clearPerformanceTrace() {
  lastTrace = undefined
}

// Keep one successful generation, including after Stop. Upcoming notes in
// the scheduler look-ahead are private to that generation.
export function getPreviewTrace(key) {
  advanceTrace()
  if (!key || lastTrace?.preview!==key) return
  return {mode:'arrange',pass:lastTrace.pass,end:lastTrace.end,truncated:lastTrace.trace.truncated,events:lastTrace.trace.events()}
}

export function getPerformanceTrace(projectId) {
  advanceTrace()
  if (!lastTrace || lastTrace.projectId !== projectId) return
  const { trace, tempoHistory, arrangeBpm, preview, ...meta } = lastTrace
  const events = trace.events()
  if (tempoHistory) {
    // The optional visual/code conversion has a fixed clock. Project both
    // ends through elapsed seconds before those editors round to ticks.
    const seconds = tick => timeAt(tick/ticksPerCycle,tempoHistory)
    for (let i=0;i<events.length;i++) {
      const e = events[i]
      const start = seconds(e.tick)
      const gate = e.durationTicks/ticksPerCycle/cpsAt(start,tempoHistory)
      events[i] = {...e,tick:ticksAt(start,arrangeBpm),durationTicks:ticksAt(gate,arrangeBpm)}
    }
    meta.from = Math.floor(ticksAt(seconds(meta.from),arrangeBpm))
    meta.end = Math.ceil(ticksAt(seconds(meta.end),arrangeBpm))
    meta.bpm = arrangeBpm
    meta.converted = true
  }
  return { ...meta, truncated: trace.truncated, events }
}

function enableAudio(signal) {
  const live = liveContext('transport')
  if (context !== live) {
    context = live
    monitor = null
    analyser = context.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.75
    analyser.connect(context.destination)
  }
  if (!monitor) {
    mixBus = context.createGain()
    monitor = context.createGain()
    mixBus.connect(monitor)
    monitor.gain.value = volume
    monitor.connect(analyser)
  }
  return startTransport(context, signal)
}

export function getChannelAnalyser(id) {
  return displaySession()?.graph.analyse(id) ?? null
}
export function getAnalyser(id) {
  if (id != null) return displaySession()?.graph.tap(id)
  return analyser ?? null
}
function elapsed(session) {
  return Math.max(0, context.currentTime - session.origin)
}

export function isPlaying() {
  return current !== null
}

// Arrange uses a fixed grid. Live follows the graph currently reaching the speakers.
function displaySession() {
  if (!current?.plan.dynamic) return current
  advanceTrace()
  return sounding ?? current
}

export function getTick() {
  // A seek retires the old graph before its replacement worker is ready.
  if (!current) return pending?.options.from ?? 0
  return clockTick(displaySession(), context.currentTime)
}

export function getVisualTick() {
  if (!current) return pending?.options.from ?? 0
  return clockTick(displaySession(),outputTime(context))
}

export function monitorBeats() {
  return listenToBeats(()=>({ session:displaySession(),context,monitor }))
}

export function getLiveBpm() {
  const session = displaySession()
  if (session?.plan.dynamic) return session.plan.rateAt(elapsed(session))*240
  if (session?.plan.mapped) return session.plan.grid.bpm(getTick())
  return session?.plan.bpm
}

export async function pauseCheckpoint() {
  const session = displaySession()
  if (!session?.plan.dynamic) return
  const seconds = session.plan.offset+elapsed(session)
  // Position follows the audible graph. A queued replacement already
  // owns the tempo map through the end of the committed lookahead.
  const owner = current
  const checkpoint = checkpointAt(owner,seconds) ?? {seconds,bpm:getLiveBpm()}
  // The lookahead is replayed without hooks. Before retiring this worker,
  // ensure it actually ran the callbacks for that entire prefix.
  if (owner.delivery) {
    let timer
    try {
      await Promise.race([
        owner.delivery,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new DOMException('A Strudel callback stalled during Pause.', 'TimeoutError')), 500)
        }),
      ])
    } catch (error) {
      if (error.name === 'TimeoutError' && owner === current && !pending) stop()
      throw error
    } finally {
      clearTimeout(timer)
    }
    if (current !== owner) throw new DOMException('Playback changed during Pause.', 'AbortError')
  }
  return checkpoint
}

export function getPosition() {
  if (!current) return 0
  const session = displaySession()
  const now=outputTime(context)
  const tick = clockTick(session,now)
  return session.plan.dynamic ? session.plan.offset + Math.max(0,now-session.origin) : session.plan.grid.seconds(tick)
}

function activeDuration(event) {
  if ('samplePlan' in event) return event.samplePlan?.remaining ?? 0
  return Math.max(event.duration, .065)
}

export function getActiveEvents() {
  if (!current) return []
  const session = displaySession()
  const now = outputTime(context) - session.origin
  return session.events.filter(e => (!e.silent || e.csound && e.played) && e.volume == null && e.start <= now && e.start + activeDuration(e) > now)
}

export function getInteractive() {
  const s = current && displaySession()
  return s?.plan.dynamic && s.interactive ? {spec:s.interactive, events:s.events, inputs:s.inputs, plan:s.plan} : null
}

// Draw in the trusted set's own worker. Only pixels and numeric uniforms
// cross back to the editor, and only while this revision is on screen.
export async function paintFrame(spec, width, height) {
  const s = current && displaySession()
  if (!s || s.interactive !== spec) return
  const now=outputTime(context)
  const offset = Math.max(0,now-s.origin)
  return s.program.paint({
    width, height, cycle: clockTick(s, now) / ticksPerCycle,
    seconds: s.plan.offset + offset, cps: s.plan.rateAt(offset), inputs: s.inputs,
  })
}

export async function getHydraFrame(scene, options) {
  const s = current && displaySession()
  if (!s || s.hydra !== scene) return []
  return s.program.hydraFrame({ ...options, cycle: clockTick(s, outputTime(context)) / ticksPerCycle })
}

export function getHydra() {
  return current && displaySession()?.hydra
}

export function getHydraValues() {
  const s = current && displaySession()
  if (!s?.hydra) return []
  const now = Math.max(0,outputTime(context)-s.origin)
  return s.events.findLast(e=>e.start<=now && e.hydraValues)?.hydraValues ?? []
}

export function setLiveControls(values) {
  if (!current?.plan.dynamic) throw Error('Start Strudel Live first.')
  for (const [key,value] of Object.entries(values)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || !Number.isFinite(value))
      throw Error('Expected named numeric Live controls.')
  }
  const {inputs,inputHistory,plan} = current
  if (inputHistory.length >= 65536) throw Error('More than 65,536 Live control changes.')
  Object.assign(inputs,values)
  const last = inputHistory.at(-1)
  if (last?.start === plan.until) last.values = {...inputs}
  else inputHistory.push({start:plan.until,values:{...inputs}})
}

export function setVolume(value) {
  if (!Number.isFinite(value)) return
  volume = Math.max(0, Math.min(1, value))
  monitor?.gain.setTargetAtTime(volume, context.currentTime, 0.01)
}

export function mixPeak(id) {
  return displaySession()?.graph.peak(id) ?? 0
}
export function writeMix(id,name,value) {
  displaySession()?.graph.write(id,name,value)
}

export function setMix(levels, tracks, buses, master) {
  advanceTrace()
  for (const session of new Set([sounding, ...transitions, ...tails])) {
    if (!session) continue
    session.graph.mix(levels, tracks, false, buses, master)
    if (buses || master) session.song={...session.song,buses:buses??session.song.buses,master:master??session.song.master}
    const changed = session.song.tracks.some(t => session.levels[t.id] !== levels[t.id])
    Object.assign(session.levels, levels)
    if (tracks) session.tracks = session.tracks.map(t => tracks.find(row => row.id === t.id) ?? t)
    else session.tracks = session.tracks.map(t => Object.hasOwn(levels, t.id)
      ? { ...t, muted: false, solo: false, volume: levels[t.id] } : t)
    if (recording?.changes.length && session === sounding && (changed || tracks))
      recording.changes.push({ tick: clockTick(session, context.currentTime), tracks: session.tracks,
        seconds:context.currentTime-recording.origin })
  }
  if (pending) {
    Object.assign(pending.levels, levels)
    if (tracks) pending.tracks = tracks
    if (buses) pending.buses=buses
    if (master) pending.master=master
  }
}

function retire(session, when) {
  if (!session) return
  session.plan?.gestures?.stop()
  clearInterval(session.timer)
  session.detach()
  session.control.abort()
  // Synth releases need a lead. Buffer sources must keep playing right
  // up to the replacement graph's origin or the recording drops out.
  session.graph.stop(when, when == null ? undefined : when - 0.01)
}

let audition
export async function previewRegion(buffer, region, control) {
  audition?.abort()
  audition = control
  const ctx = liveContext(control)
  const gain = ctx.createGain()
  gain.gain.value = volume
  gain.connect(ctx.destination)
  let voice
  try {
    await startTransport(ctx, control.signal)
    control.signal.throwIfAborted()
    voice = scheduleRegion(ctx, buffer, region, ctx.currentTime, gain)
    await new Promise(resolve => {
      voice.source.onended = resolve
      control.signal.addEventListener('abort', resolve, { once: true })
    })
  } finally {
    if (audition === control) audition = null
    voice?.stop()
    gain.disconnect()
    releaseAudio(control)
  }
}

export function stop() {
  print?.finish()
  stopDevices()
  audition?.abort()
  if (recording) stoppedTake = finishPerformance()
  else advanceTrace()
  pending?.control.abort()
  pending = null
  retire(current)
  for (const old of tails) retire(old)
  tails.clear()
  sounding = undefined
  transitions.length = 0
  current = null
  releaseAudio('transport')
  // Also silence a previous generation waiting for its scheduled handoff.
  if (monitor) {
    const output = monitor
    monitor = null
    output.gain.setTargetAtTime(0, context.currentTime, 0.004)
    setTimeout(() => output.disconnect(), 80)
  }
}

const tails = new Set()

function commitHooks(session, events) {
  const { program, origin, control, until } = session
  const now = context.currentTime
  commitDevices(session, events, now)
  session.csound?.schedule(events,origin,session.options)
  commitHistory(session,events)
  const ids = []
  const run = session.hooks ??= { generation:program.generation, signal:control.signal }
  run.send = e => {
    const repeated = e.seconds < (session.options.checkpoint?.committed ?? 0) - 1e-9
    ids.push([e.id, !repeated && e.start+origin >= now-.06 ? e.start : null])
  }
  commitWindow(run,{events:events.filter(e=>e.hook),start:0,end:until})
  if (!ids.length) return
  session.delivery = program.deliver({ids,now,origin})
  session.delivery.then(() => {
    session.delivery = undefined
  }, error => {
    if (current !== session) return
    stop()
    session.options.onError?.(error)
  })
}

function drainTails() {
  for (const old of tails) {
    if (context.currentTime >= old.cut+.025) old.control.abort()
    if (context.currentTime > old.endTime) {
      retire(old)
      tails.delete(old)
    }
  }
}

async function refillClock(session, lead = .21) {
  drainTails()
  if (context.state === 'closed') throw Error('Audio clock disconnected. Press Play to restart.')
  if (session.delivery || session.handoffUntil > context.currentTime) return
  if (context.state !== 'running' || session.until > context.currentTime - session.origin + lead) return
  session.sync?.check()
  const lag = elapsed(session)-session.until
  const seconds = Math.min(4, Math.max(.1, Math.ceil(lag*10)/10))
  // Translate an incoming effective wall time into this tab's audio
  // timeline once. Heartbeats repeat the anchor without moving it.
  const point = session.sync?.state
  if (point && point.wall!==session.anchorWall) {
    session.anchorWall=point.wall
    session.anchor={...point,seconds:session.plan.offset+context.currentTime-session.origin+(point.wall-Date.now())/1000}
  }
  const events = await session.plan.next(seconds,session.anchor)
  // A preflighted sample already owns its decoded buffer and playback plan.
  await session.media.preload(events.filter(e => !('samplePlan' in e)))
  if (session !== current) return
  session.graph.schedule(events, session.origin, session.plan.bpm, session.trace, session.plan, session.until, session.plan.until)
  const visible=outputTime(context)-session.origin
  session.events = session.events.filter(e=>e.start+activeDuration(e)>visible).concat(events)
  session.until = session.plan.until
  commitHooks(session,events)
}

function nextWindow(plan, from, step) {
  const end = plan.mapped || plan.scenes ?
    Math.ceil(plan.ticksAt(plan.secondsAt(from) + (plan.scenes ? .16 : 1))) : from + step
  return Math.min(end,plan.length)
}

async function pump(session, lead) {
  if (session.busy || current !== session) return
  advanceTrace()
  const { plan, program, origin, graph, media } = session
  const now = elapsed(session)
  if (plan.dynamic) {
    session.busy = true
    try {
      await refillClock(session, lead)
    } catch (error) {
      if (session !== current) return
      stop()
      session.options.onError?.(error)
    } finally { session.busy = false }
    return
  }
  const cursor = Math.floor(plan.ticksAt(now))
  if (cursor >= plan.length) {
    stop()
    session.options.onEnd?.()
    return
  }
  if (session.until >= plan.length) return
  // A browser can delay a worker reply by a second even while the audio
  // clock is running. Request one window ahead, leaving the lead time for
  // actual audio scheduling unchanged. Pack preflight has its own queue.
  if (plan.scenes && session.until > plan.ticksAt(now + .12)) return
  if (session.until > plan.ticksAt(now + 0.55)) {
    if (!session.prepared.length && !session.nextQuery) {
      const until = nextWindow(plan,session.until,session.step)
      session.nextQuery = program.query(plan, session.until, until)
      // Handle failure when this window is consumed. Stop can cancel it.
      session.nextQuery.catch(() => {})
    }
    return
  }
  session.busy = true
  try {
    // A suspended tab skips the backlog rather than scheduling every missed wrap.
    const from = Math.max(session.until, cursor)
    const queue = session.prepared
    // Consume each checked window exactly once. If a suspended tab skipped
    // some, the mixer can still recover any ongoing audio regions in them.
    while (queue.length && queue[0].until <= from) {
      const missed = queue.shift()
      missed.events.forEach(discardDough)
      if (queue.length) graph.schedule(missed.events.filter(e => e.sourceFrame != null), origin, plan.bpm, null, plan)
    }
    const ready = queue.shift()
    if (ready?.loading) {
      await ready.loading
      if (session!==current) return
      if (elapsed(session)>plan.secondsAt(from))
        throw Error('Samples were late. Retry playback to finish loading the pack before starting.')
    }
    const until = ready?.until ?? nextWindow(plan,from,session.step)
    const query = session.nextQuery
    session.nextQuery = null
    const events = ready?.events ?? await (query && from === session.until
      ? query : program.query(plan, from, until, from > session.until))
    if (!ready) await media.preload(events)
    if (session !== current) return
    graph.schedule(events, origin, plan.bpm, session.trace, plan, from, until)
    session.csound?.schedule(events,origin,session.options)
    const visible=outputTime(context)-session.origin
    session.events = session.events
      .filter(event => event.start + activeDuration(event) > visible)
      .concat(events)
    session.until = until
  } catch (error) {
    if (session !== current) return
    stop()
    session.options.onError?.(error)
  } finally {
    session.busy = false
  }
}

export async function playSong(song, options = {}) {
  audition?.abort()
  if (current?.song.id && song.id && current.song.id !== song.id) stop()
  return start(song, options, Object.create(null))
}

export async function seek(tick) {
  const source = current ?? pending
  if (!source) throw Error('Start playback before seeking.')
  const { song, options, levels } = source
  const checkpoint=source.plan?.dynamic ? checkpointAt(source,undefined,tick) : undefined
  stop()
  return start({ ...song, tracks:source.tracks ?? song.tracks }, { ...options, checkpoint, from: tick, resume: true }, levels)
}

// A slow pack load can move the handoff. Trim elapsed output from the
// existing queue instead of re-running stateful pattern callbacks. The old
// loop may have wrapped into an unchecked part of a different arrangement.
function rebasePrepared(queue, original, plan, media, patches) {
  const tick = plan.tickAt(0)
  const delta = tick - original.tickAt(0)
  if (delta < 0 || delta >= queue.at(-1).until)
    throw Error('Update moved outside the prepared sample range. The previous performance is still playing. Retry Update.')
  if (!delta) return
  const offset = original.secondsAt(delta)
  const patchSlugs = new Set(patches?.map(p => p.slug))
  const held = []
  for (const window of queue) {
    window.until -= delta
    window.events = window.events.filter(event => {
      event.start -= offset
      if (event.start >= -1e-9) {
        event.start = Math.max(0, event.start)
        return true
      }
      const age = -event.start
      if (age >= event.gateLimit && !event.canChoke) {
        discardDough(event)
        return false
      }
      if (event.sourceFrame == null) {
        const value = event.value
        const key = soundKey(value.s ?? value.sound)
        const instrument = media.instruments.get(key)
        const voice = resolveVoice(value, key, instrument ?? event.sample ?? patchSlugs.has(key))
        if (!voice || voice.drum || (!event.canChoke && !event.samplePlan && age >= event.duration)) {
          discardDough(event)
          return false
        }
      }
      const duration = Math.max(0, event.duration - age)
      const resumed = { ...event, start: 0, tick, duration, durationTicks: regionTicks(tick,duration,plan.mapped ? plan.grid : plan.bpm),
        elapsed: (event.elapsed ?? 0) + age, gateLimit: event.gateLimit - age }
      if (age >= event.gateLimit) {
        resumed.samplePlan = undefined
        resumed.chokeOnly = true
      } else if (event.samplePlan) {
        resumed.sampleGate = event.samplePlan.gate
        resumed.samplePlan = media.plan(resumed)
      }
      held.push(resumed)
      return false
    })
  }
  while (queue[0].until <= 0) queue.shift()
  if (held.length + queue[0].events.length > 2048) throw Error('Too many simultaneous events. Reduce pattern density.')
  queue[0].events.unshift(...held)
}

async function start(song, options, levels) {
  const { signal, loop } = options
  signal?.throwIfAborted()
  pending?.control.abort()
  const control = new AbortController()
  const cancel = () => {
    if (current?.control === control) stop()
    else control.abort()
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const detach = () => signal?.removeEventListener('abort', cancel)
  pending = { control, levels, song, options }
  let graph
  try {
    checkSession(song)
    const samples = (options.sampleHost ?? createSampleHost()).begin(song, { ...options, signal: control.signal })
    const program = openProgram(control.signal, samples)
    const cycle = loop === undefined ? song.loop : loop
    const range = { start: options.scenes ? 0 : Math.min(options.from ?? 0, cycle?.start ?? Infinity), end: cycle?.end ?? Infinity }
    const compiling = performance.now()
    const [, metadata] = await Promise.all([
      enableAudio(control.signal), program.compile(song, range),
      prepareAudio(context),
    ])
    const compileMs = performance.now() - compiling
    control.signal.throwIfAborted()
    const dynamic = song.mode === 'live'
    let csound
    if (metadata.csound) {
      if (recording?.played && (recording.played.orchestra ?? '') !== metadata.csound.orchestra)
        throw Error('Finish the current take before changing the Csound orchestra.')
      const { openCsound } = await import('./strudel/csoundHost.js')
      csound = await openCsound(context,metadata.csound,song,control.signal,range)
      metadata.csound.returns = csound.latencies
      if (csound.latencies.some(r => r.estimated)) options.onWarning?.(Error('Csound calibration unavailable. Using a 45 ms return estimate.'))
    }
    const { bpm } = metadata
    const sampleMap = samples.mapSignature()
    checkSession(song, sampleMap)
    const step = Math.ceil(ticksAt(1, bpm))
    const media = sampleLibrary(context, song, { ...options, signal: control.signal, samples })
    const previous = options.from === undefined ? current : null
    const assets = new Map(song.assets?.map(asset => [asset.id, asset]))
    // A seek can start before the loop or in its middle. Preflight the
    // initial pass plus every later wrap, ignoring one-shot silence.
    async function preloadRegions(plan) {
      const first = plan.scenes ? 0 : Math.min(plan.tickAt(0), cycle?.start ?? Infinity)
      for (const clip of song.clips) {
        if (!clip.assetId || clip.muted || clip.start >= plan.end) continue
        const asset = assets.get(clip.assetId)
        if (!regionAt(clip, asset, Math.max(first, clip.start), plan.mapped ? plan.grid : bpm)) continue
        const buffer = await media.load(clip.assetId)
        control.signal.throwIfAborted()
        if (!buffer) throw Error('Relink ' + asset.name + ' in Sample library before playing this arrangement.')
        regionBuffer(context, buffer, clip.region, media.reserve)
      }
    }
    const prepared = []
    const background = []
    const hasPacks = samples.registry.size > 0
    // Removing the last pack can strand a later banked clip. A bank token
    // also opts replacements into checking the actual queried events. It
    // never identifies a sound or authorizes a request on its own.
    const preflight = hasPacks || (previous && (previous.hasPacks ||
      song.patterns.some(p => /\bbank\b/.test(p.source))))
    function entryPoint(lead) {
      const replacement = previous && handoff(previous, elapsed(previous), lead)
      const plan = playback(song, bpm, {
        from: replacement?.from ?? options.from, loop, resume: !!replacement || options.resume,
        recording: !!options.recordPass || !!options.scenes,
      })
      if (options.scenes) plan.scenes = options.scenes
      return { plan, time: replacement?.time }
    }
    // Check one reachable Arrange traversal at normal query cadence.
    // Ordinary pack-free playback keeps the original single-window startup.
    async function prepare({ plan }) {
      await preloadRegions(plan)
      const entry = plan.tickAt(0)
      const scoreEnd = options.recordPass ? Math.max(entry + step, songEnd(song)) : plan.end
      const end = preflight && !plan.scenes ? scoreEnd - Math.min(entry, cycle?.start ?? entry) : nextWindow(plan,0,step)
      if (plan.secondsAt(Math.min(end,plan.length)) > 4096)
        throw Error('Sample preflight exceeds 4,096 windows. Shorten the range.')
      let count = 0, bytes = 0, warm
      for (let from = 0; from < Math.min(end, plan.length);) {
        control.signal.throwIfAborted()
        const until = nextWindow(plan,from,step)
        const events = await program.query(plan, from, until)
        // Keep a full bar in hand from the actual entry (including seeks).
        // Validate replacement graphs and recording passes in full up front.
        const defer=from>=ticksPerCycle && preflight && !previous && !csound && !options.recordPass &&
          !options.eagerSamples && (warm ??= samples.canWarm?.() ?? false) &&
          events.every(e=>!e.value?.FX && !e.value?.ir && e.sourceFrame==null)
        if (!defer) await media.preload(events)
        if (preflight) {
          count += events.length
          bytes += JSON.stringify(events).length * 2
          if (count > 65536 || bytes > 32 * 1024 * 1024)
            throw Error('Sample preflight exceeds 65,536 events or 32 MiB. Shorten the range or reduce density.')
        }
        const window={until,events}
        prepared.push(window)
        if (defer) background.push(window)
        from = until
      }
    }
    // A late query must not move a stale tick forward in audio time. Retry
    // once with a wider lead, keeping the previous performance on failure.
    const midiClock = dynamic && devices.midiClock()
    if (midiClock && options.sync) throw Error('Turn off tab sync before following MIDI clock.')
    const sync = midiClock || (dynamic && options.sync ? await joinClock(control.signal) : null)
    control.signal.throwIfAborted()
    const routes = dynamic && new Map(song.patterns.map(p => [p.id, p.homeTrackId]))
    const canReplay = e => routes.get(e.fileId) === e.trackId
    let checkpoint = dynamic && !previous?.plan.dynamic && !sync ? options.checkpoint : undefined
    if (checkpoint?.history) {
      // An editor deletion can precede Pause without a live handoff.
      const { history } = checkpoint
      checkpoint = { ...checkpoint, history:{ ...history, events:history.events.filter(canReplay) } }
    }
    const inputs = {...(previous?.inputs ?? options.checkpoint?.inputs)}
    // Slider edits are written back to the source. A fresh evaluation must
    // take typed defaults from that source, not stale controls from the last run.
    if (previous) for (const key of Object.keys(inputs)) if (/^ui(Slider|Beat|Key)_/.test(key)) delete inputs[key]
    async function prepareClock() {
      let replacement, time, rate=bpm
      if (previous?.plan.dynamic) {
        // A cold worker or a newly registered sample pack can take longer
        // than the usual 210 + 100 ms lead. Queue ordinary refills on the
        // old graph, respecting hooks and keeping the handoff on an onset.
        const newPacks = hasPacks && sampleMap !== previous.sampleMap
        const lead = newPacks ? .5 : .42
        let refills = newPacks ? 5 : compileMs > 310 ? 3 : 0
        while (true) {
          if (!previous.busy && !previous.delivery) {
            if (!refills || previous.origin + previous.until >= context.currentTime + lead) break
            refills--
            pump(previous, lead)
          }
          await new Promise(resolve=>setTimeout(resolve,5))
          control.signal.throwIfAborted()
        }
        previous.handoffUntil = previous.origin + previous.until - .07
        const {plan,until,origin} = previous
        const seconds = plan.offset + until
        replacement = {history:plan.tempoHistory.filter(p=>p.seconds<=seconds),seconds,cycle:plan.cycle}
        time = origin + until
        if (!metadata.tempoFileId && song.bpm === previous.song.bpm) rate=plan.rateAt(until)*240
      } else if (sync?.state) {
        const {cycle,cps,wall,seconds} = sync.state
        const lead = Math.max(.15,(wall-Date.now())/1000)
        const delta = (Date.now()-wall)/1000 + lead
        time = context.currentTime+lead
        replacement = {cycle:cycle+delta*cps,seconds:seconds+delta,history:[]}
        rate = cps*240
      }
      const plan = await performancePlan(program,rate,{
        from:replacement ? 0 : options.from, replacement, inputs, synced:!!sync,
        checkpoint,
      })
      const events = await plan.next(.2)
      await media.preload(events)
      // An empty replacement checks the next onset within one cycle.
      // A dominant hook already has an onset, even without synth output.
      // Packs can select a different sample on a later cycle, so always
      // check their bounded interval before replacing the playing graph.
      const empty = !events.some(e => !e.silent || e.hook)
      if (!checkpoint && (preflight || (previous && empty))) {
        const cycles = preflight ? Math.min(song.loopCycles ?? 4, 8) : 1
        const future = await plan.preflight(cycles, !preflight)
        await media.preload(future)
        const files = new Map(song.patterns.map(p => [p.id, p]))
        for (const event of future) checkStrudelSound(song, media, event, files.get(event.fileId))
      }
      prepared.push({events,until:plan.until})
      return {plan,time}
    }
    const started = context.currentTime
    let batch = dynamic ? await prepareClock() : entryPoint(0.06)
    if (!dynamic) await prepare(batch)
    control.signal.throwIfAborted()
    if (!dynamic && previous && batch.time < context.currentTime + 0.035) {
      const retry = entryPoint(Math.min(0.35, context.currentTime - started + 0.06))
      if (preflight) {
        rebasePrepared(prepared, batch.plan, retry.plan, media, song.patches)
      } else {
        for (const window of prepared) window.events.forEach(discardDough)
        prepared.length = 0
        await prepare(retry)
        control.signal.throwIfAborted()
      }
      batch = retry
    }
    const { plan, time } = batch
    const { until, events } = prepared.shift()
    checkSession(song, sampleMap)
    const trace = performanceTrace([...(song.patches ?? []), ...media.instruments.values()])
    const channels = mixTracks(song)
    for (const track of channels) levels[track.id] ??= mixLevel(track, channels)
    const tracks = song.tracks.map(t => pending.tracks?.find(row => row.id === t.id) ?? t)
    if(pending.buses || pending.master) song={...song,buses:pending.buses??song.buses,master:pending.master??song.master}
    graph = mixer(context, mixBus, { ...song, tracks }, media, levels, {
      bpm: plan.dynamic ? plan.rateAt(0) * 240 : bpm,
    })
    csound?.connect(graph)
    if (time != null && time < context.currentTime + 0.015)
      throw Error('Update took too long. The previous performance is still playing. Retry Update.')
    if (dynamic && previous && (previous !== current || previous.plan.dynamic && previous.origin + previous.until !== time))
      throw Error('Update crossed the next scheduling window. The previous performance is still playing. Retry Update.')
    // Schedule the worklet only after compilation and sample preloading.
    // The count-in and backing track share the same absolute downbeat.
    const origin = options.recordPass
      ? options.recordPass({ context, mixBus, monitor, bpm:plan.bpm, plan })
      : time ?? context.currentTime + (dynamic || csound ? .11 : .035)
    graph.schedule(events, origin, bpm, trace, plan, 0, until)
    if (!dynamic) csound?.schedule(events,origin,options)
    control.signal.throwIfAborted()
    if (time != null && origin <= context.currentTime)
      throw Error('Update took too long. The previous performance is still playing. Retry Update.')
    advanceTrace()
    samples.commit()
    let history = checkpoint?.history
    if (dynamic && previous?.plan.dynamic) {
      // The retiring mixer can finish its voices, but replay and capture
      // must never send a removed file or track to its replacement.
      history = previous.history
      const removed = [...previous.routes].some(([id, trackId]) => routes.get(id) !== trackId)
      if (history && (removed || history.end > plan.offset+1e-9)) {
        const retained = history.events.filter(e => e.seconds < plan.offset && canReplay(e))
        history = { ...history, events:retained, end:plan.offset }
      }

      // The old graph owns every onset up to lastEnd. Let held voices finish
      // there, while only the new graph can issue a subsequent onset.
      clearInterval(previous.timer)
      previous.detach()
      previous.cut = origin
      previous.endTime = origin + 2
      for (const e of previous.events) {
        if (!e.played) continue
        const start = e.start+previous.origin-origin
        previous.endTime = Math.max(previous.endTime, origin+start+activeDuration(e)+2)
        if (start+activeDuration(e)>0 && canReplay(e)) events.push({...e,start,hook:false,carried:true})
      }
      tails.add(previous)
    } else retire(current, origin)
    const session = {
      control, detach, program, graph, media, origin, plan, until, step, events, prepared, hasPacks, sampleMap,
      song, options, levels, trace, tracks, inputs, inputHistory:[],sync, routes, history,
      csound, interactive:metadata.interactive, hydra:metadata.hydra,
    }
    transitions.push(session)
    current = session
    if (background.length) {
      // A single ordered queue preserves sample selection and memory budgets.
      // The scheduler joins the same promise instead of loading a hit twice.
      let next=Promise.resolve()
      for(const window of background) {
        window.loading=next=next.then(()=>{
          control.signal.throwIfAborted()
          return media.preload(window.events)
        })
      }
      next.catch(error=>{
        if(current!==session || control.signal.aborted) return
        stop()
        options.onError?.(error)
      })
    }
    metadata.startup={milliseconds:Math.round(performance.now()-compiling),backgroundWindows:background.length}
    session.anchorWall=sync?.state?.wall
    if (sync?.commit && (previous || !sync.state)) {
      session.anchorWall=Date.now()+1000*(origin-context.currentTime)
      sync.commit({wall:session.anchorWall,cycle:plan.tickAt(0)/ticksPerCycle,
        seconds:plan.offset,cps:plan.rateAt(0)})
    }
    if (dynamic) {
      metadata.bpm = plan.rateAt(0)*240
      commitHooks(session,events)
    }
    session.timer = setInterval(() => pump(session), dynamic || plan.scenes ? 20 : 50)
    return metadata
  } catch (error) {
    detach()
    control.abort()
    graph?.stop()
    throw error
  } finally {
    if (pending?.control === control) pending = null
    if (!pending && !current) releaseAudio('transport')
  }
}

// Schedule in short sections so that multi-minute songs do not allocate
// every oscillator, envelope and filter up front. Engines without offline
// suspend/resume can render the same graph in a single pass.
async function bounce(context, program, graph, media, plan, signal, progress, csound) {
  const { bpm, length } = plan
  const chunk = plan.dynamic ? 3 : Math.ceil(bpm / 240 * 3) * ticksPerCycle
  const nextChunk = from => plan.mapped ? Math.ceil(plan.ticksAt(plan.secondsAt(from)+3)) : from + chunk
  const canPause = typeof context.suspend === 'function' && typeof context.resume === 'function'
  // The WASM renderer needs the whole score. Reuse the same draws for
  // ordinary voices so composed and random patterns are evaluated once.
  let batches = plan.batches
  if (csound) {
    const { renderCsound } = await import('./strudel/csoundHost.js')
    if (!plan.dynamic) {
      batches = []
      let bytes = 0
      for (let from = 0; from < length; from = nextChunk(from)) {
        signal.throwIfAborted()
        const events = await program.query(plan, from, Math.min(nextChunk(from), length))
        bytes += JSON.stringify(events).length * 2
        if (bytes > 64 * 1024 * 1024) throw Error('Csound event trace exceeds 64 MiB. Shorten the render range.')
        batches.push(events)
      }
    }
    await renderCsound(context, graph, csound, batches, signal)
  }
  let rendering
  try {
    for (let from = 0; plan.dynamic ? plan.batches.length : from < length; from = nextChunk(from)) {
      signal.throwIfAborted()
      const to = plan.dynamic && plan.batches.length===1 ? length : Math.min(nextChunk(from), length)
      const events = batches ? batches.shift() : await program.query(plan, from, to)
      await media.preload(events)
      signal.throwIfAborted()
      graph.schedule(events, 0, bpm, null, plan, from, to)
      if (canPause || to === length) {
        const pause = to < length ? context.suspend((plan.dynamic ? to : plan.secondsAt(to)) - 0.1) : null
        if (rendering) await context.resume()
        else rendering = context.startRendering()
        if (pause) await Promise.race([pause, rendering])
      }
      signal.throwIfAborted()
      progress(from / length)
    }
    return await rendering
  } catch (error) {
    // Release a paused OfflineAudioContext on cancellation or a later error.
    if (rendering && context.state === 'suspended') context.resume().catch(() => {})
    throw error
  }
}

export async function renderSong(song, {
  range,
  format = 'wav', rate = sampleRate, channels = 2, polyphony = 128, normalize = true,
  tailSeconds = 0, outputTrack, outputReturn, sourceTracks, rawTrack, stems,
  readAsset,
  sampleHost = createSampleHost(),
  onProgress,
  onWarning,
  onPlan,
  signal = new AbortController().signal,
} = {}) {
  if (!['wav', 'mp3'].includes(format)) throw new Error('Choose WAV or MP3.')
  const samples = sampleHost.begin(song, { signal, readAsset })
  const program = openProgram(signal, samples)
  const mediaLifetime = new AbortController()
  let buffer
  try {
    onProgress?.(0)
    const metadata = await program.compile(song, range)
    const plan = song.mode === 'live'
      ? await planRange(program,song,metadata.bpm,range) : renderPlan(song, metadata.bpm, range)
    // Keep the event window fixed. Extra frames let the already scheduled
    // voices and effects decay without querying another cycle or clip.
    const seconds = plan.seconds + tailSeconds
    const options = renderOptions({rate, channels, polyphony, format}, seconds)
    const { frames } = options
    onPlan?.({ ...metadata, frames, seconds, rate, channels, ...(plan.dynamic && {tempoHistory:plan.tempoHistory}) })
    signal.throwIfAborted()
    if (sourceTracks && plan.dynamic) {
      // Keep the whole Strudel namespace and its tempo changes. Resolve
      // sounds only for the selected part and its sidechain / bus sources.
      plan.batches = plan.batches.map(events => events.filter(event => {
        if (sourceTracks.has(event.trackId)) return true
        discardDough(event)
        return false
      }))
    }
    const width = stems ? stems.length * 2 : channels
    if(stems && (width>32 || width<2 || width*frames>96000000))
      throw Error('Use up to 16 stereo stems including shared effects. Group tracks or shorten the range.')
    const offline = new OfflineAudioContext(width, frames, rate)
    await prepareAudio(offline)
    signal.throwIfAborted()
    // Fade the very end, including any explicitly requested tail.
    const output = offline.createGain()
    output.gain.setValueAtTime(1, Math.max(0, seconds - 0.005))
    output.gain.linearRampToValueAtTime(0, seconds)
    output.connect(offline.destination)
    const media = sampleLibrary(offline, song, {
      readAsset, signal: AbortSignal.any([signal, mediaLifetime.signal]), onWarning, samples,
    })
    const graph = mixer(offline, output, song, media, undefined, {
      ...options, outputTrack, outputReturn, rawTrack, stems, bpm: plan.dynamic ? plan.rateAt(0) * 240 : plan.bpm,
    })
    buffer = await bounce(offline, program, graph, media, plan, signal, p => onProgress?.(0.05 + 0.6 * p), metadata.csound)
  } finally {
    mediaLifetime.abort()
    program.close()
  }
  signal.throwIfAborted()
  onProgress?.(0.65)
  const progress = p => onProgress?.(0.65 + 0.35 * p)
  const blob = stems
    ? await encodeStems(buffer,stems,signal,progress)
    : await encodeAudio(buffer, format, normalize, signal, progress)
  signal.throwIfAborted()
  samples.commit()
  onProgress?.(1)
  return blob
}
