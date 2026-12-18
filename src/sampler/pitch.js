// Compare equal-length, DC-free windows. Normalizing each correlation by
// both energies makes a decaying hum comparable to the sustained part.
export function period(samples, rate) {
  const count = Math.floor(samples.length / 2)
  const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length
  const centered = samples.map(v => v - mean)
  let energy = 0
  for (let i = 0; i < count; i++) energy += centered[i] ** 2
  if (energy < count * 1e-7) return null
  const correlations = []
  let best = 0
  for (let lag = 1; lag <= count; lag++) {
    let dot = 0, shifted = 0
    for (let i = 0; i < count; i++) {
      dot += centered[i] * centered[i + lag]
      shifted += centered[i + lag] ** 2
    }
    const value = shifted ? dot / Math.sqrt(shifted * energy) : 0
    correlations[lag] = value
    if (lag > rate / 1500 && lag < rate / 48) best = Math.max(best, value)
  }
  if (best < 0.6) return null
  // Prefer the first strong local maximum over integer multiples. Interpolate
  // the peak so tuning isn't quantized to a whole number of sample frames.
  for (let i = Math.ceil(rate / 1500); i < Math.min(count, rate / 48); i++) {
    const a = correlations[i - 1], b = correlations[i], c = correlations[i + 1]
    if (b < best * 0.94 || b <= a || b < c) continue
    return { hz: rate / (i + (a - c) / (2 * (a - 2 * b + c))), confidence: b }
  }
  return null
}

export function estimateRoot(samples, rate) {
  if (!(rate > 0) || !samples?.length) return null
  // Bound the work for long, high-rate files. Average groups before thinning
  // and inspect up to 32 evenly spaced 64 ms frames across the entire trim.
  const step = Math.max(1, Math.floor(rate / 8000))
  const size = Math.min(Math.floor(samples.length / step), Math.round(0.064 * rate / step))
  if (size < 0.024 * rate / step) return null
  const count = Math.min(32, Math.ceil(samples.length / (step * size)))
  const frame = new Float32Array(size)
  const roots = []
  for (let n = 0; n < count; n++) {
    let offset = Math.round(n * (samples.length - size * step) / Math.max(1, count - 1))
    for (let i = 0; i < size; i++) {
      let sum = 0
      for (let j = 0; j < step; j++) sum += samples[offset++]
      frame[i] = sum / step
    }
    const root = period(frame, rate / step)
    if (root) roots.push(root)
  }
  if (!roots.length) return null
  roots.sort((a, b) => a.hz - b.hz)
  const median = roots[Math.floor(roots.length / 2)].hz
  const stable = roots.filter(r => Math.abs(1200 * Math.log2(r.hz / median)) < 65)
  const hz = stable.reduce((sum, r) => sum + r.hz, 0) / stable.length
  const confidence = stable.reduce((sum, r) => sum + r.confidence, 0) / Math.max(roots.length, 3)
  return { hz, confidence: Math.min(confidence, 1) }
}
