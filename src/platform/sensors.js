import { liveContext, releaseAudio } from '../liveAudio.js'

function gamepads(env) {
  if (!env.navigator?.getGamepads) throw Error('Gamepads are unavailable in this browser.')
  const states = []
  function read() {
    return Array.from(env.navigator.getGamepads())
      .slice(0, 4)
      .map((pad, i) => {
        if (!pad) return (states[i] = null)
        const previous = states[i]
        const axes = pad.axes.slice(0, 4).map((value) => (value + 1) / 2)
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
  return { read: () => ({ ...data }), close() {} }
}

// Analysis only. Never route microphone samples to speakers or the project.
async function microphone(env, signal, closed) {
  const media = env.navigator?.mediaDevices
  if (!media?.getUserMedia) throw Error('Microphone access requires HTTPS or localhost.')
  const context = liveContext(signal)
  let stream, input
  function close() {
    input?.disconnect()
    for (const track of stream?.getTracks() ?? []) track.stop()
    releaseAudio(signal)
  }
  try {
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
    return {
      close,
      read() {
        analyser.getFloatTimeDomainData(samples)
        let energy = 0
        for (const sample of samples) energy += sample * sample
        return Math.sqrt(energy / samples.length)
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
