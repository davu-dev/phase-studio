// Radix-2 transform. Keep the butterfly tables and working buffers local
// to an analysis pass so large selections do not allocate on every hop.
export function frameTransform(size) {
  const re = new Float64Array(size), im = new Float64Array(size)
  const cos = new Float64Array(size / 2), sin = new Float64Array(size / 2)
  const window = new Float64Array(size), reverse = new Uint16Array(size)
  for (let i = 0; i < size; i++) {
    const phase = i * 2 * Math.PI / size
    reverse[i] = (reverse[i >>> 1] >>> 1) | ((i & 1) * size / 2)
    window[i] = .5 - .5 * Math.cos(phase)
    if (i < size / 2) {
      cos[i] = Math.cos(phase)
      sin[i] = Math.sin(phase)
    }
  }
  function transform(inverse) {
    for (let i = 0; i < size; i++) {
      const j = reverse[i]
      if (j <= i) continue
      const r = re[i], q = im[i]
      re[i] = re[j]
      im[i] = im[j]
      re[j] = r
      im[j] = q
    }
    for (let step = 1; step < size; step *= 2) {
      const stride = size / (2 * step)
      for (let start = 0; start < size; start += 2 * step) {
        for (let i = start, k = 0; i < start + step; i++, k += stride) {
          const j = i + step, c = cos[k], s = inverse ? sin[k] : -sin[k]
          const r = c * re[j] - s * im[j], q = c * im[j] + s * re[j]
          re[j] = re[i] - r
          im[j] = im[i] - q
          re[i] += r
          im[i] += q
        }
      }
    }
  }
  function read(input, offset) {
    for (let i = 0; i < size; i++) re[i] = (input[offset + i] ?? 0) * window[i]
    im.fill(0)
    transform(false)
  }
  function add(output, offset) {
    transform(true)
    // Four overlapping squared Hann windows sum to exactly 1.5.
    const scale = 1 / (1.5 * size)
    for (let i = Math.max(0, -offset); i < size && offset + i < output.length; i++)
      output[offset + i] += re[i] * window[i] * scale
  }
  return { re, im, read, add, transform }
}

function frameSize(rate, resolution) {
  return Math.min(16384, 2 ** Math.ceil(Math.log2(Math.max(rate * .04, resolution))))
}

export function spectralGain({ channels, rate }, { low, high, db }) {
  if (![low, high, db].every(Number.isFinite) || low < 0 || high <= low || high > rate / 2 || db < -120 || db > 36)
    throw Error('Choose a frequency band inside the recording and a gain from −120 to +36 dB.')
  if (db === 0) return channels.map(pcm => pcm.slice())
  const size = frameSize(rate, 4 * rate / (high - low))
  const { re, im, read, add } = frameTransform(size)
  const scale = 10 ** (db / 20)
  const feather = Math.min((high - low) / 2, 2 * rate / size)
  const weights = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const hz = Math.min(i, size - i) * rate / size
    const edge = Math.min(low === 0 ? Infinity : hz - low, high === rate / 2 ? Infinity : high - hz)
    const blend = .5 + .5 * Math.sin(Math.PI / 2 * Math.max(-1, Math.min(1, edge / feather)))
    weights[i] = 1 + (scale - 1) * blend
  }
  return channels.map(input => {
    const output = new Float32Array(input.length)
    const hop = size / 4
    for (let start = hop - size; start < input.length; start += hop) {
      read(input, start)
      for (let i = 0; i < size; i++) {
        re[i] *= weights[i]
        im[i] *= weights[i]
      }
      add(output, start)
    }
    // Taper the processed signal into the unedited audio at both cuts.
    const edge = Math.min(Math.floor(input.length / 8), Math.round(.003 * rate))
    for (let i = 0; i < edge; i++) {
      const blend = .5 - .5 * Math.cos(Math.PI * i / edge)
      const j = input.length - 1 - i
      output[i] = input[i] + (output[i] - input[i]) * blend
      output[j] = input[j] + (output[j] - input[j]) * blend
    }
    return output
  })
}

// The image is in linear Hz with DC in row zero. Combine powers across
// channels after transforming so inverted stereo material stays visible.
export function magnitudeImage({ channels, rate }, width, height) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      width * height > 4194304 || width > 8192 || height > 4096)
    throw Error('Choose a smaller spectrogram.')
  const size = frameSize(rate, 2 * (height - 1))
  const { re, im, read } = frameTransform(size)
  const result = new Float32Array(width * height)
  const stride = channels[0].length / width
  const windows = Math.max(1, Math.min(8, Math.ceil(2 * stride / size)))
  for (let x = 0; x < width; x++) {
    for (let part = 0; part < windows; part++) {
      const offset = Math.round((x + (part + .5) / windows) * stride) - size / 2
      for (const channel of channels) {
        read(channel, offset)
        for (let bin = 0; bin <= size / 2; bin++) {
          const row = Math.round(2 * bin * (height - 1) / size)
          const index = x + row * width
          const power = (re[bin] ** 2 + im[bin] ** 2) * (bin && bin < size / 2 ? 16 : 4) / (size * size)
          if (power > result[index]) result[index] = power
        }
      }
    }
  }
  // Encode −80 to 0 dBFS, with true silence at zero.
  for (let i = 0; i < result.length; i++) result[i] = Math.max(0, Math.min(1, 1 + Math.log10(result[i]) / 8))
  return result
}
