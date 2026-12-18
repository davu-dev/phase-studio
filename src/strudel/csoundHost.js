import presets from './presets.orc?raw'
import { calibrate } from './csoundCalibration.js'
import { scoreLine, liveOffset } from './csound.js'

function orchestra(rate) {
  return 'sr=' + rate + '\nksmps=64\nnchnls=2\n0dbfs=1\n' + presets + '\n'
}

// Distinct placements can route one file to multiple tracks and vice versa.
// Keep each stereo return independent so track mute, solo and FX still work.
export async function openCsound(context, config, song, signal) {
  const files = new Set(config.fileIds)
  const ids = new Set(song.mode === 'live'
    ? song.patterns.filter(p => files.has(p.id)).map(p => p.homeTrackId)
    : song.clips.filter(c => !c.muted && !c.performance && files.has(c.patternId)).map(c => c.trackId))
  const routes = new Map([...ids].map(trackId => [trackId, {trackId, ...config}]))
  for (const [clipId, route] of config.captures ?? []) routes.set(clipId, {clipId, ...route})
  if (routes.size > 8) throw Error('Use up to eight simultaneous Csound track returns.')
  const returns = new Map()
  await Promise.all([...routes].map(async ([id, route]) => returns.set(id, await openReturn(context, route, signal))))
  return {
    orchestra: config.orchestra,
    latencies: [...returns].map(([id, input]) => ({id, ...input.latency})),
    connect(graph) {
      for (const [id, input] of returns) {
        const route = routes.get(id)
        input.connect(graph.track(route.trackId, route.clipId))
      }
    },
    schedule(events, origin, options) {
      const now = context.currentTime
      for (const e of events) {
        if (!e.csound || e.carried || e.start + origin < now - 0.06) continue
        const input = returns.get(e.captured ? e.clipId : e.trackId)
        if (!input) throw Error('No Csound return for this track. Apply .csound() in the playing file.')
        if (input.send(e, liveOffset(e.start + origin - now, input.latency), options.onWarning)) {
          e.played = true
          e.duration = Math.min(e.gate * e.cps - (e.elapsed ?? 0), e.gateLimit ?? Infinity)
        }
      }
    },
  }
}

// The browser library owns and closes its context. Route its stereo stream
// into the Phase mixer without giving it ownership of the transport context.
async function openReturn(context, config, signal) {
  const { Csound } = await import('@csound/browser')
  signal.throwIfAborted()
  const audio = new AudioContext({ sampleRate: context.sampleRate })
  const output = audio.createMediaStreamDestination()
  const input = context.createMediaStreamSource(output.stream)
  let latency = config.latencyMs == null ? {latencyMs:20, estimated:true} : {latencyMs:config.latencyMs}
  let runtime,
    disposed = false,
    timer
  function release() {
    if (disposed) return
    disposed = true
    input.disconnect()
    output.stream.getTracks().forEach((t) => t.stop())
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
    const probe = 'instr PhaseLatencyProbe\naHit mpulse 0.5, 0\nouts aHit, aHit\nendin\n'
    if (await runtime.compileOrc(orchestra(audio.sampleRate) + probe)) throw Error('Could not load Csound instruments.')
    if (await runtime.start()) throw Error('Could not start Csound.')
    const node = await runtime.getNode()
    node.connect(output)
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
    send(event, offset, warn) {
      if (disposed) return
      try {
        const line = scoreLine(event, offset)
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
    return context.decodeAudioData(wav.buffer)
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
