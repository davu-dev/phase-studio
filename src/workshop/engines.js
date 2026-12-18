import { clamp, randomSequence } from './model.js'
import { frameTransform } from '../resample/spectrum.js'

export const rate = 24000
const tau = Math.PI * 2
const sin = Math.sin
// A short mono source travels with a patch, including after the library WAV
// moves. The full original is still in the project backup.
export function embed(buffer, name, root = 220, first = 0, end = buffer.length) {
  const before = buffer.getChannelData(0)
  const stride = buffer.sampleRate / rate
  const n = Math.min(rate * 2, Math.floor((end - first) / stride))
  if (n < 8) throw Error('Choose at least eight samples of audio.')
  let binary = ''
  for (let i = 0; i < n; i++) {
    const p = first + i * stride
    let sample = 0
    const count = Math.ceil(stride)
    for (let j = 0; j < count; j++) sample += before[Math.min(end - 1, Math.floor(p + (j * stride) / count))]
    const value = Math.round(clamp(sample / count, -1, 1) * 32767)
    binary += String.fromCharCode(value & 255, (value >> 8) & 255)
  }
  return { name, root, data: btoa(binary) }
}
export function decode(s) {
  const data = atob(s.data)
  return Float32Array.from(
    { length: data.length / 2 },
    (_, i) => (((data.charCodeAt(i * 2 + 1) << 24) | (data.charCodeAt(i * 2) << 16)) >> 16) / 32768,
  )
}
const blank = n => new Float32Array(n)
function normalize(out, loop = false) {
  let peak = 0.002
  for (const channel of out) {
    const n = channel.length
    const fade = loop ? 480 : 60
    for (let i = 0; i < n; i++) {
      channel[i] *= Math.min(1, i / fade, (n - i - 1) / fade)
      peak = Math.max(peak, Math.abs(channel[i]))
    }
  }
  for (const a of out) for (let i = 0; i < a.length; i++) a[i] *= 0.86 / peak
  return out
}
function grainCloud(e, rand) {
  const wave = decode(e.source),
    left = blank(rate * 3),
    right = blank(left.length)
  const width = Math.round((rate * e.size) / 1000)
  const step = 2 ** (e.pitch / 12)
  for (let i = -width; i < left.length; i += Math.round(rate / e.density)) {
    const pos = (e.position + (rand() - 0.5) * e.scatter) * wave.length + (e.freeze ? 0 : i * e.speed)
    const pan = 0.5 + (rand() - 0.5) * e.width
    const l = Math.sqrt(1 - pan),
      r = Math.sqrt(pan)
    for (let j = 0; j < width && i + j < left.length; j++) {
      if (i + j < 0) continue
      const p = (((pos + j * step) % wave.length) + wave.length) % wave.length
      const k = Math.floor(p)
      const v = (wave[k] + (wave[(k + 1) % wave.length] - wave[k]) * (p - k)) * sin((Math.PI * j) / width) ** 2
      left[i + j] += l * v
      right[i + j] += r * v
    }
  }
  return normalize([left, right], true)
}
function spectral(e, rand) {
  const wave = decode(e.source),
    n = 2048,
    fft = frameTransform(n),
    out = blank(3 * rate)
  const { re, im, transform } = fft
  const start = Math.round((wave.length - n) * e.position)
  for (let i = 0; i < n; i++) re[i] = wave[(start + i + n) % wave.length] * sin((Math.PI * i) / n) ** 2
  transform(false)
  const mags = re.map((v, i) => Math.hypot(v, im[i]))
  const phase = re.map((v, i) => Math.atan2(im[i], v))
  const radius = Math.round(e.blur * 14)
  const levels = blank(n / 2)
  for (let k = 1; k < n / 2; k++) {
    let value = 0
    for (let j = -radius; j <= radius; j++) value += mags[clamp(k - e.shift + j, 1, n / 2)] ** 2
    levels[k] = Math.sqrt(value / (2 * radius + 1)) * (k / 100) ** e.tilt
  }
  for (let at = -n / 2; at < out.length; at += n / 4) {
    re.fill(0)
    im.fill(0)
    for (let k = 1; k < n / 2; k++) {
      phase[k] += (tau * k) / 4 + (rand() - 0.5) * e.drift * 2
      re[k] = re[n - k] = levels[k] * Math.cos(phase[k])
      im[k] = levels[k] * sin(phase[k])
      im[n - k] = -im[k]
    }
    transform(true)
    for (let i = Math.max(0, -at); i < n && at + i < out.length; i++)
      out[at + i] += re[i] * sin((Math.PI * i) / n) ** 2
  }
  return normalize([out], true)
}
// Modal synthesis. Each resonator bank is excited by the same short input.
// A damped recurrence preserves the changing tails after a strike.
function model(e, rand) {
  const out = blank(Math.floor(rate * (e.decay + 0.2))),
    input = blank(out.length)
  const src = e.exciter === 'Recording' ? decode(e.source) : null
  for (let i = 0; i < input.length; i++) {
    const t = i / rate
    input[i] = src
      ? (src[i] ?? 0)
      : e.exciter === 'Mallet'
        ? t < 0.002
          ? sin((t * Math.PI) / 0.002)
          : 0
        : e.exciter === 'Pluck'
          ? Math.exp(-t * 1300)
          : e.exciter === 'Bow'
            ? (rand() - 0.5) * Math.min(1, t * 30) * Math.exp((-t * 4) / e.decay)
            : (rand() - 0.5) * Math.exp(-t * 70)
  }
  const ratios = {
    String: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    Bell: [1, 2.01, 2.98, 4.13, 5.42, 6.8, 8.2],
    Bar: [1, 2.756, 5.404, 8.933, 13.34, 18.64],
    Tube: [1, 3, 5, 7, 9, 11, 13, 15],
  }[e.resonator]
  for (const [j, h] of ratios.entries()) {
    const pole = Math.exp((-6.9 * (1 + j * (1 - e.brightness) * 0.45)) / (rate * e.decay))
    const freq = 220 * h * (1 + e.coupling * j * j * 0.00085)
    const a = 2 * pole * Math.cos((tau * freq) / rate),
      b = -pole * pole
    const drive = sin((j + 1) * Math.PI * e.strike) * h ** (e.brightness - 1.1)
    let last = 0,
      prev = 0
    for (let i = 0; i < out.length; i++) {
      const y = input[i] * drive + a * last + b * prev
      out[i] += y
      prev = last
      last = y
    }
  }
  return normalize([out])
}
function drum(e, rand) {
  const out = blank(Math.ceil(rate * Math.max(e.decay, e.tail, e.snap / 1000) * 1.3))
  let phase = 0,
    low = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / rate,
      noise = rand() * 2 - 1
    phase += (tau * e.hz * 2 ** ((e.drop / 12) * Math.exp((-1000 * t) / e.sweep))) / rate
    low += (noise - low) * (0.02 + e.color * 0.98)
    out[i] =
      e.body * sin(phase) * Math.exp((-6 * t) / e.decay) +
      e.noise * low * Math.exp((-6 * t) / e.tail) +
      e.attack * (noise + sin(tau * 3100 * t)) * 0.6 * Math.exp((-5000 * t) / e.snap)
  }
  return normalize([out])
}
function texture(e, rand) {
  const left = blank(rate * 4),
    right = blank(left.length)
  let bed = 0
  for (let i = 0; i < left.length; i++) {
    const t = i / rate
    bed += (rand() * 2 - 1 - bed) * clamp(0.03 + e.tone / 12000)
    left[i] = right[i] = e.air * bed * (0.5 + 0.45 * sin(tau * t * 0.5))
    if (rand() >= e.density / rate) continue
    const pan = 0.5 + e.width * (rand() - 0.5),
      hz = e.tone * 2 ** ((rand() - 0.5) * 4 * e.chaos)
    const size = Math.round(((rate * e.decay) / 1000) * (0.55 + rand()))
    let low = 0
    for (let k = 0; k < size && i + k < left.length; k++) {
      const p = k / size,
        n = rand() * 2 - 1
      low += (n - low) * 0.09
      const phase = (tau * hz * k) / rate
      const v =
        e.texture === 'Rain'
          ? sin(phase * (1 + 0.28 * p)) * 0.6 + n * 0.4
          : e.texture === 'Wind'
            ? low * sin(Math.PI * p)
            : e.texture === 'Chimes'
              ? sin(phase) + 0.33 * sin(phase * 2.74)
              : n * Math.exp(-p * 18)
      const env = v * Math.exp(-5 * p)
      left[i + k] += env * Math.sqrt(1 - pan)
      right[i + k] += env * Math.sqrt(pan)
    }
  }
  return normalize([left, right], true)
}
export function synthesize(e) {
  const rand = randomSequence(e.seed)
  if (e.type === 'sample') return [decode(e.source)]
  if (e.type === 'granular') return grainCloud(e, rand)
  if (e.type === 'spectral') return spectral(e, rand)
  if (e.type === 'physical') return model(e, rand)
  if (e.type === 'drum') return drum(e, rand)
  if (e.type === 'texture') return texture(e, rand)
  const out = blank(rate * 3)
  for (const [i, level] of e.partials.entries()) {
    if (!level) continue
    const f = 220 * (i + 1) * (1 + e.stretch * i)
    if (f >= rate / 2) continue
    const step = (tau * f) / rate
    const decay = Math.exp((-e.fall * i) / 24 / rate)
    let amp = level
    for (let j = 0; j < out.length; j++) {
      out[j] += amp * sin(step * j)
      amp *= decay
    }
  }
  return normalize([out], true)
}

const programs = new WeakMap()
export function engineBuffer(ctx, e) {
  if (!programs.has(ctx)) programs.set(ctx, new Map())
  const cache = programs.get(ctx),
    key = JSON.stringify(e)
  if (!cache.has(key)) {
    const channels = synthesize(e)
    const buffer = ctx.createBuffer(channels.length, channels[0].length, rate)
    channels.forEach((a, i) => buffer.copyToChannel(a, i))
    if (cache.size >= 24) cache.delete(cache.keys().next().value)
    cache.set(key, buffer)
  }
  return cache.get(key)
}
