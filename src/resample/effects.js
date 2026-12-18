import { magnitudeImage, spectralGain } from './spectrum.js'
import { stretch } from './stretch.js'

function frames({ channels, rate }) {
  const count = channels?.[0]?.length
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || !count ||
      ![1, 2].includes(channels.length) ||
      channels.some(channel => !(channel instanceof Float32Array) || channel.length !== count))
    throw Error('Choose a nonempty mono or stereo recording.')
  return count
}

export function spectrogram(audio, width, height) {
  frames(audio)
  return magnitudeImage(audio, width, height)
}

function bounds(value, low, high, label) {
  if (!Number.isFinite(value) || value < low || value > high) throw Error('Check the ' + label + ' range.')
  return value
}

// Envelopes use normalized time inside this selection. Outside the drawn
// range the nearest value holds, including a single constant control point.
function envelope(points, min, max) {
  let prev = -1
  for (const { x, y } of points) {
    bounds(x, 0, 1, 'time')
    bounds(y, min, max, 'envelope')
    if (x <= prev) throw Error('Place control points in increasing time order.')
    prev = x
  }
  let i = 0
  return x => {
    while (i + 1 < points.length && x >= points[i + 1].x) i++
    const a = points[i], b = points[i + 1]
    if (!a) return 0
    return !b || x < a.x ? a.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)
  }
}

function filter(input, rate, { mode, hz }) {
  const high = mode === 'highpass'
  if (!high && mode !== 'lowpass') throw Error('Choose a low-pass or high-pass filter.')
  const w = 2 * Math.PI * bounds(hz, 1, rate / 2 - 1, 'cutoff') / rate
  // Two-pole Butterworth biquad, initialized to the first sample's DC
  // state so the cut itself does not excite a large transient.
  const c = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2
  const a0 = 1 + alpha, a1 = -2 * c / a0, a2 = (1 - alpha) / a0
  const b = (high ? 1 + c : 1 - c) / (2 * a0)
  let x1 = input[0], x2 = x1, y1 = high ? 0 : x1, y2 = y1
  const output = new Float32Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const y = b * (input[i] + (high ? -2 : 2) * x1 + x2) - a1 * y1 - a2 * y2
    output[i] = y
    x2 = x1
    x1 = input[i]
    y2 = y1
    y1 = y
  }
  return output
}

// Only bridge short, paired discontinuities that stand out above both
// surrounding slopes. Leave sustained attacks and zero crossings alone.
function declick(input, rate) {
  const out = input.slice()
  const limit = Math.ceil(rate * .001)
  for (let i = 2; i < input.length - 2; i++) {
    const step = input[i] - input[i - 1]
    if (Math.abs(step) < .03 || Math.abs(step) < 5 * Math.abs(input[i - 1] - input[i - 2])) continue
    const left = input[i - 1]
    for (let j = i + 1; j <= i + limit && j < input.length - 1; j++) {
      const back = input[j] - input[j - 1]
      if (step * back >= 0 || Math.abs(back) < Math.max(.5 * Math.abs(step), 5 * Math.abs(input[j + 1] - input[j])))
        continue
      if (Math.abs(input[j] - left) > .5 * Math.abs(step)) break
      for (let k = i; k < j; k++) out[k] = left + (input[j] - left) * (k - i + 1) / (j - i + 1)
      i = j
      break
    }
  }
  return out
}

export function applyEffect(audio, edit) {
  const count = frames(audio)
  const { rate, channels } = audio
  const { type, points = [] } = edit
  const result = output => ({ channels: output, rate })
  const each = fn => result(channels.map(fn))
  switch (type) {
    case 'reverse': return each(pcm => pcm.slice().reverse())
    case 'fadeIn': return each(pcm => pcm.map((v, i) => v * i / Math.max(1, count - 1)))
    case 'fadeOut': return each(pcm => pcm.map((v, i) => v * (count - 1 - i) / Math.max(1, count - 1)))
    case 'declick': return each(pcm => declick(pcm, rate))
    case 'filter': return each(pcm => filter(pcm, rate, edit))
    case 'saturate': {
      const drive = 10 ** (bounds(edit.drive, 0, 48, 'drive') / 20)
      const scale = Math.tanh(drive)
      return each(pcm => pcm.map(value => Math.tanh(value * drive) / scale))
    }
    case 'gain': {
      const db = envelope(points, -36, 12)
      const output = channels.map(input => input.slice())
      for (let i = 0; i < count; i++) {
        const gain = 10 ** (db(i / Math.max(1, count - 1)) / 20)
        for (const channel of output) channel[i] *= gain
      }
      return result(output)
    }
    case 'spectrum': return result(spectralGain(audio, edit))
    case 'pitch': {
      const pitch = envelope(points, -12, 12)
      if (!points.some(p => p.y !== 0)) return each(pcm => pcm.slice())
      return result(stretch(audio, count, [], pitch))
    }
    case 'transform':
    case 'warp': {
      const shift = type === 'transform' ? bounds(edit.semitones, -12, 12, 'pitch') : 0
      const length = type === 'transform' ? Math.round(count * bounds(edit.ratio, .25, 4, 'duration'))
        : edit.duration === undefined ? count : Math.round(rate * edit.duration)
      bounds(length, Math.max(1, Math.round(count / 4)), 4 * count, 'stretched duration')
      if (length * channels.length * 2 + 44 > 64 * 1024 * 1024)
        throw Error('The stretched recording would exceed 64 MiB. Choose a shorter duration.')
      // One pass preserves attacks and avoids stretching an already
      // resampled signal when pitch and duration both change.
      return result(stretch(audio, length, points, shift ? () => shift : undefined))
    }
    default: throw Error('Choose a supported audio effect.')
  }
}
