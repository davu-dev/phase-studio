import { auxiliaryDefaults, clamp, noiseColors, subShapes } from '../synthPatches.js'

// Reuse one bounded, repeatable buffer per colour and audio context. Pink
// sums noise refreshed at octave-spaced rates. Brown integrates with a leak.
const buffers = new WeakMap()
export function noiseSamples(color, length) {
  let seed = 414295
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2147483648) - 1
  const bands = Float32Array.from({length: 12}, random)
  let sum = bands.reduce((a,b) => a+b, 0)
  let brown = 0
  const samples = new Float32Array(length)
  let mean = 0
  for (let i = 0; i < length; i++) {
    const white = random()
    if (color === 'brown') {
      brown = .998 * brown + .04 * white
      samples[i] = brown
    } else if (color === 'pink') {
      const n = i + 1
      const band = Math.min(11, 31 - Math.clz32(n & -n))
      sum -= bands[band]
      bands[band] = random()
      sum += bands[band]
      samples[i] = (sum + white) / 6
    } else samples[i] = white
    mean += samples[i]
  }
  mean /= length
  for (let i = 0; i < length; i++) samples[i] = clamp(samples[i] - mean, -1, 1)
  return samples
}
function noise(ctx, color) {
  if (!buffers.has(ctx)) buffers.set(ctx, new Map())
  const cache = buffers.get(ctx)
  if (!cache.has(color)) {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    buffer.getChannelData(0).set(noiseSamples(color, buffer.length))
    cache.set(color, buffer)
  }
  return cache.get(color)
}

// The note owns these sources, including any enabled after key-down. Its
// normal stop/release path handles them like pitch and envelope sources.
export function auxiliaryVoices(ctx, output, options) {
  const { frequency, createSource, gain, pitch, pitchParams, start } = options
  const voices = new Map()
  return function update(patch, initial) {
    if (!patch.subEnabled && !patch.noiseEnabled && !voices.size) return
    const settings = { ...auxiliaryDefaults, ...patch }
    const time = Math.max(ctx.currentTime, start)
    const sub = settings.subEnabled && settings.subLevel > 0 ? settings.subShape : null
    const color = settings.noiseEnabled && settings.noiseLevel > 0 ? settings.noiseColor : null
    const hz = clamp(frequency * 2 ** settings.subOctave, 1, ctx.sampleRate * .48)
    for (const key of [sub, color]) {
      if (!key || voices.has(key)) continue
      const pitched = subShapes.includes(key)
      if (!pitched && !noiseColors.includes(key)) continue
      const source = createSource(pitched ? ctx.createOscillator() : ctx.createBufferSource())
      const level = gain(ctx, 0)
      if (pitched) {
        source.type = key
        source.frequency.value = hz
        if (pitch) pitch.connect(source.detune)
        else pitchParams.push(source.detune)
      } else {
        source.buffer = noise(ctx, key)
        source.loop = true
      }
      source.connect(level).connect(options.routing?.input(pitched ? 'sub' : 'noise') ?? output)
      voices.set(key, { source, level })
      if (!initial) source.start(time)
    }
    const set = (param, value) => {
      if (initial) param.value = value
      else param.setTargetAtTime(value, time, .008)
    }
    for (const [key, {source, level}] of voices) {
      if (key === sub) set(source.frequency, hz)
      set(level.gain, clamp(key === sub ? settings.subLevel : key === color ? settings.noiseLevel : 0))
    }
  }
}
