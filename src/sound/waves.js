import { period } from '../sampler/pitch.js'
import { frameTransform } from '../resample/spectrum.js'

const size = 256
const tau = 2 * Math.PI
const peak = data => data.reduce((max, y) => Math.max(max, Math.abs(y)), 0)

export function normalize(frame) {
  const mean = frame.reduce((sum, y) => sum + y, 0) / frame.length
  const centered = Array.from(frame, y => y - mean)
  const max = peak(centered)
  return max < 1e-8 ? centered.fill(0) : centered.map(y => y / max)
}

// Look for a stable, audible period inside the selection. Bounded analysis
// windows and downsampling keep this inexpensive even on a long recording.
// Analyze channels separately so out-of-phase stereo doesn't disappear.
export function estimateCycle(buffer, start = 0, end = buffer.length) {
  const rate = buffer.sampleRate
  const step = Math.max(1, Math.floor(rate / 12000))
  const count = Math.min(Math.floor((end - start) / step), Math.round(.064 * rate / step))
  if (start < 0 || end > buffer.length || count < 4) return null
  const frame = new Float32Array(count)
  const window = count * step
  const windows = Math.min(12, Math.ceil((end - start) / window))
  let best = 0, cycle = null
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let w = 0; w < windows; w++) {
      const from = start + Math.round(w * (end - start - window) / Math.max(1, windows - 1))
      let sum = 0, energy = 0, index = from
      for (let i = 0; i < count; i++) {
        let value = 0
        for (let j = 0; j < step; j++) value += samples[index++]
        frame[i] = value / step
        sum += frame[i]
        energy += frame[i] ** 2
      }
      const root = period(frame, rate / step)
      if (!root) continue
      const mean = sum / count
      const score = root.confidence ** 8 * Math.sqrt(Math.max(0, energy / count - mean ** 2))
      if (score <= best) continue
      best = score
      const length = Math.round(rate / root.hz)
      // Align captures to the nearest rising zero crossing so adjacent
      // sustained notes reinforce one another when morphed together.
      const middle = from + Math.floor((window - length) / 2)
      let at = middle, distance = Infinity
      for (let i = from + 1; i <= from + window - length; i++) {
        if (samples[i - 1] <= mean && samples[i] > mean && Math.abs(i - middle) < distance) {
          at = i
          distance = Math.abs(i - middle)
        }
      }
      cycle = { start: at, end: at + length, hz: root.hz }
    }
  }
  return cycle
}

export function extractCycle(buffer, start = 0, end = buffer.length, auto = true) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > buffer.length || end - start < 2)
    throw Error('Select at least two samples inside the recording.')
  const cycle = auto && estimateCycle(buffer, start, end)
  if (cycle) ({ start, end } = cycle)
  const length = end - start
  if (length > buffer.sampleRate) throw Error('Select a shorter cycle of up to one second.')
  let source, strongest = 0
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel).subarray(start, end)
    const mean = samples.reduce((sum, y) => sum + y, 0) / length
    const energy = samples.reduce((sum, y) => sum + (y - mean) ** 2, 0)
    if (energy > strongest) {
      source = samples
      strongest = energy
    }
  }
  if (strongest < length * 1e-14) throw Error('Select a cycle containing audible sound.')
  // Windowed sinc interpolation wraps only inside the chosen period. Scale
  // the low-pass cutoff with the ratio when reducing a longer cycle.
  const stride = length / size
  const scale = Math.max(1, stride)
  const radius = 8 * scale
  return normalize(Array.from({ length: size }, (_, i) => {
    const x = i * stride
    let value = 0, weight = 0
    for (let j = Math.ceil(x - radius); j <= x + radius; j++) {
      const phase = Math.PI * (x - j) / scale
      const sinc = phase ? Math.sin(phase) / phase : 1
      const w = sinc * (.5 + .5 * Math.cos(phase / 8))
      value += w * source[(j % length + length) % length]
      weight += w
    }
    return value / weight
  }))
}

// FFT scratch space is reused synchronously. Return independent Web Audio
// coefficients (cosine, sine), without DC or the ambiguous Nyquist sample.
const analysis = frameTransform(size)
function spectrum(fft, samples) {
  const { re, im, transform } = fft
  re.set(samples)
  im.fill(0)
  transform(false)
  const real = new Float32Array(size / 2), imag = new Float32Array(size / 2)
  for (let k = 1; k < real.length; k++) {
    real[k] = 2 * re[k] / re.length
    imag[k] = -2 * im[k] / re.length
  }
  return { real, imag }
}

export function cycleSpectrum(frame) {
  if (frame.length !== size) throw Error('A wavetable frame needs 256 samples.')
  return spectrum(analysis, frame)
}

export function harmonics(frame, count = 16) {
  const { real, imag } = cycleSpectrum(frame)
  return Array.from({ length: Math.min(count, real.length - 1) }, (_, i) => Math.hypot(real[i + 1], imag[i + 1]))
}

// Add only the change in the requested partial. Retain its phase and all
// the other harmonics, scaling down together only if the result overloads.
export function setHarmonic(frame, order, magnitude) {
  const { real, imag } = cycleSpectrum(frame)
  if (!Number.isInteger(order) || order < 1 || order >= real.length || !Number.isFinite(magnitude))
    throw Error('Choose a harmonic from 1 to 127 and a finite amplitude.')
  const old = Math.hypot(real[order], imag[order])
  const delta = Math.max(0, Math.min(4 / Math.PI, magnitude)) - old
  const angle = old < 1e-7 ? 0 : Math.atan2(real[order], imag[order])
  const result = Array.from(frame, (y, i) => y + delta * Math.sin(tau * order * i / size + angle))
  const max = peak(result)
  return max > 1 ? result.map(y => y / max) : result
}

// Oversample before nonlinear edits. Web Audio can then band-limit the
// resulting complex spectrum for the actual (possibly modulated) note.
const resolution = 4096
const synthesis = frameTransform(resolution)
function render({ real, imag }) {
  const { re, im, transform } = synthesis
  re.fill(0)
  im.fill(0)
  for (let k = 1; k < real.length; k++) {
    re[k] = re[resolution - k] = real[k] / 2
    im[k] = -imag[k] / 2
    im[resolution - k] = imag[k] / 2
  }
  transform(true)
  return re
}

export function shapeSpectrum(source, { bend = 0, skew = 0, fold = 0, sync = 1, fm = 0, ratio = 2 }) {
  let result = source
  if (bend || skew || fold || sync !== 1 || fm) {
    const input = render(source)
    const split = .5 + .42 * skew
    const shaped = new Float64Array(resolution)
    for (let i = 0; i < resolution; i++) {
      // Slave phase restarts at each master wrap, including fractional
      // ratios. Skew moves the half-cycle point; bend curves the phase.
      // A sine modulator at an integer multiple of the carrier completes
      // whole cycles within one period. Integrate its frequency offset
      // once here so all detuned copies retain that same harmonic ratio.
      const t = i / resolution
      const master = fm ? (t + fm * (1 - Math.cos(tau * ratio * t)) / tau) % 1 : t
      const phase = master * sync % 1
      const p = phase < split ? .5 * phase / split : .5 + .5 * (phase - split) / (1 - split)
      // At maximum bend the last fraction of the cycle can round up to 1.
      const x = resolution * (p + bend * p * (1 - p)) % resolution
      const left = Math.floor(x)
      const sample = input[left] + (input[(left + 1) % resolution] - input[left]) * (x - left)
      // A triangle transfer curve reflects either polarity at ±1.
      const turn = (sample * (1 + 4 * fold) + 1) / 4
      shaped[i] = fold ? 1 - Math.abs(4 * (turn - Math.floor(turn)) - 2) : sample
    }
    result = spectrum(synthesis, shaped)
  }
  const max = peak(render(result))
  if (max <= 1) return result
  return { real: result.real.map(y => y / max), imag: result.imag.map(y => y / max) }
}
