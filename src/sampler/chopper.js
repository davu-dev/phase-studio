import { uniqueSlug } from './instrument.js'

export const maxPads = 16
export const stepCounts = [4, 8, 16, 32]

// Measure short attacks against a decaying peak, using both channels
// without cancellation. Snap each marker back to the actual leading edge.
export function detectTransients(channels, rate, { start, end }, sensitivity = 60) {
  const window = Math.max(1, Math.round(rate * .005))
  const strength = Math.max(0, Math.min(1, sensitivity / 100))
  const gap = Math.round(rate * (.09 - .055 * strength))
  const levels = new Float32Array(Math.ceil((end - start) / window))
  let peak = 0
  for (const samples of channels) {
    for (let i = 0; i < levels.length; i++) {
      const first = start + i * window, stop = Math.min(end, first + window)
      let level = levels[i]
      for (let f = first; f < stop; f++) level = Math.max(level, Math.abs(samples[f]))
      levels[i] = level
      peak = Math.max(peak, level)
    }
  }
  const threshold = Math.max(.0001, peak * (.018 + .52 * (1 - strength) ** 2))
  const candidates = []
  let prior = 0
  for (let i = 0; i < levels.length; i++) {
    const previous = prior, level = levels[i]
    prior = Math.max(level, prior * .88)
    const score = level - previous
    if (score < threshold || level < previous * 1.22) continue
    const first = start + i * window, stop = Math.min(end, first + window)
    const edge = previous + .12 * score
    let frame = first
    while (frame < stop && !channels.some(samples => Math.abs(samples[frame]) >= edge)) frame++
    if (frame - start >= gap / 2 && end - frame >= window) candidates.push({ frame, score })
  }
  const markers = []
  for (const { frame } of candidates.sort((a, b) => b.score - a.score)) {
    if (markers.every(other => Math.abs(frame - other) >= gap)) markers.push(frame)
    if (markers.length === maxPads - 1) break
  }
  return markers.sort((a, b) => a - b)
}

function newSelector(instrument, n, used) {
  return uniqueSlug(instrument.slug.slice(0, 60) + '_' + n, used)
}

export function cutZones(instrument, markers, voices) {
  const { trimFrames, assetId, zones } = instrument
  const boundaries = [trimFrames.start, ...markers, trimFrames.end]
  if (markers.length >= maxPads) throw Error('A chopper can use up to 16 pads.')
  const used = [...voices, ...zones]
  return boundaries.slice(1).map((end, i) => {
    const start = boundaries[i]
    if (!Number.isSafeInteger(end) || end <= start) throw Error('Leave at least one frame per slice.')
    const slug = zones[i]?.slug ?? newSelector(instrument, i + 1, used)
    used.push({ slug })
    return { ...zones[i], slug, assetId, trimFrames: { start, end } }
  })
}

function trim(zone, changes) {
  return { ...zone, trimFrames: { ...zone.trimFrames, ...changes } }
}

export function splitPad(instrument, zones, index, frame, voices) {
  const pad = zones[index]
  const { start, end } = pad.trimFrames
  if (zones.length >= maxPads || !Number.isSafeInteger(frame) || frame <= start || frame >= end)
    throw Error('Choose a frame inside the pad and keep at most 16 slices.')
  const slug = newSelector(instrument, zones.length + 1, [...voices, ...zones])
  const extra = { slug, assetId: pad.assetId, trimFrames: { start: frame, end } }
  return [...zones.slice(0, index), trim(pad, { end: frame }), extra, ...zones.slice(index + 1)]
}

export function moveMarker(zones, index, frame) {
  const left = zones[index - 1], right = zones[index]
  const at = Math.min(right.trimFrames.end - 1, Math.max(left.trimFrames.start + 1, Math.round(frame)))
  return zones.map((z, i) => i === index - 1 ? trim(z, { end: at }) : i === index ? trim(z, { start: at }) : z)
}

export function removePad(zones, index) {
  if (zones.length <= 1) return zones
  const next = [...zones]
  const [removed] = next.splice(index, 1)
  if (index) next[index - 1] = trim(next[index - 1], { end: removed.trimFrames.end })
  else next[0] = trim(next[0], { start: removed.trimFrames.start })
  return next
}

export function keepSteps(steps, zones) {
  const known = new Set(zones.map(z => z.slug))
  return steps.map(slug => known.has(slug) ? slug : null)
}

export function patternCode(steps) {
  if (!stepCounts.includes(steps.length) || steps.some(slug => slug !== null &&
      (typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(slug)))) throw Error('Invalid slice sequence.')
  return 's("' + steps.map(slug => slug ?? '~').join(' ') + '").cut(1)'
}
