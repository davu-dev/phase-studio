import { clamp, scales } from './model.js'
import { stretch } from '../resample/stretch.js'
import { frameTransform } from '../resample/spectrum.js'
import { period } from '../sampler/pitch.js'

const tau = 2 * Math.PI
export function quantize(midi, key, scale) {
  const notes = scales[scale]
  let best = Math.round(midi),
    distance = Infinity
  for (let note = Math.max(0, best - 6); note <= Math.min(127, Math.ceil(midi) + 6); note++) {
    if (notes.includes((note - key + 120) % 12) && Math.abs(note - midi) < distance) {
      distance = Math.abs(note - midi)
      best = note
    }
  }
  return clamp(best, 0, 127)
}
// Overlapping short windows share a single pitch decision between channels.
function analyze({ channels: [pcm], rate }) {
  const stride = Math.max(1, Math.floor(rate / 8000)),
    hop = Math.ceil(rate * 0.02)
  const n = Math.min(Math.floor(pcm.length / stride), Math.floor((0.052 * rate) / stride))
  const rows = []
  for (let frame = 0; frame < pcm.length; frame += hop) {
    const at = clamp(frame - Math.floor((n * stride) / 2), 0, pcm.length - n * stride)
    const slice = Float32Array.from({ length: n }, (_, i) => pcm[at + i * stride])
    const root = n > 12 && period(slice, rate / stride)
    let power = 0,
      z = 0
    for (let j = 0; j < n; j++) {
      power += slice[j] ** 2
      if (j && slice[j] * slice[j - 1] < 0) z++
    }
    rows.push({
      level: Math.sqrt(power / Math.max(1, n)),
      z: z / n,
      midi: root && root.confidence > 0.72 ? 69 + 12 * Math.log2(root.hz / 440) : null,
    })
  }
  return rows
}
function interpolate(values, x) {
  const a = clamp(x * values.length, 0, values.length - 1),
    i = Math.floor(a)
  return values[i] + ((values[i + 1] ?? values[i]) - values[i]) * (a - i)
}

// Keep excitation phase and fine harmonic structure. Move only the smoothed
// magnitude envelope. A saw carrier replaces the excitation in vocoder mode.
function spectralVoice(pcm, rate, semitones, carrier = 0) {
  const n = rate >= 36000 ? 2048 : 1024,
    hop = n / 4
  const fft = frameTransform(n),
    out = new Float32Array(pcm.length)
  const synth = carrier ? frameTransform(n) : null
  const tone = carrier && Float32Array.from(pcm, (_, i) => 2 * (((i * carrier) / rate) % 1) - 1)
  const radius = Math.ceil((210 * n) / rate),
    env = new Float32Array(n / 2 + 1),
    scale = 2 ** (semitones / 12)
  for (let at = -n + hop; at < pcm.length; at += hop) {
    fft.read(pcm, at)
    const { re, im } = fft
    const power = new Float64Array(n / 2 + 2)
    for (let i = 0; i <= n / 2; i++) power[i + 1] = power[i] + Math.hypot(re[i], im[i])
    for (let i = 0; i <= n / 2; i++) {
      const a = Math.max(0, i - radius),
        b = Math.min(n / 2 + 1, i + radius + 1)
      env[i] = (power[b] - power[a]) / (b - a)
    }
    if (synth) synth.read(tone, at)
    const result = synth ?? fft
    for (let k = 0; k <= n / 2; k++) {
      const v = env[Math.round(k / scale)] ?? 0
      const factor = synth ? v * 0.14 * (1 + Math.sqrt(k)) : clamp(v / (env[k] + 1e-7), 0.13, 7)
      for (const j of k && k < n / 2 ? [k, n - k] : [k]) {
        result.re[j] *= factor
        result.im[j] *= factor
      }
    }
    result.add(out, at)
  }
  return out
}
function repeat(pcm, rate, edit) {
  const out = new Float32Array(pcm.length)
  const size = Math.min(
    pcm.length,
    Math.max(2, Math.round(rate * (edit.mode === 'freeze' ? 0.072 : 60 / edit.bpm / edit.division))),
  )
  const overlap = Math.min(Math.floor(size / 4), Math.ceil(rate * (edit.mode === 'freeze' ? 0.016 : 0.003)))
  const step = edit.mode === 'freeze' ? size - overlap : size
  const base = edit.mode === 'freeze' ? Math.floor((pcm.length - size) / 2) : 0
  for (let at = 0; at < pcm.length; at += step) {
    const offset = edit.mode === 'retrigger' ? Math.floor(at / (step * edit.repeats)) * step * edit.repeats : base
    for (let j = 0; j < size && at + j < pcm.length; j++) {
      const v = pcm[offset + j] ?? 0
      if (edit.mode === 'freeze') {
        const f = at && j < overlap ? j / overlap : 1
        out[at + j] = f * v + (1 - f) * out[at + j]
      } else out[at + j] = v * Math.min(1, (j + 1) / Math.max(1, overlap), (size - j) / Math.max(1, overlap))
    }
  }
  return out
}
export function vocal(audio, edit) {
  const { mode, pitch = 0, formant = 0, key = 0, scale = 'Major', amount = 1, mix = 1 } = edit
  const { channels, rate } = audio,
    length = channels[0].length
  if (length < 32 || length > rate * 30)
    throw Error('Select at least 32 samples and up to 30 seconds for vocal processing.')
  const transpose = shift => stretch(audio, length, [], typeof shift === 'function' ? shift : () => shift)
  let result
  switch (mode) {
    case 'shift':
      result = pitch ? transpose(pitch) : channels
      if (formant !== pitch) result = result.map(c => spectralVoice(c, rate, formant - pitch))
      break
    case 'correct': {
      const track = analyze(audio).map(({ midi }) =>
        midi == null ? 0 : clamp(quantize(midi, key, scale) - midi, -3, 3) * amount,
      )
      result = transpose(x => interpolate(track, x))
      break
    }
    case 'choir':
    case 'double':
    case 'harmony': {
      const intervals = mode === 'choir' ? [-12, -0.14, 0.15, 7, 12] : mode === 'double' ? [0.12] : [pitch]
      result = channels.map(c => c.slice())
      for (const [i, shift] of intervals.entries()) {
        const moved = transpose(shift),
          delay = mode === 'harmony' ? 0 : Math.round(rate * (0.012 + 0.006 * i))
        for (const [c, out] of result.entries())
          for (let j = delay; j < length; j++)
            out[j] +=
              (moved[c][j - delay] * (channels.length === 2 && c === i % 2 ? 0.56 : 0.85)) /
              Math.sqrt(intervals.length)
      }
      result = result.map(c => c.map(x => x * 0.69))
      break
    }
    case 'vocoder':
      result = channels.map(c => spectralVoice(c, rate, formant, edit.carrier))
      break
    case 'morph': {
      const source = channels.map(c => spectralVoice(c, rate, formant))
      result = source.map((c, k) => c.map((v, i) => channels[k][i] + ((v - channels[k][i]) * i) / length))
      break
    }
    case 'vowel':
    case 'consonant':
    case 'breath': {
      const rows = analyze(audio),
        peak = rows.reduce((n, row) => Math.max(n, row.level), 0)
      const gains = rows.map(({ midi, level, z }) => {
        const kind = midi !== null && z < 0.32 ? 'vowel' : level < peak * 0.25 ? 'breath' : 'consonant'
        return kind === mode ? 1 : 0
      })
      result = channels.map(c => c.map((v, i) => v * interpolate(gains, i / length)))
      break
    }
    case 'stutter':
    case 'retrigger':
    case 'freeze':
      result = channels.map(c => repeat(c, rate, edit))
      break
    default:
      throw Error('Choose a vocal process.')
  }
  const peak = result.reduce((p, c) => c.reduce((a, v) => Math.max(a, Math.abs(v)), p), 1)
  return { rate, channels: result.map((c, k) => c.map((v, i) => (v / peak) * mix + channels[k][i] * (1 - mix))) }
}
