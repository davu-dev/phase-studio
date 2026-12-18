// Waveform-similarity overlap-add. Each short grain plays at the requested
// pitch. Its position on the source is independent of the output clock.
// Find ONE alignment across all channels, even if their polarities differ.
function align(channels, rate, left, target, span, lo, hi) {
  const radius = Math.round(.013 * rate)
  const from = Math.max(Math.ceil(lo - left), Math.ceil(target - left - radius))
  const to = Math.min(Math.floor(hi - span - left), Math.floor(target - left + radius))
  const count = Math.floor(Math.min(span, hi - left)) - 1
  if (from >= to || count < 8) return target
  const base = Math.round(left)
  const stride = Math.max(1, Math.floor(rate / 6000))
  function score(lag) {
    let aa = 0, bb = 0, ab = 0
    for (const input of channels) {
      for (let i = base; i < base + count; i += stride) {
        const a = input[i], b = input[i + lag]
        aa += a * a
        ab += a * b
        bb += b * b
      }
    }
    const similarity = aa * bb > 1e-15 ? ab / Math.sqrt(aa * bb) : 0
    const distance = (left + lag - target) / radius
    return similarity - .08 * distance * distance
  }
  let best = Math.max(from, Math.min(to, Math.round(target - left)))
  let peak = score(best)
  if (peak >= .999999) return left + best
  function search(start, end, step) {
    for (let lag = start; lag <= end; lag += step) {
      const value = score(lag)
      if (value > peak) {
        best = lag
        peak = value
      }
    }
  }
  search(from, to, stride)
  if (stride > 1) search(Math.max(from, best - stride), Math.min(to, best + stride), 1)
  if (peak < .1) return target
  if (best === from || best === to) return left + best
  // Interpolate the correlation maximum to avoid accumulating a one-
  // sample pitch error at every crossfade, particularly with low rates.
  const a = score(best - 1), c = score(best + 1)
  const delta = a < peak && c < peak ? .5 * (a - c) / (a - 2 * peak + c) : 0
  return left + best + delta
}

// Fractional-delay, windowed-sinc interpolation. For upward transposition
// lower the low-pass cutoff before resampling to prevent folded harmonics.
function interpolator() {
  const radius = 16, phases = 256
  const tables = []
  return (samples, position, step, start, end) => {
    const index = Math.floor(position)
    const fraction = Math.round((position - index) * phases)
    if (!fraction && step <= 1) return samples[index]
    const band = Math.ceil(32 * Math.max(1, step))
    const key = (band - 32) * (phases + 1) + fraction
    let weights = tables[key]
    if (!weights) {
      weights = tables[key] = new Float64Array(2 * radius)
      let total = 0
      for (let i = 0; i < weights.length; i++) {
        const x = i - radius + 1 - fraction / phases
        const a = Math.PI * x / radius
        const w = Math.PI * x * 32 / band
        const window = .42 + .5 * Math.cos(a) + .08 * Math.cos(2 * a)
        total += weights[i] = window * (w ? Math.sin(w) / w : 1)
      }
      for (let i = 0; i < weights.length; i++) weights[i] /= total
    }
    let value = 0
    const offset = index - radius + 1
    // Do not pull a later attack into the end of an earlier grain.
    const limit = Math.min(weights.length, end - offset)
    for (let i = Math.max(0, start - offset); i < limit; i++)
      value += weights[i] * samples[offset + i]
    return value
  }
}

function anchors(points, count, length) {
  const result = [{ source: 0, dest: 0 }]
  for (const { x, y } of points) {
    if ((x === 0 && y === 0) || (x === 1 && y === 1)) continue
    const source = Math.round(x * count), dest = Math.round(y * length)
    const last = result.at(-1)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(source > last.source && source < count &&
        dest > last.dest && dest < length)) throw Error('Keep warp markers in order, at least one frame apart.')
    result.push({ source, dest })
  }
  result.push({ source: count, dest: length })
  return result
}

// A transient in the gap between two analysis windows can disappear
// under compression, or be heard twice under expansion. Pin strong new
// attacks to the user's piecewise-linear map before matching the grains.
function preserveAttacks(channels, rate, markers) {
  const block = Math.round(rate * .002)
  const result = [markers[0]]
  for (let m = 1; m < markers.length; m++) {
    const a = markers[m - 1], b = markers[m]
    const scale = (b.dest - a.dest) / (b.source - a.source)
    let envelope = 0
    for (let start = a.source; start < b.source; start += block) {
      const end = Math.min(start + block, b.source)
      let peak = 0, source = end
      for (const input of channels) {
        for (let i = start; i < end; i++) {
          const level = Math.abs(input[i])
          if (level > peak) peak = level
          if (level > .004 + 1.5 * envelope && i < source) source = i
        }
      }
      if (peak > .015 + 4 * envelope && source - result.at(-1).source > block * 4 && b.source - source > block) {
        const dest = a.dest + Math.round((source - a.source) * scale)
        if (dest > result.at(-1).dest && dest < b.dest) result.push({ source, dest })
      }
      envelope = Math.max(peak, envelope * .8)
    }
    result.push(b)
  }
  return result
}

export function stretch({ channels, rate }, length, points, pitch) {
  const count = channels[0].length
  const map = anchors(points, count, length)
  if (!pitch && map.every(p => p.source === p.dest)) return channels.map(c => c.slice())
  const markers = preserveAttacks(channels, rate, map)
  const output = channels.map(() => new Float32Array(length))
  const hop = Math.round(.02 * rate)
  const positions = new Float64Array(hop + 1)
  const ratios = new Float64Array(hop)
  const read = interpolator()
  for (let m = 1; m < markers.length; m++) {
    const a = markers[m - 1], b = markers[m]
    const inputSpan = b.source - a.source, outputSpan = b.dest - a.dest
    const step = Math.min(hop, Math.max(1, Math.floor(inputSpan / 2)))
    const grains = Math.ceil(outputSpan / step)
    let left = a.source, start = a.dest
    for (let grain = 1; grain <= grains; grain++) {
      const end = a.dest + Math.round(outputSpan * grain / grains)
      const size = end - start
      // Integrate pitch across the overlap. This keeps both grains at
      // the same instantaneous playback rate during a pitch bend.
      for (let i = 0; i < size; i++) {
        const ratio = pitch ? 2 ** (pitch((start + i) / Math.max(1, count - 1)) / 12) : 1
        ratios[i] = ratio
        positions[i + 1] = positions[i] + ratio
      }
      const span = positions[size]
      // Play the beginning of each segment once, then extend its sustain.
      const protect = grain === 1 ? 0 : Math.min(Math.round(.004 * rate), Math.floor(inputSpan / 4))
      const lo = a.source + protect
      const target = Math.max(lo, a.source + (end - a.dest) * inputSpan / outputSpan - span)
      // Explicit markers stay sample-exact. Search only between them.
      const right = end === b.dest ? b.source - span :
        align(channels, rate, left, target, span, lo, b.source)
      for (let i = 0; i < size; i++) {
        const l = left + positions[i], r = right + positions[i]
        const weight = r < a.source ? 0 : l >= b.source ? 1 : .5 - .5 * Math.cos(Math.PI * i / size)
        for (let c = 0; c < channels.length; c++) {
          const v = weight < 1 ? read(channels[c], l, ratios[i], a.source, b.source) : 0
          const w = weight > 0 ? read(channels[c], r, ratios[i], a.source, b.source) : 0
          output[c][start + i] = v + (w - v) * weight
        }
      }
      left = right + span
      start = end
    }
  }
  return output
}
