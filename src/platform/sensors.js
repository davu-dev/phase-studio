import { liveContext, releaseAudio } from '../liveAudio.js'

function gamepads(env) {
  if (!env.navigator?.getGamepads) throw Error('Gamepads are unavailable in this browser.')
  const states = []
  let centers = []
  const pads = () => Array.from(env.navigator.getGamepads()).slice(0, 4)
  function normalize(value, center) {
    if (center == null) return (value + 1) / 2
    const delta = value - center
    const range = delta >= 0 ? 1 - center : 1 + center
    const distance = Math.max(0, Math.abs(delta) - 0.04) / (range - 0.04)
    return 0.5 + (Math.sign(delta) * Math.min(1, distance)) / 2
  }
  function read() {
    return pads().map((pad, i) => {
      if (!pad) {
        centers[i] = null
        return (states[i] = null)
      }
      const previous = states[i]
      const axes = pad.axes.slice(0, 4).map((value, j) => normalize(value, centers[i]?.[j]))
      const buttons = pad.buttons.slice(0, 16).map((button) => button.value)
      const toggles = buttons.map((value, index) => {
        const last = previous?.toggles[index] ?? 0
        return value && !previous?.buttons[index] ? 1 - last : last
      })
      return (states[i] = { axes, buttons, toggles })
    })
  }
  read()
  return {
    read,
    calibrate(reset) {
      const next = pads().map((pad) => pad?.axes.slice(0, 4))
      if (!reset && !next.some(Boolean)) throw Error('Press a gamepad button to connect first.')
      if (!reset && next.some((axes) => axes?.some((value) => Math.abs(value) > 0.5)))
        throw Error('Release the sticks before centering them.')
      centers = reset ? [] : next
    },
    snapshot: () => ({ calibrated: centers.some(Boolean) }),
    close() {
      states.length = 0
    },
  }
}

async function motion(env, signal) {
  if (!env.DeviceMotionEvent && !env.DeviceOrientationEvent)
    throw Error('Motion sensors are unavailable in this browser.')
  const permissions = await Promise.all(
    [env.DeviceMotionEvent, env.DeviceOrientationEvent]
      .filter((type) => type?.requestPermission)
      .map((type) => type.requestPermission()),
  )
  signal.throwIfAborted()
  if (permissions.some((result) => result !== 'granted')) throw Error('Motion access was denied.')
  const data = {}
  const xyz = ['x', 'y', 'z']
  const angles = ['alpha', 'beta', 'gamma']
  function update(name, values, keys, spans) {
    keys.forEach((key, i) => {
      if (!Number.isFinite(values?.[key])) return
      const [low, high] = spans[i] ?? spans[0]
      data[name + key[0].toUpperCase() + key.slice(1)] = (values[key] - low) / (high - low)
    })
  }
  env.addEventListener(
    'devicemotion',
    (event) => {
      update('acceleration', event.acceleration, xyz, [[-1, 1]])
      update('gravity', event.accelerationIncludingGravity, xyz, [[-9.81, 9.81]])
      update('rotation', event.rotationRate, angles, [[-180, 180]])
    },
    { signal },
  )
  for (const [type, key] of [
    ['deviceorientation', 'orientation'],
    ['deviceorientationabsolute', 'absoluteOrientation'],
  ])
    env.addEventListener(
      type,
      (event) =>
        update(key, event, angles, [
          [0, 360],
          [-180, 180],
          [-90, 90],
        ]),
      { signal },
    )
  let center = {}
  return {
    read() {
      const result = {}
      for (const [key, raw] of Object.entries(data)) {
        let value = raw - (center[key] ?? 0.5) + 0.5
        if (key.endsWith('OrientationAlpha') || key === 'orientationAlpha') {
          if (value > 1) value -= 1
          if (value < 0) value += 1
        }
        result[key] = Math.min(1, Math.max(0, value))
      }
      return result
    },
    calibrate(reset) {
      if (!reset && !Object.keys(data).length)
        throw Error('Waiting for motion readings. Move your device and try again.')
      center = reset ? {} : { ...data }
    },
    snapshot: () => ({ calibrated: !!Object.keys(center).length }),
    close() {},
  }
}

// Eight octave bands, bass first. Keep the strongest bin in each band so a
// narrow peak doesn't disappear as the width of the bands increases.
export function frequencyBands(bytes) {
  let cursor = 0
  return Array.from({ length: 8 }, (_, i) => {
    let peak = 0
    const end = bytes.length / 2 ** (7 - i)
    while (cursor < end) peak = Math.max(peak, bytes[cursor++])
    return peak / 255
  })
}

// Analysis only. Never route microphone samples to speakers or the project.
async function microphone(env, signal, closed) {
  const media = env.navigator?.mediaDevices
  if (!media?.getUserMedia) throw Error('Microphone access requires HTTPS or localhost.')
  const context = liveContext(signal, { input: true })
  let stream, input
  function close() {
    signal.removeEventListener('abort', close)
    input?.disconnect()
    for (const track of stream?.getTracks() ?? []) track.stop()
    input = stream = undefined
    releaseAudio(signal)
  }
  try {
    signal.addEventListener('abort', close, { once: true })
    await context.resume()
    signal.throwIfAborted()
    stream = await media.getUserMedia({ audio: true, video: false })
    signal.throwIfAborted()
    for (const track of stream.getTracks()) track.onended = () => closed('Microphone disconnected.')
    input = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    input.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    const bytes = new Uint8Array(analyser.frequencyBinCount)
    function bands() {
      analyser.getByteFrequencyData(bytes)
      return frequencyBands(bytes)
    }
    return {
      close,
      bands,
      read() {
        analyser.getFloatTimeDomainData(samples)
        let energy = 0,
          peak = 0
        for (const sample of samples) {
          energy += sample * sample
          peak = Math.max(peak, Math.abs(sample))
        }
        return { micLevel: Math.sqrt(energy / samples.length), micPeak: peak, micBands: bands() }
      },
    }
  } catch (error) {
    close()
    throw error
  }
}

export function openSensor(env, kind, signal, closed) {
  if (kind === 'motion') return motion(env, signal)
  if (kind === 'pads') return gamepads(env)
  if (kind === 'micLevel') return microphone(env, signal, closed)
  throw Error('Unknown connection.')
}

// Called only by a Visualizer button. Never transfer a stream, device handle
// or a video element to a pattern worker or the isolated graphics frame.
export async function openVisualMedia(kind, signal, ended, env = globalThis) {
  signal.throwIfAborted()
  const media = env.navigator?.mediaDevices
  const request = kind === 'screen' ? media?.getDisplayMedia : kind === 'camera' ? media?.getUserMedia : null
  if (!request) throw Error('Video access is unavailable. Check browser support and use HTTPS or localhost.')
  const stream = await request.call(media, { video: true, audio: false })
  let video,
    closed = false
  function close() {
    if (closed) return
    closed = true
    for (const track of stream.getTracks()) track.stop()
    if (video) video.srcObject = null
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', close, { once: true })
    const [track] = stream.getVideoTracks()
    if (!track || track.readyState === 'ended') throw Error('No live video track.')
    track.addEventListener('ended', ended, { signal })
    video = env.document.createElement('video')
    video.playsInline = true
    video.muted = true
    video.srcObject = stream
    await video.play()
    signal.throwIfAborted()
    const canvas = env.document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw Error('Video drawing is unavailable.')
    return () => {
      if (closed || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
      const scale = Math.min(1, 960 / video.videoWidth, 540 / video.videoHeight)
      const width = Math.max(1, Math.floor(video.videoWidth * scale))
      const height = Math.max(1, Math.floor(video.videoHeight * scale))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      context.drawImage(video, 0, 0, width, height)
      return canvas
    }
  } catch (error) {
    close()
    throw error
  }
}
