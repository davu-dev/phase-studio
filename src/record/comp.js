import { uid } from '../project.js'
import { addClip } from '../arrange/placements.js'
import { newRegion, regionAt, regionTicks, splitRegion } from '../sampler/regions.js'
import { gridFor } from '../studio/conductor.js'
import { checkRange } from '../studio/transport.js'

export function takeRange(take, clock = take.tempoMap?.[0]?.cps * 240) {
  if (!clock?.advance && !(Number.isFinite(clock) && clock > 0)) throw Error('Choose a valid tempo for these takes.')
  const length = Math.ceil(regionTicks(take.start, take.frames / take.sampleRate, clock))
  return { start: take.start, end: take.start + length }
}

// Anchor the captured grid to WAV frame zero, including any latency trim.
// A draft can be recovered after the song has acquired a different map.
export function recordingTempoMap(song, take) {
  const tempoMap = take.arrangeTempoMap ?? song.tempoMap
  if (!tempoMap?.length) return
  const grid = gridFor({ tempoMap })
  const { start, sampleRate = take.asset?.sampleRate, frames = take.asset?.frames, offsetFrames = 0 } = take
  const points = [{ seconds: 0, cycle: 0, cps: grid.bpm(start) / 240 }]
  for (const point of tempoMap) {
    if (point.tick <= start) continue
    const seconds = grid.duration(start, point.tick) + offsetFrames / sampleRate
    if (seconds >= frames / sampleRate) break
    const prev = points.at(-1), cps = point.bpm / 240
    if (seconds <= 0) prev.cps = cps
    else if (prev.cps !== cps) points.push({ seconds, cycle: prev.cycle + (seconds - prev.seconds) * prev.cps, cps })
  }
  return points
}

// Ranges are absolute, end-exclusive song ticks. Slice from the original
// frame position each time, so successive cuts never accrue rounding error.
export function comp(takes, ranges, bpm, newId = uid) {
  const sources = new Map(takes.map(t => [t.id, t]))
  let previousEnd = 0
  return ranges.map(range => {
    checkRange(range)
    if (range.start < previousEnd) throw Error('Choose ordered, non-overlapping take ranges.')
    previousEnd = range.end
    const take = sources.get(range.takeId)
    const tempo = bpm ?? take?.tempoMap?.[0]?.cps * 240
    if (!take || !take.sampleRate || range.start < take.start || range.end > takeRange(take, tempo).end)
      throw Error('Choose a range inside the take.')
    const asset = { id: take.assetId, sampleRate: take.sampleRate, frames: take.offsetFrames + take.frames }
    const clip = newRegion(newId(), asset, take.trackId, take.start, tempo)
    clip.takeId = take.id
    clip.offset = clip.region.trimFrames.start = take.offsetFrames
    clip.length = range.end - take.start
    if (take.start === range.start) return clip
    return splitRegion(clip, range.start, clip.id, asset, tempo)[1]
  })
}

// Replace recorded material only. Ordinary sample placements, including
// other uses of the very same WAV, are independent of the take lane.
function place(song, clip, bpm, overdub) {
  const edits = []
  const end = clip.start + clip.length
  if (!overdub) {
    const assets = new Map(song.assets.map(asset => [asset.id, asset]))
    for (const old of song.clips) {
      if (!old.takeId || old.trackId !== clip.trackId || old.start >= end || old.start + old.length <= clip.start) continue
      const asset = assets.get(old.assetId)
      edits.push({ type: 'remove', targetId: old.id })
      if (old.start < clip.start) {
        // This clip might extend into silence after its last sample.
        const left = regionAt(old, asset, clip.start, bpm)
          ? splitRegion(old, clip.start, old.id, asset, bpm)[0]
          : { ...old, length: clip.start - old.start }
        edits.push(addClip(song, left))
      }
      if (regionAt(old, asset, end, bpm)) {
        const [, right] = splitRegion(old, end, uid(), asset, bpm)
        edits.push(addClip(song, right))
      }
    }
  }
  edits.push(addClip(song, clip))
  return { edits, clip }
}

export function compEdits(song, takeId, range, bpm = song.bpm) {
  const clock = song.tempoMap?.length && !bpm.advance ? gridFor(song, bpm) : bpm
  const [clip] = comp(song.takes, [{ ...range, takeId }], clock)
  return place(song, clip, clock, false)
}

// The caller batches these edits with any new track and WAV. Keep PCM,
// streams and transient capture fields outside the project document.
export function takeEdits(song, capture, { overdub = false } = {}) {
  const { id, asset, trackId, bpm = song.bpm, tempoMap, offsetFrames = 0 } = capture
  if (!Number.isSafeInteger(offsetFrames) || offsetFrames >= asset.frames)
    throw Error('The offset would trim the whole take. Choose a smaller recording offset.')
  const clock = song.tempoMap?.length ? gridFor(song, bpm) : bpm
  const delay = Math.round(regionTicks(capture.start, Math.max(0, -offsetFrames) / asset.sampleRate, clock))
  const crop = Math.max(0, offsetFrames)
  const take = {
    id, assetId: asset.id, trackId, start: capture.start + delay,
    offsetFrames: crop, frames: asset.frames - crop, sampleRate: asset.sampleRate,
    tempoMap: tempoMap ?? recordingTempoMap(song, capture) ?? [{ seconds: 0, cycle: 0, cps: bpm / 240 }],
  }
  const [clip] = comp([take], [{ takeId: id, ...takeRange(take, clock) }], clock)
  const result = place(song, clip, clock, overdub)
  result.edits.unshift({ type: 'add', targetId: song.id, payload: { take } })
  return result
}
