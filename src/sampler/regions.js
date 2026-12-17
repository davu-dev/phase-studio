import { ticksAt, ticksPerBeat } from '../studio/time.js'

export function regionSettings(clip, asset) {
  return clip.region ?? {
    version: 1, trimFrames: { start: 0, end: asset.frames },
    loop: false, fadeInTicks: 0, fadeOutTicks: 0,
  }
}

export function newRegion(id, asset, trackId, start, bpm) {
  return {
    id, assetId: asset.id, trackId, start, length: Math.ceil(ticksAt(asset.frames / asset.sampleRate, bpm)),
    offset: 0, clock: 'local', muted: false, region: regionSettings({}, asset),
  }
}

const framesAt = (ticks, rate, bpm) => ticks * rate / (bpm * (ticksPerBeat / 60))

// Integer offsets select a frame in the UI. Keep the original frame and
// elapsed ticks across cuts, including the sub-frame phase at a new tempo.
function basis(clip, asset, bpm) {
  const origin = clip.region?.origin
  if (!origin) return { frame: clip.offset, ticks: 0, bpm }
  if (origin.bpm === bpm) return origin
  const frame = position(clip.region, origin, asset.sampleRate)
  return { frame, ticks: 0, bpm }
}

function position(region, { frame, ticks, bpm }, rate) {
  const x = frame + framesAt(ticks, rate, bpm)
  const { start, end } = region.trimFrames
  return region.loop && x >= end ? start + (x - start) % (end - start) : x
}

export function checkRegion(clip, asset) {
  const { region, clock, muted, offset } = clip
  if (('clock' in clip && clock !== 'local') || ('muted' in clip && typeof muted !== 'boolean'))
    throw Error('Invalid audio clip clock or mute state.')
  if (!('region' in clip)) return // Original v2 recordings played once.
  const whole = n => Number.isSafeInteger(n) && n >= 0
  const keys = (row, names) => row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).every(key => names.includes(key))
  if (!keys(region, ['version', 'trimFrames', 'loop', 'fadeInTicks', 'fadeOutTicks', 'origin', 'headTicks', 'tailTicks']) ||
      region.version !== 1 || typeof region.loop !== 'boolean' ||
      !whole(region.fadeInTicks) || !whole(region.fadeOutTicks) ||
      ['headTicks', 'tailTicks'].some(k => k in region && !whole(region[k])) ||
      !keys(region.trimFrames, ['start', 'end'])) throw Error('Invalid audio region settings.')
  const { start, end } = region.trimFrames
  if (!whole(start) || !whole(end) || start > offset || offset >= end || end > asset.frames)
    throw Error('Choose an offset within the trimmed recording.')
  if ('origin' in region) {
    const o = region.origin
    if (!keys(o, ['frame', 'ticks', 'bpm']) || !Number.isFinite(o.frame) || o.frame < start || o.frame >= end ||
        !whole(o.ticks) || !Number.isFinite(o.bpm) || o.bpm <= 0 ||
        Math.floor(position(region, o, asset.sampleRate)) !== offset)
      throw Error('Invalid audio split origin.')
  }
}

export function splitRegion(clip, tick, id, asset, bpm) {
  const region = regionSettings(clip, asset)
  const length = tick - clip.start
  const origin = { ...basis(clip, asset, bpm) }
  origin.ticks += length
  const offset = Math.floor(position(region, origin, asset.sampleRate))
  if (offset >= region.trimFrames.end) throw Error('Split inside the trimmed recording.')
  return [
    { ...clip, length, region: { ...region, tailTicks: (region.tailTicks ?? 0) + clip.length - length } },
    { ...clip, id, start: tick, length: clip.length - length, offset,
      region: { ...region, origin, headTicks: (region.headTicks ?? 0) + length } },
  ]
}

// Express the gain envelope as a few breakpoints relative to the seek. Cuts
// retain the two original edges. A one-shot's fade ends at its last sample
// even if the placement extends farther into silence.
export function regionAt(clip, asset, tick, clock) {
  if (tick < clip.start || tick >= clip.start + clip.length) return null
  const bpm = clock.bpm ?? clock
  const rate = asset.sampleRate
  const framesFor = ticks => framesAt(ticks, rate, bpm)
  const region = regionSettings(clip, asset)
  const { trimFrames, loop, fadeInTicks, fadeOutTicks, headTicks = 0, tailTicks = 0 } = region
  const origin = basis(clip, asset, bpm)
  const elapsed = tick - clip.start
  const x = position(region, { ...origin, ticks: origin.ticks + elapsed }, rate)
  const available = loop ? Infinity : trimFrames.end - x
  const frames = Math.min(available, framesFor(clip.length - elapsed))
  if (!(frames > 0)) return null
  const head = framesFor(headTicks + elapsed)
  const tail = Math.min(available, framesFor(clip.length - elapsed + tailTicks))
  const attack = framesFor(fadeInTicks), release = framesFor(fadeOutTicks)
  const points = [0, frames]
  if (attack + release > head + tail) points.push((attack * tail - release * head) / (attack + release))
  else points.push(attack - head, tail - release)
  const fades = [...new Set(points)].filter(f => f >= 0 && f <= frames).sort((a, b) => a - b)
    .map(frame => ({ frame, gain: Math.min(1, attack ? (head + frame) / attack : 1,
      release ? (tail - frame) / release : 1) }))
  const sourceFrame = Math.floor(x)
  return { sourceFrame, fraction: x - sourceFrame, frames, fades, loopFrames: loop ? trimFrames : null }
}

export function scheduleRegion(ctx, buffer, region, when, output) {
  const { sourceFrame, fraction = 0, frames, fades, loopFrames } = region
  const rate = buffer.sampleRate
  const source = ctx.createBufferSource()
  source.buffer = buffer
  if (loopFrames) {
    source.loop = true
    source.loopStart = loopFrames.start / rate
    source.loopEnd = loopFrames.end / rate
  }
  const gain = ctx.createGain()
  source.connect(gain).connect(output)
  gain.gain.value = 0
  for (const { frame, gain: level } of fades) {
    if (frame === 0) gain.gain.setValueAtTime(level, when)
    else gain.gain.linearRampToValueAtTime(level, when + frame / rate)
  }
  // Web Audio may quantize buffer offsets. Carry fractional phase into
  // audio time while the gain is still gated, where preroll is available.
  const lead = Math.min(fraction / rate, Math.max(0, when - ctx.currentTime))
  source.start(when - lead, (sourceFrame + fraction) / rate - lead)
  const end = when + frames / rate
  source.stop(end)
  return { source, stop: (at = ctx.currentTime) => source.stop(Math.min(at, end)) }
}

export function crossfade(a, first, b, second, bpm) {
  const end = (clip, asset) => {
    const { frames } = regionAt(clip, asset, clip.start, bpm)
    return clip.start + ticksAt(frames / asset.sampleRate, bpm)
  }
  const firstEnd = end(a, first)
  const overlap = Math.round(firstEnd - b.start)
  if (a.start >= b.start || overlap <= 0 || firstEnd > end(b, second))
    throw Error('Overlap the end of one recording with the start of another.')
  return [
    { ...regionSettings(a, first), fadeOutTicks: overlap, tailTicks: 0 },
    { ...regionSettings(b, second), fadeInTicks: overlap, headTicks: 0 },
  ]
}
