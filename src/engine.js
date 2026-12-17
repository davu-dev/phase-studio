import { createSynth, supportsSound } from './synth.js'
import { liveContext, releaseAudio, startTransport } from './liveAudio.js'

// A program handles one request at a time. If user JavaScript stalls, kill
// only that worker. A new edit never overwrites a working live program until
// the first batch of replacement notes has compiled and scheduled.
function openProgram(signal) {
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
      const timeout = setTimeout(
        () =>
          finish(reject, new Error('Pattern timed out. Check for infinite loops or very dense sequences.')),
        8000,
      )
      const abort = () => finish(reject, signal.reason)
      function finish(done, value) {
        signal.removeEventListener('abort', abort)
        clearTimeout(timeout)
        port.onmessage = worker.onerror = null
        done(value)
      }
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = (e) => finish(reject, new Error(e.message || 'Unable to load the Strudel engine.'))
      port.onmessage = ({ data }) => {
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
    compile(files, bpm) {
      return request({ files: files.map(({ id, name, code }) => ({ id, name, code })), bpm })
    },
    query(from, to, resume = false) {
      return request({ from, to, resume })
    },
    close() {
      signal.removeEventListener('abort', close)
      close()
    },
  }
}

// Shared signal path for playback and offline rendering. Track gain follows
// each synth's effects, so muting also silences its delay and reverb tails.
function mixer(context, destination, files, patches, onWarning) {
  const bus = context.createDynamicsCompressor()
  bus.threshold.value = -9
  bus.knee.value = 6
  bus.ratio.value = 5
  bus.attack.value = 0.003
  bus.release.value = 0.15
  bus.connect(destination)
  const tracks = new Map()
  const warned = new Set()
  for (const file of files) {
    const channel = context.createGain()
    channel.gain.value = file.volume ?? 1
    channel.connect(bus)
    tracks.set(file.id, { file, channel, synth: createSynth(context, channel, patches) })
  }
  return {
    mix(levels) {
      for (const [id, { channel }] of tracks) {
        if (Object.hasOwn(levels, id) && Number.isFinite(levels[id])) {
          channel.gain.setTargetAtTime(Math.max(0, Math.min(1, levels[id])), context.currentTime, 0.008)
        }
      }
    },
    schedule(events, origin, cps) {
      for (const event of events) {
        const { file, synth } = tracks.get(event.fileId)
        event.code = file.code
        const sound = event.value.s
        if (onWarning && sound && !warned.has(sound) && !supportsSound(String(sound), patches)) {
          warned.add(sound)
          const message = `${file.name}: Sound “${sound}” is missing. Using a fallback voice.`
          onWarning(Object.assign(new Error(message), { fileId: file.id }))
        }
        const time = origin + event.start
        // Skip expired notes if a tab has been suspended, instead of firing
        // the entire backlog on the first available sample.
        if (time < context.currentTime - 0.06) continue
        try {
          synth.trigger(event.value, Math.max(time, context.currentTime), event.duration, cps)
        } catch (cause) {
          throw Object.assign(new Error(`${file.name}: ${cause.message}`), { fileId: file.id })
        }
      }
    },
    stop(time = context.currentTime) {
      for (const { synth } of tracks.values()) synth.stop(time)
      setTimeout(() => bus.disconnect(), Math.max(0, time - context.currentTime) * 1000 + 80)
    },
  }
}

let context, monitor, analyser
let volume = 0.8
let current = null
let pending = null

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
export function getPosition() {
  return current ? Math.max(0, context.currentTime - current.origin) : 0
}
export function getActiveEvents() {
  if (!current) return []
  const now = context.currentTime - current.origin
  return current.events.filter((e) => e.start <= now && e.start + Math.max(e.duration, 0.065) > now)
}

export function setVolume(value) {
  if (!Number.isFinite(value)) return
  volume = Math.max(0, Math.min(1, value))
  monitor?.gain.setTargetAtTime(volume, context.currentTime, 0.01)
}

export function setMix(levels) {
  current?.graph.mix(levels)
  if (pending) Object.assign(pending.levels, levels)
}

function retire(session, when) {
  if (!session) return
  clearInterval(session.timer)
  session.control.abort()
  session.graph.stop(when)
}

export function stop() {
  pending?.control.abort()
  pending = null
  retire(current)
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
  const now = getPosition()
  if (session.until > (now + 0.55) * session.cps) return
  session.busy = true
  try {
    const from = Math.max(session.until, now * session.cps)
    const to = from + session.step
    const events = await session.program.query(from, to)
    if (session !== current) return
    session.graph.schedule(events, session.origin, session.cps)
    session.events = session.events
      .filter((event) => event.start + Math.max(event.duration, 0.065) > now)
      .concat(events)
    session.until = to
  } catch (error) {
    if (session !== current) return
    retire(session)
    current = null
    if (!pending) releaseAudio('transport')
    session.onError?.(error)
  } finally {
    session.busy = false
  }
}

export async function play({ files, patches = [], bpm = 120, onError, onWarning }) {
  pending?.control.abort()
  const control = new AbortController()
  const levels = Object.create(null)
  pending = { control, levels }
  let graph
  try {
    const program = openProgram(control.signal)
    const [, tempo] = await Promise.all([enableAudio(control.signal), program.compile(files, bpm)])
    const cps = tempo / 240
    // Schedule aligned to the next sixteenth during live edits. Use exact
    // subdivisions for query edges to keep adjacent pattern windows disjoint.
    const previous = current
    const from = previous ? Math.ceil((getPosition() + 0.06) * previous.cps * 16) / 16 : 0
    const step = Math.ceil(cps * 16) / 16
    const until = from + step
    const events = await program.query(from, until, !!previous)
    control.signal.throwIfAborted()
    graph = mixer(context, monitor, files, patches, onWarning)
    graph.mix(levels)
    const start = Math.max(context.currentTime + 0.035, previous ? previous.origin + from / previous.cps : 0)
    const origin = start - from / cps
    graph.schedule(events, origin, cps)
    retire(current, start - 0.01)
    const session = { control, program, graph, origin, cps, until, step, events, onError }
    current = session
    session.timer = setInterval(() => pump(session), 90)
    return { bpm: tempo }
  } catch (error) {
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
async function bounce(context, program, graph, cps, cycles, signal, progress) {
  const chunk = Math.max(1, Math.ceil(cps * 3))
  const canPause = typeof context.suspend === 'function' && typeof context.resume === 'function'
  let rendering
  try {
    for (let from = 0; from < cycles; from += chunk) {
      signal.throwIfAborted()
      const to = Math.min(from + chunk, cycles)
      const events = await program.query(from, to)
      graph.schedule(events, 0, cps)
      if (canPause || to === cycles) {
        const pause = to < cycles ? context.suspend(to / cps - 0.1) : null
        if (rendering) await context.resume()
        else rendering = context.startRendering()
        if (pause) await Promise.race([pause, rendering])
      }
      progress(from / cycles)
    }
    return await rendering
  } catch (error) {
    // Release a paused OfflineAudioContext on cancellation or a later error.
    if (rendering && context.state === 'suspended') context.resume().catch(() => {})
    throw error
  }
}

export async function renderAudio({
  files,
  patches = [],
  bpm = 120,
  format = 'wav',
  cycles = 8,
  onProgress,
  onWarning,
  signal = new AbortController().signal,
}) {
  if (!Number.isInteger(cycles) || cycles < 1) throw new Error('Choose a positive whole number of cycles.')
  if (!['wav', 'mp3'].includes(format)) throw new Error('Choose WAV or MP3.')
  const program = openProgram(signal)
  const rate = 44100
  let buffer
  try {
    onProgress?.(0)
    const cps = (await program.compile(files, bpm)) / 240
    const seconds = cycles / cps
    if (seconds > 600) throw new Error('Reduce the number of cycles to render up to 10 minutes at a time.')
    const offline = new OfflineAudioContext(2, Math.round(seconds * rate), rate)
    // Fade the last few samples so a sustained note at the boundary cannot
    // click. Keep the output exactly the requested number of cycles.
    const output = offline.createGain()
    output.gain.setValueAtTime(1, Math.max(0, seconds - 0.005))
    output.gain.linearRampToValueAtTime(0, seconds)
    output.connect(offline.destination)
    const graph = mixer(offline, output, files, patches, onWarning)
    buffer = await bounce(offline, program, graph, cps, cycles, signal, (p) => onProgress?.(0.05 + 0.6 * p))
  } finally {
    program.close()
  }
  signal.throwIfAborted()
  onProgress?.(0.65)
  const blob = await encode(buffer, format, signal, (p) => onProgress?.(0.65 + 0.35 * p))
  onProgress?.(1)
  return blob
}
