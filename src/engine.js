import { createSampleHost } from './platform/sampleSources.js'
import { sampleLibrary } from './sampler/buffers.js'
import { resolveVoice, soundKey } from './synthVoices.js'
import { createSynth, supportsSound } from './synth.js'
import { regionAt, scheduleRegion } from './sampler/regions.js'
import { mixLevel, mixTracks } from './project.js'
import { performanceTrace } from './visual/capture.js'
import { patternCode } from './visual/code.js'
import { scoreInput } from './studio/song.js'
import { handoff, playback, renderPlan, sampleRate, scheduleWindow } from './studio/transport.js'
import { secondsAt, ticksAt, ticksPerCycle } from './studio/time.js'
import { liveContext, releaseAudio, startTransport } from './liveAudio.js'

// A program handles one request at a time. If user JavaScript stalls, kill
// only that worker. A new edit never overwrites a working live program until
// the first batch of replacement notes has compiled and scheduled.
function openProgram(signal, samples) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' })
  const { port1: port, port2 } = new MessageChannel()
  worker.postMessage(null, [port2])
  const close = () => {
    port.close()
    worker.terminate()
  }
  signal.addEventListener('abort', close, { once: true })

  function request(data) {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      let remaining = 8000, started, timeout, waiting = 0, finished = false
      function resume() {
        started = performance.now()
        timeout = setTimeout(() =>
          finish(reject, new Error('Pattern timed out. Check for infinite loops or very dense sequences.')), remaining)
      }
      resume()
      const abort = () => finish(reject, signal.reason)
      function finish(done, value) {
        finished = true
        signal.removeEventListener('abort', abort)
        clearTimeout(timeout)
        port.onmessage = worker.onerror = null
        done(value)
      }
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = (e) => finish(reject, new Error(e.message || 'Unable to load the Strudel engine.'))
      port.onmessage = async ({ data }) => {
        if (data.sampleRequest) {
          const {run, id, spec, base, reset} = data.sampleRequest
          if (!samples || samples.generation !== run) return
          // Count JavaScript time separately from permission, I/O and decode.
          if (!waiting++) {
            clearTimeout(timeout)
            remaining -= performance.now() - started
          }
          let error
          try {
            if (reset) samples.resetLoadedSounds()
            else await samples.registerSamples(spec, base)
          } catch (cause) {
            error = cause.message
          }
          if (finished || signal.aborted) return
          if (!--waiting) resume()
          port.postMessage({ sampleResponse: { run, id, error } })
          return
        }
        if (data.error != null) {
          finish(reject, Object.assign(new Error(data.error), { fileId: data.fileId, line: data.line }))
        } else {
          finish(resolve, data.result)
        }
      }
      port.postMessage(data)
    })
  }

  return {
    composition(input) {
      return request({ composition: input })
    },
    async compile(song) {
      await samples.setup()
      const metadata = await request({ song: scoreInput(song), run: samples.generation })
      samples.verifyRegistry()
      // After the last awaited samples() call, tell the worker which
      // selectors can outlast their step. No URLs, grants or bytes cross.
      if (samples.registry.size) port.postMessage({ sampleNames:[...samples.registry.keys()] })
      return metadata
    },
    async query(plan, from, until, recover = false) {
      const windows = [...plan.windows(from, until)]
      if (recover && windows.length) windows[0].range.resumeAudio = true
      const batches = windows.length === 1
        ? [await request(windows[0])]
        : await request({ windows })
      return windows.flatMap((window, index) => {
        const events = scheduleWindow(plan, window, batches[index])
        for (const event of events) event.pass = plan.passAt(window.output)
        return events
      })
    },
    close() {
      signal.removeEventListener('abort', close)
      close()
    },
  }
}

export async function compositionReport(input, signal) {
  const worker = openProgram(signal)
  try {
    return await worker.composition(input)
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

// Shared signal path for playback and offline rendering. Track gain follows
// each synth's effects, so muting also silences its delay and reverb tails.
function mixer(context, destination, song, media, onWarning, levels = Object.create(null)) {
  const { patches = [] } = song
  const files = new Map(song.patterns.map(p => [p.id, { id: p.id, name: p.name, source: patternCode(p) }]))
  const bus = context.createDynamicsCompressor()
  bus.threshold.value = -9
  bus.knee.value = 6
  bus.ratio.value = 5
  bus.attack.value = 0.003
  bus.release.value = 0.15
  bus.connect(destination)
  const tracks = new Map()
  const warned = new Set()
  const channels = mixTracks(song)
  const clips = new Map(song.clips?.map(clip => [clip.id, clip]))
  const assets = new Map(song.assets?.map(asset => [asset.id, asset]))
  const regions = new Map()
  for (const track of channels) {
    const channel = context.createGain()
    channel.gain.value = levels[track.id] ?? mixLevel(track, channels) ?? 1
    channel.connect(bus)
    tracks.set(track.id, { channel, synth: createSynth(context, channel, patches, media) })
  }
  return {
    mix(levels) {
      for (const [id, { channel }] of tracks) {
        if (Object.hasOwn(levels, id) && Number.isFinite(levels[id])) {
          channel.gain.setTargetAtTime(Math.max(0, Math.min(1, levels[id])), context.currentTime, 0.008)
        }
      }
    },
    schedule(events, origin, bpm, trace) {
      const cps = bpm / 240
      if (events.some(e => e.elapsed && 'samplePlan' in e)) pruneResumedSamples(events)
      for (const event of events) {
        const { synth, channel } = tracks.get(event.trackId)
        const time = origin + event.start
        if (event.sourceFrame != null) {
          // If a tab wakes up mid-window, recover only missed entries.
          // A long region may already be sounding across many refills.
          const key = event.pass + ':' + event.clipId
          const buffer = media.buffers.get(event.value.assetId)
          if (!buffer || regions.has(key)) continue
          const when = Math.max(time, context.currentTime)
          const remaining = event.duration - (when - time)
          if (remaining <= 0) continue
          const tick = event.tick + ticksAt(when - time, bpm)
          const region = regionAt(clips.get(event.clipId), assets.get(event.value.assetId), tick, bpm)
          if (!region) continue
          region.frames = Math.min(region.frames, remaining * buffer.sampleRate)
          const voice = scheduleRegion(context, buffer, region, when, channel)
          regions.set(key, voice)
          voice.source.onended = () => regions.delete(key)
          continue
        }
        const file = files.get(event.fileId)
        event.code = file.source
        const sound = event.value.s
        if (!event.sample && onWarning && sound && !warned.has(sound) && !supportsSound(String(sound), patches, song.instruments)) {
          warned.add(sound)
          const message = `${file.name}: Sound “${sound}” is missing. Using a fallback voice.`
          onWarning(Object.assign(new Error(message), { fileId: file.id }))
        }
        // Skip expired notes if a tab has been suspended, instead of firing
        // the entire backlog on the first available sample.
        if (time < context.currentTime - 0.06) continue
        try {
          const onset = Math.max(time, context.currentTime)
          if ('samplePlan' in event && !event.samplePlan) continue
          if (event.samplePlan && event.elapsed) {
            event.duration = event.samplePlan.length || event.samplePlan.remaining
            event.durationTicks = ticksAt(event.duration, bpm)
          }
          const triggered = synth.trigger(event.value, onset, event.duration, cps, undefined,
            event.gateLimit, event.elapsed, event.sample, event.samplePlan)
          if (triggered && trace) trace.queue(event, onset, event.pass)
        } catch (cause) {
          throw Object.assign(new Error(`${file.name}: ${cause.message}`), { fileId: file.id })
        }
      }
    },
    stop(time = context.currentTime, synthRelease = time) {
      for (const voice of regions.values()) voice.stop(time)
      regions.clear()
      media.groups.clear()
      for (const { synth } of tracks.values()) synth.stop(synthRelease)
      setTimeout(() => bus.disconnect(), Math.max(0, time - context.currentTime) * 1000 + 80)
    },
  }
}

let context, monitor, analyser
let volume = 0.8
let current = null
let pending = null
let lastTrace

let sounding, recording, stoppedTake
const transitions = []

function clockTick(session, now) {
  return session.plan.tickAt(Math.floor(ticksAt(Math.max(0, now - session.origin), session.plan.bpm)))
}

function enterSession(session, tick) {
  const { song, plan, tracks } = session
  recording.start ??= tick
  recording.bpm ??= plan.bpm
  recording.sampleMap ??= session.sampleMap
  recording.changes.push({ tick, song, tracks })
}

function collectPlayed(session, end) {
  const { changes, trace } = recording
  const from = changes.findLast(c => c.song).tick
  trace.events.push(...session.trace.events().filter(e => e.tick >= from && e.tick < end)
    .map(e => ({ ...e, durationTicks: Math.min(e.durationTicks, end - e.tick) })))
  if (session.trace.truncated || trace.events.length > 8192) {
    trace.truncated = true
    trace.events = trace.events.slice(-8192)
  }
}

// A successful schedule can be ahead of the audible graph. Retain the
// previous graph's trace and mix until the handoff actually reaches audio.
function advanceTrace() {
  if (!context) return
  const now = context.currentTime
  while (transitions.length && transitions[0].origin <= now) {
    const next = transitions.shift()
    if (sounding) {
      sounding.trace.advance(next.origin - 0.01, sounding.levels)
      if (recording?.changes.length) collectPlayed(sounding, next.plan.tickAt(0))
    }
    sounding = next
    const { song, plan, trace, options } = next
    lastTrace = {
      trace, bpm: plan.bpm, patches: [...(song.patches ?? []), ...next.media.instruments.values()].map(({ slug }) => ({ slug })),
      projectId: song.id, mode: song.mode, revision: song.revision,
      from: plan.tickAt(0), loop: song.mode === 'arrange' ? options.loop ?? song.loop : null,
    }
    if (recording && (!recording.waitFor || recording.waitFor === next)) {
      recording.waitFor = undefined
      enterSession(next, lastTrace.from)
    }
  }
  if (!sounding || !lastTrace) return
  const { trace, plan, levels } = sounding
  trace.advance(Math.min(now, (transitions[0]?.origin ?? Infinity) - 0.01), levels)
  const output = Math.min(plan.length, Math.floor(ticksAt(elapsed(sounding), plan.bpm)))
  lastTrace.pass = plan.passAt(output)
  lastTrace.end = plan.tickAt(output)
}

export function beginPerformance() {
  advanceTrace()
  stoppedTake = undefined
  // A queued handoff was scheduled before capture rules applied. Its
  // tracks or tempo may differ, so begin with the final incoming session.
  recording = { changes: [], trace: { events: [], pass: 0 }, waitFor: transitions.at(-1) }
  if (sounding && !recording.waitFor) enterSession(sounding, clockTick(sounding, context.currentTime))
}

export function finishPerformance() {
  if (!recording) {
    const take = stoppedTake
    stoppedTake = undefined
    return take
  }
  advanceTrace()
  const { start, bpm, changes, trace } = recording
  const end = sounding && clockTick(sounding, context.currentTime)
  if (sounding && changes.length) collectPlayed(sounding, end)
  recording = undefined
  if (!(end > start)) return
  Object.assign(trace, { bpm, from: start, end, patches: lastTrace.patches })
  return { start, end, bpm, changes, trace }
}

function checkSession(song, bpm, sampleMap) {
  if (!recording) return
  const first = recording.changes[0]?.song ?? current?.song
  const tempo = recording.bpm ?? current?.plan.bpm
  const different = key => first && (song[key].length !== first[key].length ||
    song[key].some((row, i) => row.id !== first[key][i].id))
  // A take copies its first song. Unlike synth knobs, sample edits have
  // no automation lane and must stay fixed throughout the performance.
  const instruments = s => (s.instruments ?? []).map(({name,...settings})=>settings)
  const changed = key => first && song[key] !== first[key] && JSON.stringify(song[key]) !== JSON.stringify(first[key])
  if (song.mode !== 'live' || bpm < 30 || bpm > 320 || (tempo && bpm != null && tempo !== bpm) ||
      different('tracks') || different('patches') || different('patterns') ||
      (first && song.instruments !== first.instruments && JSON.stringify(instruments(song)) !== JSON.stringify(instruments(first))) ||
      changed('samplePacks') || changed('sampleLocks') ||
      (first && sampleMap != null && sampleMap !== (recording.sampleMap ?? current?.sampleMap)))
    throw Error('Capture uses one tempo (30–320 BPM) and a fixed track and sound list. Finish capture before changing these.')
}

export function clearPerformanceTrace() {
  lastTrace = undefined
}

// Keep one successful generation, including after Stop. Upcoming notes in
// the scheduler look-ahead are private to that generation.
export function getPerformanceTrace(projectId) {
  advanceTrace()
  if (!lastTrace || lastTrace.projectId !== projectId) return
  const { trace, ...meta } = lastTrace
  return { ...meta, truncated: trace.truncated, events: trace.events() }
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
    monitor = context.createGain()
    monitor.gain.value = volume
    monitor.connect(analyser)
  }
  return startTransport(context, signal)
}

export function getAnalyser() {
  return analyser ?? null
}
function elapsed(session) {
  return Math.max(0, context.currentTime - session.origin)
}

export function isPlaying() {
  return current !== null
}

export function getTick() {
  // A seek retires the old graph before its replacement worker is ready.
  if (!current) return pending?.options.from ?? 0
  return current.plan.tickAt(Math.floor(ticksAt(elapsed(current), current.plan.bpm)))
}

export function getPosition() {
  return current ? secondsAt(getTick(), current.plan.bpm) : 0
}

function activeDuration(event) {
  if ('samplePlan' in event) return event.samplePlan?.remaining ?? 0
  return Math.max(event.duration, .065)
}

export function getActiveEvents() {
  if (!current) return []
  const now = context.currentTime - current.origin
  return current.events.filter(e => e.start <= now && e.start + activeDuration(e) > now)
}

export function setVolume(value) {
  if (!Number.isFinite(value)) return
  volume = Math.max(0, Math.min(1, value))
  monitor?.gain.setTargetAtTime(volume, context.currentTime, 0.01)
}

export function setMix(levels, tracks) {
  advanceTrace()
  for (const session of [sounding, ...transitions]) {
    if (!session) continue
    session.graph.mix(levels)
    const changed = session.song.tracks.some(t => session.levels[t.id] !== levels[t.id])
    Object.assign(session.levels, levels)
    if (tracks) session.tracks = session.tracks.map(t => tracks.find(row => row.id === t.id) ?? t)
    else session.tracks = session.tracks.map(t => Object.hasOwn(levels, t.id)
      ? { ...t, muted: false, solo: false, volume: levels[t.id] } : t)
    if (recording?.changes.length && session === sounding && (changed || tracks))
      recording.changes.push({ tick: clockTick(session, context.currentTime), tracks: session.tracks })
  }
  if (pending) {
    Object.assign(pending.levels, levels)
    if (tracks) pending.tracks = tracks
  }
}

function retire(session, when) {
  if (!session) return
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
  audition?.abort()
  if (recording) stoppedTake = finishPerformance()
  else advanceTrace()
  pending?.control.abort()
  pending = null
  retire(current)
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

async function pump(session) {
  if (session.busy || current !== session) return
  advanceTrace()
  const { plan, program, origin, graph, media } = session
  const now = elapsed(session)
  const cursor = Math.floor(ticksAt(now, plan.bpm))
  if (cursor >= plan.length) {
    stop()
    session.options.onEnd?.()
    return
  }
  if (session.until >= plan.length || session.until > ticksAt(now + 0.55, plan.bpm)) return
  session.busy = true
  try {
    // A suspended tab skips the backlog rather than scheduling every missed wrap.
    const from = Math.max(session.until, cursor)
    const queue = session.prepared
    // Consume each checked window exactly once. If a suspended tab skipped
    // some, the mixer can still recover any ongoing audio regions in them.
    while (queue.length && queue[0].until <= from) {
      const missed = queue.shift()
      if (queue.length) graph.schedule(missed.events.filter(e => e.sourceFrame != null), origin, plan.bpm)
    }
    const ready = queue.shift()
    const until = ready?.until ?? Math.min(from + session.step, plan.length)
    const events = ready?.events ?? await program.query(plan, from, until, from > session.until)
    if (!ready) await media.preload(events)
    if (session !== current) return
    graph.schedule(events, origin, plan.bpm, session.trace)
    session.events = session.events
      .filter(event => event.start + activeDuration(event) > now)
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
  stop()
  return start(song, { ...options, from: tick, resume: true }, levels)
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
  const offset = secondsAt(delta, plan.bpm)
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
      if (age >= event.gateLimit && !event.canChoke) return false
      if (event.sourceFrame == null) {
        const value = event.value
        const key = soundKey(value.s ?? value.sound)
        const instrument = media.instruments.get(key)
        const voice = resolveVoice(value, key, instrument ?? event.sample ?? patchSlugs.has(key))
        if (!voice || voice.drum) return false
        if (!event.canChoke && !event.samplePlan && age >= event.duration) return false
      }
      const duration = Math.max(0, event.duration - age)
      const resumed = { ...event, start: 0, tick, duration, durationTicks: ticksAt(duration, plan.bpm),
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
  const { signal, onWarning, loop } = options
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
    const [, metadata] = await Promise.all([enableAudio(control.signal), program.compile(song)])
    control.signal.throwIfAborted()
    const { bpm } = metadata
    const sampleMap = samples.mapSignature()
    checkSession(song, bpm, sampleMap)
    const step = Math.ceil(ticksAt(1, bpm))
    const media = sampleLibrary(context, song, { ...options, signal: control.signal, samples })
    const previous = options.from === undefined && current
    const assets = new Map(song.assets?.map(asset => [asset.id, asset]))
    // A seek can start before the loop or in its middle. Preflight the
    // initial pass plus every later wrap, ignoring one-shot silence.
    async function preloadRegions(plan) {
      const cycle = loop === undefined ? song.loop : loop
      const first = Math.min(plan.tickAt(0), cycle?.start ?? Infinity)
      for (const clip of song.clips) {
        if (!clip.assetId || clip.muted || clip.start >= plan.end) continue
        const asset = assets.get(clip.assetId)
        if (!regionAt(clip, asset, Math.max(first, clip.start), bpm)) continue
        const buffer = await media.load(clip.assetId)
        control.signal.throwIfAborted()
        if (!buffer) throw Error('Relink ' + asset.name + ' in Sample library before playing this arrangement.')
      }
    }
    const prepared = []
    const hasPacks = samples.registry.size > 0
    // Removing the last pack can strand a later banked clip. A bank token
    // also opts replacements into checking the actual queried events. It
    // never identifies a sound or authorizes a request on its own.
    const preflight = hasPacks || (previous && (previous.hasPacks ||
      song.patterns.some(p => /\bbank\b/.test(p.source))))
    const cycle = song.mode === 'live' ? null : loop === undefined ? song.loop : loop
    function entryPoint(lead) {
      const replacement = previous && handoff(previous, elapsed(previous), lead)
      const plan = playback(song, bpm, {
        from: replacement?.from ?? options.from, loop, resume: !!replacement || options.resume,
      })
      return { plan, time: replacement?.time }
    }
    // Live is unbounded. Check its next few cycles or one reachable Arrange
    // traversal, retaining normal query cadence even in the final window.
    // Ordinary pack-free playback keeps the original single-window startup.
    async function prepare({ plan }) {
      if (song.mode === 'arrange') await preloadRegions(plan)
      const entry = plan.tickAt(0)
      const end = !preflight ? step : song.mode === 'live'
        ? Math.min(song.loopCycles ?? 4, 8) * ticksPerCycle
        : plan.end - Math.min(entry, cycle?.start ?? entry)
      if (Math.ceil(Math.min(end, plan.length) / step) > 4096)
        throw Error('Sample preflight exceeds 4,096 windows. Shorten the range.')
      let count = 0, bytes = 0
      for (let from = 0; from < Math.min(end, plan.length);) {
        control.signal.throwIfAborted()
        const until = Math.min(from + step, plan.length)
        const events = await program.query(plan, from, until)
        await media.preload(events)
        if (preflight) {
          count += events.length
          bytes += JSON.stringify(events).length * 2
          if (count > 65536 || bytes > 32 * 1024 * 1024)
            throw Error('Sample preflight exceeds 65,536 events or 32 MiB. Shorten the range or reduce density.')
        }
        prepared.push({ until, events })
        from = until
      }
    }
    // A late query must not move a stale tick forward in audio time. Retry
    // once with a wider lead, keeping the previous performance on failure.
    const started = context.currentTime
    let batch = entryPoint(0.06)
    await prepare(batch)
    control.signal.throwIfAborted()
    if (previous && batch.time < context.currentTime + 0.035) {
      const retry = entryPoint(Math.min(0.35, context.currentTime - started + 0.06))
      if (preflight) {
        rebasePrepared(prepared, batch.plan, retry.plan, media, song.patches)
      } else {
        prepared.length = 0
        await prepare(retry)
        control.signal.throwIfAborted()
      }
      batch = retry
    }
    const { plan, time } = batch
    const { until, events } = prepared.shift()
    checkSession(song, bpm, sampleMap)
    const trace = performanceTrace([...(song.patches ?? []), ...media.instruments.values()])
    const channels = mixTracks(song)
    for (const track of channels) levels[track.id] ??= mixLevel(track, channels)
    graph = mixer(context, monitor, song, media, onWarning, levels)
    if (previous && time < context.currentTime + 0.015)
      throw Error('Update took too long. The previous performance is still playing.')
    const origin = time ?? context.currentTime + 0.035
    graph.schedule(events, origin, bpm, trace)
    control.signal.throwIfAborted()
    if (previous && origin <= context.currentTime)
      throw Error('Update took too long. The previous performance is still playing.')
    advanceTrace()
    samples.commit()
    retire(current, origin)
    const tracks = song.tracks.map(t => pending.tracks?.find(row => row.id === t.id) ?? t)
    const session = {
      control, detach, program, graph, media, origin, plan, until, step, events, prepared, hasPacks, sampleMap,
      song, options, levels, trace, tracks,
    }
    transitions.push(session)
    current = session
    session.timer = setInterval(() => pump(session), 50)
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

function encode(buffer, format, signal, progress) {
  signal.throwIfAborted()
  const rate = buffer.sampleRate
  const left = buffer.getChannelData(0).slice()
  const right = buffer.getChannelData(1).slice()
  const worker = new Worker(new URL('./engine-encoder.js', import.meta.url), { type: 'module' })
  let abort
  return new Promise((resolve, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (data.error != null) reject(new Error(data.error))
      else if (data.result) resolve(data.result)
      else progress(data.progress)
    }
    worker.onerror = (e) => reject(new Error(e.message || 'Could not load the audio encoder.'))
    worker.postMessage({ left, right, rate, format }, [left.buffer, right.buffer])
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  })
}

// Schedule in short sections so that multi-minute songs do not allocate
// every oscillator, envelope and filter up front. Engines without offline
// suspend/resume can render the same graph in a single pass.
async function bounce(context, program, graph, media, plan, signal, progress) {
  const { bpm, length } = plan
  const chunk = Math.ceil(bpm / 240 * 3) * ticksPerCycle
  const canPause = typeof context.suspend === 'function' && typeof context.resume === 'function'
  let rendering
  try {
    for (let from = 0; from < length; from += chunk) {
      signal.throwIfAborted()
      const to = Math.min(from + chunk, length)
      const events = await program.query(plan, from, to)
      await media.preload(events)
      signal.throwIfAborted()
      graph.schedule(events, 0, bpm)
      if (canPause || to === length) {
        const pause = to < length ? context.suspend(secondsAt(to, bpm) - 0.1) : null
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
  format = 'wav',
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
  let buffer
  try {
    onProgress?.(0)
    const metadata = await program.compile(song)
    const plan = renderPlan(song, metadata.bpm, range)
    const { frames, seconds } = plan
    onPlan?.({ ...metadata, frames, seconds })
    signal.throwIfAborted()
    const offline = new OfflineAudioContext(2, frames, sampleRate)
    // Fade the last few samples to avoid clicks without adding a tail.
    const output = offline.createGain()
    output.gain.setValueAtTime(1, Math.max(0, seconds - 0.005))
    output.gain.linearRampToValueAtTime(0, seconds)
    output.connect(offline.destination)
    const media = sampleLibrary(offline, song, { readAsset, signal, onWarning, samples })
    const graph = mixer(offline, output, song, media, onWarning)
    buffer = await bounce(offline, program, graph, media, plan, signal, p => onProgress?.(0.05 + 0.6 * p))
  } finally {
    program.close()
  }
  signal.throwIfAborted()
  onProgress?.(0.65)
  const blob = await encode(buffer, format, signal, (p) => onProgress?.(0.65 + 0.35 * p))
  signal.throwIfAborted()
  samples.commit()
  onProgress?.(1)
  return blob
}
