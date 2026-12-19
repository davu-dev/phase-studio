import { returnSlots } from '../arrange/csoundNotes.js'
import { decodeCsoundReturn } from '../platform/media.js'
import presets from './presets.orc?raw'
import { calibrate, stereoReturn } from './csoundCalibration.js'
import { scoreLine, liveOffset, timedScore } from './csound.js'

function orchestra(rate) {
  return 'sr=' + rate + '\nksmps=64\nnchnls=2\n0dbfs=1\n' + presets + '\n'
}

// Distinct placements can route one file to multiple tracks and vice versa.
// Keep each stereo return independent so track mute, solo and FX still work.
export async function openCsound(context, config, song, signal, range) {
  const files = new Set(config.fileIds)
  const ids = new Set(song.mode === 'live'
    ? song.patterns.filter(p => files.has(p.id)).map(p => p.homeTrackId)
    : song.clips.filter(c => !c.muted && !c.performance && files.has(c.patternId) &&
        (!range || c.start < range.end && c.start + c.length > range.start)).map(c => c.trackId))
  const routes = new Map([...ids].map(trackId => [trackId, {trackId, ...config}]))
  const slots = returnSlots(config.captures)
  const volumes = new Map()
  for (const [id, slot] of slots) if (id === slot) routes.set(id, config.captures.get(id))
  if (routes.size > 8) throw Error('Use up to eight simultaneous Csound track returns.')
  const returns = new Map()
  await Promise.all([...routes].map(async ([id, route]) => returns.set(id, await openReturn(context, route, signal))))
  return {
    orchestra: config.orchestra,
    latencies: [...returns].map(([id, input]) => ({id, ...input.latency})),
    connect(graph) {
      for (const [id, input] of returns) {
        const route = routes.get(id)
        const channel = graph.track(route.trackId)
        if (slots.has(id)) {
          // Only the Csound return is shared. Other voices in a mixed take
          // still use their own clip rack, including any release tails.
          const gain = context.createGain()
          gain.connect(channel)
          volumes.set(id, gain.gain)
          input.connect(gain)
        } else input.connect(channel)
      }
    },
    schedule(events, origin, options) {
      const now = context.currentTime
      for (const e of events) {
        const id = e.captured ? slots.get(e.clipId) : e.trackId
        if (e.captured && e.volume != null && volumes.has(id)) {
          const gain = volumes.get(id)
          if (e.initial) gain.setValueAtTime(e.volume, e.start + origin)
          else gain.setTargetAtTime(e.volume, e.start + origin, .008)
        }
        if (!e.csound || e.carried || e.start + origin < now - 0.06) continue
        const input = returns.get(id)
        if (!input) throw Error('No Csound return for this track. Apply .csound() in the playing file.')
        if (input.send(e, e.start + origin, options.onWarning)) {
          e.played = true
          e.duration = Math.min(e.gate * e.cps - (e.elapsed ?? 0), e.gateLimit ?? Infinity)
        }
      }
    },
  }
}

// Compute relative time inside the Csound thread. Main-thread message
// latency must never become part of the musical offset.
const dispatcher = `
instr PhaseLatencyProbe
aHit mpulse 0.5, 0
outs aHit, aHit
endin
instr PhaseNamedEvent
Sname strget p4
Sdata strget p9
inow times
schedule Sname, max(0, p5 - inow), p6, p7, p8, Sdata
endin
instr PhaseNumberedEvent
Sdata strget p9
inow times
schedule p4, max(0, p5 - inow), p6, p7, p8, Sdata
endin
`

// The browser library owns and closes its own audio context.
async function openReturn(context, config, signal) {
  const { Csound } = await import('@csound/browser')
  signal.throwIfAborted()
  const audio = new AudioContext({ sampleRate: context.sampleRate })
  const control = new AbortController()
  let input, late = false
  let latency = config.latencyMs == null ? {latencyMs:45, estimated:true} : {latencyMs:config.latencyMs}
  let runtime,
    disposed = false,
    timer
  function release() {
    if (disposed) return
    disposed = true
    control.abort()
    runtime?.terminateInstance().catch(() => {})
    if (audio.state !== 'closed') audio.close().catch(() => {})
  }
  signal.addEventListener('abort', release, { once: true })
  async function start() {
    await audio.resume()
    runtime = await Csound({ audioContext: audio, autoConnect: false })
    if (disposed) return runtime.terminateInstance()
    await runtime.setOption('-m0d')
    await runtime.setOption('--sample-accurate')
    await runtime.setOption('-odac')
    const bridge = await stereoReturn(context, audio, control.signal)
    input = bridge.input
    input.port.onmessage = () => { late = true }
    if (await runtime.compileOrc(orchestra(audio.sampleRate) + dispatcher)) throw Error('Could not load Csound instruments.')
    // start() resolves on the first audio block. Connect the silent sender
    // first so browsers that suspend disconnected nodes can render it.
    const node = await runtime.getNode()
    node.connect(bridge.sender)
    if (await runtime.start()) throw Error('Could not start Csound.')
    if (config.latencyMs == null) {
      try { latency = await calibrate(context, runtime, input, signal) ?? latency }
      catch { signal.throwIfAborted() }
    }
    signal.throwIfAborted()
    if (config.orchestra.trim() && (await runtime.compileOrc(config.orchestra)))
      throw Error('Csound rejected this orchestra. Check the instrument code.')
  }
  try {
    await Promise.race([
      start(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Csound startup timed out. Check AudioWorklet support.')), 8000)
      }),
    ])
    signal.throwIfAborted()
  } catch (e) {
    release()
    throw e
  } finally {
    clearTimeout(timer)
  }
  return {
    latency,
    connect(track) {
      input.connect(track)
    },
    send(event, time, warn) {
      if (disposed) return
      try {
        if (late) {
          warn?.(Error('A Csound return missed an audio block. Restart playback to recalibrate.'))
          late = false
        }
        const line = latency.epoch == null
          ? scoreLine(event, liveOffset(time - context.currentTime, latency))
          : timedScore(event, Math.round(time * latency.sampleRate) - latency.epoch, latency.sampleRate)
        if (line) runtime.inputMessage(line).catch((e) => {
          if (!disposed) warn?.(e)
        })
        return !!line
      } catch (e) {
        warn?.(e)
      }
    },
  }
}

// Render in a dedicated WASM worker. Closing the instance kills even an
// orchestra that stalls inside an opcode. No real-time playback is started.
async function renderReturn(context, config, score, signal) {
  const { Csound } = await import('@csound/browser')
  signal.throwIfAborted()
  let runtime, timer, abort, disposed = false
  async function run() {
    runtime = await Csound({ useWorker: true, useSAB: false, autoConnect: false })
    if (disposed) return runtime.terminateInstance()
    await runtime.setOption('-m0d')
    await runtime.setOption('--sample-accurate')
    await runtime.setOption('-Wf')
    await runtime.setOption('-ophase.wav')
    if (await runtime.compileOrc(orchestra(context.sampleRate) + config.orchestra))
      throw Error('Csound rejected this orchestra. Check the instrument code.')
    if (await runtime.readScore(score)) throw Error('Csound rejected the score.')
    const end = new Promise(resolve => runtime.once('renderEnded', resolve))
    if (await runtime.start()) throw Error('Could not start the Csound render.')
    await end
    await runtime.cleanup()
    const wav = await runtime.fs.readFile('phase.wav')
    return decodeCsoundReturn(wav, context)
  }
  try {
    return await Promise.race([
      run(),
      new Promise((_, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => reject(Error('Csound rendering timed out. Try a shorter range.')), 30000)
      }),
    ])
  } finally {
    disposed = true
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    await runtime?.terminateInstance()
  }
}

export async function renderCsound(context, graph, config, batches, signal) {
  const tracks = new Map()
  for (const events of batches) {
    for (const event of events) {
      if (!event.csound) continue
      const line = scoreLine(event, event.start)
      if (!line) continue
      const id = event.captured ? event.clipId : event.trackId
      if (!tracks.has(id)) tracks.set(id, [])
      tracks.get(id).push(line)
    }
  }
  if (context.length * tracks.size * 8 > 256 * 1024 ** 2)
    throw Error('Shorten the range or use fewer Csound tracks to keep stereo returns under 256 MiB.')
  for (const [id, lines] of tracks) {
    signal.throwIfAborted()
    lines.push('e ' + context.length / context.sampleRate, '')
    const capture = config.captures?.get(id)
    const buffer = await renderReturn(context, capture ?? config, lines.join('\n'), signal)
    signal.throwIfAborted()
    const voice = context.createBufferSource()
    voice.buffer = buffer
    voice.connect(capture ? graph.track(capture.trackId, id) : graph.track(id))
    voice.start(0)
  }
}
