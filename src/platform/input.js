import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { openDrafts } from '../record/drafts.js'
import { listReturnInputs } from './audioReturn.js'
import { devices } from './devices.js'
import { checkSpace } from './media.js'

const modules = new WeakMap()
function loadProcessor(context) {
  if (!context.audioWorklet) throw Error('Recording requires AudioWorklet on HTTPS or localhost.')
  if (!modules.has(context)) {
    const url = new URL('../record/capture.worklet.js?no-inline', import.meta.url)
    modules.set(context, context.audioWorklet.addModule(url.href).catch(error => {
      modules.delete(context)
      throw error
    }))
  }
  return modules.get(context)
}

export async function listInputs(signal = new AbortController().signal) {
  signal.throwIfAborted()
  const control = new AbortController()
  const abort = () => control.abort()
  const release = devices.reserveInput('', abort)
  signal.addEventListener('abort', abort)
  try {
    const result = await listReturnInputs(globalThis, control.signal)
    return result.snapshot().choices
  } finally {
    signal.removeEventListener('abort', abort)
    release()
  }
}

// A browser permission dialog may outlive a Stop, unmount or project change.
// Any stream that arrives after cancellation must be stopped immediately.
async function requestMic(id, channels, signal) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error('Input recording requires microphone access on HTTPS or localhost.')
  const pending = navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      ...(id && { deviceId: { exact: id } }),
      channelCount: { ideal: channels },
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    },
  })
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([pending, cancelled])
  } catch (error) {
    if (signal.aborted) pending.then(stopTracks, () => {})
    throw error
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

function stopTracks(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

function peakMeter(context, tap, channels) {
  const splitter = context.createChannelSplitter(channels)
  tap.connect(splitter)
  const meters = Array.from({ length: channels }, (_, i) => {
    const analyser = context.createAnalyser()
    analyser.fftSize = 4096
    splitter.connect(analyser, i)
    return analyser
  })
  const samples = new Float32Array(4096)
  return () => {
    let peak = 0
    for (const analyser of meters) {
      analyser.getFloatTimeDomainData(samples)
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
    }
    return Math.min(1, peak)
  }
}

export async function armInput(deviceId = '', channels = 1, { signal, source, onLevel, onLost } = {}) {
  signal?.throwIfAborted()
  if (channels !== 1 && channels !== 2) throw Error('Choose mono or stereo input.')
  const mix = deviceId === 'mix' || !!source
  const control = new AbortController()
  const active = control.signal
  let context, stream, track, bus, tap, monitorGain, meter, armed = false
  const release = devices.reserveInput(mix ? 'mix' : deviceId, lost)
  function close() {
    if (active.aborted) return
    signal?.removeEventListener('abort', close)
    release()
    control.abort()
    clearInterval(meter)
    stopTracks(stream)
    // The transport owns its bus, never disconnect any other consumers.
    try { bus?.disconnect(tap) } catch { /* Already detached by the transport. */ }
    tap?.disconnect()
    monitorGain?.disconnect()
    releaseAudio(control)
  }
  function lost(reason) {
    if (active.aborted) return
    close()
    onLost?.(reason)
  }
  const disconnected = () => lost('Input disconnected. Check the partial take.')
  function connectSource(node) {
    active.throwIfAborted()
    if (node.context !== context) throw Error('Record from the playback audio context.')
    if (bus === node) return
    bus?.disconnect(tap)
    node.connect(tap)
    bus = node
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    context = liveContext(control, { input: !mix })
    // Allow ten seconds of draft audio and space for its uncompressed WAV.
    await Promise.all([
      startTransport(context, active), loadProcessor(context),
      checkSpace(context.sampleRate * channels * 40 + 44), openDrafts(),
    ])
    active.throwIfAborted()
    if (!mix) {
      stream = await requestMic(deviceId, channels, active)
      if (active.aborted) stopTracks(stream)
      active.throwIfAborted()
      track = stream.getAudioTracks()[0]
      if (!track || track.readyState === 'ended') throw Error('Recording input disconnected.')
      track.addEventListener('ended', disconnected, { signal: active })
      if (track.getSettings?.().channelCount === 1) channels = 1
      source = context.createMediaStreamSource(stream)
    }
    tap = context.createGain()
    tap.channelCountMode = 'explicit'
    tap.channelCount = channels
    if (source) connectSource(source)
    if (!mix) {
      monitorGain = context.createGain()
      monitorGain.gain.value = 0
      tap.connect(monitorGain).connect(context.destination)
    }
    if (onLevel || track) {
      const peak = onLevel && peakMeter(context, tap, channels)
      meter = setInterval(() => {
        // A stream can end without emitting a track 'ended' event. Check
        // its actual state alongside the meter, never infer loss from silence.
        if (track?.readyState === 'ended' || stream?.active === false) return disconnected()
        if (onLevel) onLevel(peak())
      }, 60)
    }
    context.addEventListener('statechange', () => {
      if (context.state !== 'running') lost('Audio interrupted. Check the partial take.')
    }, { signal: active })
    armed = true
    return {
      context, channels, tap, connectSource, signal: active, close,
      deviceId: track?.getSettings?.().deviceId,
      monitor(enabled, volume = 1) {
        if (monitorGain && !active.aborted)
          monitorGain.gain.setTargetAtTime(enabled ? Math.min(1, Math.max(0, volume)) : 0, context.currentTime, .005)
      },
    }
  } catch (error) {
    if (error.name === 'NotAllowedError') throw Error('Microphone permission denied. Allow access to arm an input.')
    throw error
  } finally {
    if (!armed) close()
  }
}
