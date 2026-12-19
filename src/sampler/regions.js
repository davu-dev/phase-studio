import { secondsAt, ticksAt, ticksPerBeat } from '../studio/time.js'

export function regionSettings(clip, asset) {
  return clip.region ?? {
    version: 1, trimFrames: { start: 0, end: asset.frames },
    loop: false, fadeInTicks: 0, fadeOutTicks: 0,
  }
}

// The source rate stays fixed through tempo changes. They affect how much of
// the ruler they occupy and where a seek falls in the recording.
export function regionTicks(start, seconds, clock) {
  return clock.advance ? clock.advance(start, seconds) - start : ticksAt(seconds, clock.bpm ?? clock)
}

export function newRegion(id, asset, trackId, start, clock) {
  return {
    id, assetId: asset.id, trackId, start, length: Math.ceil(regionTicks(start, asset.frames / asset.sampleRate, clock)),
    offset: 0, clock: 'local', muted: false, region: regionSettings({}, asset),
  }
}

const framesAt = (ticks, rate, bpm) => ticks * rate / (bpm * (ticksPerBeat / 60))

// Positions, fades and durations all use source frames. Only convert to
// wall-clock seconds at the scheduler, waveform and score boundaries.
export const sourceRate = (asset, region) => asset.sampleRate * (region?.playbackRate ?? 1)

export function regionMode(clip) {
  if (clip.region?.playbackRate != null) return 'repitch'
  return clip.region?.loop ? 'loop' : 'trim'
}

function checkRate(rate) {
  if (!Number.isFinite(rate) || rate < 1 / 8 || rate > 8)
    throw Error('Repitch supports 0.125× to 8× speed. Drag closer to the original length.')
}

// Repitch fits the currently audible part, never the entire backing file.
// A loop contributes just the remainder of its first traversal. Changing
// speed must not reinterpret a fractional origin from a previous split.
export function resizeRegion(clip, asset, clock, length, mode = regionMode(clip)) {
  if (!Number.isSafeInteger(length) || length < 1) throw Error('Choose a positive length in ticks.')
  if (mode !== 'repitch' && mode === regionMode(clip)) return { length }
  const current = regionAt(clip, asset, clip.start, clock)
  const first = current.sourceFrame + current.fraction
  const region = { ...regionSettings(clip, asset), loop: mode === 'loop' }
  const frames = Math.min(current.frames, region.trimFrames.end - first)
  if (region.origin) region.origin = { ...region.origin, frame: first, ticks: 0 }
  delete region.playbackRate
  if (mode === 'repitch') {
    const seconds = clock.duration ? clock.duration(clip.start, clip.start + length) :
      secondsAt(length, clock.bpm ?? clock)
    // Avoid rejecting exact ±3-octave bounds because of floating point noise.
    const rate = frames / (seconds * asset.sampleRate)
    region.playbackRate = Math.abs(rate - .125) < 1e-10 ? .125 : Math.abs(rate - 8) < 1e-10 ? 8 : rate
    checkRate(region.playbackRate)
    // A later tempo decrease can make the same number of beats longer.
    // Never reveal audio past the end of the passage that was stretched.
    region.trimFrames = { ...region.trimFrames, end: Math.min(region.trimFrames.end, Math.ceil(snapFrame(first + frames))) }
  } else if (mode === 'loop') {
    region.trimFrames = { start: current.sourceFrame, end: Math.min(region.trimFrames.end, Math.ceil(first + frames)) }
  } else if (mode !== 'trim') throw Error('Choose Trim, Loop or Repitch.')
  return { length, region }
}

// Integer offsets select a frame in the UI. Keep the original frame and
// elapsed ticks across cuts, including the sub-frame phase at a new tempo.
function basis(clip, asset, bpm) {
  const origin = clip.region?.origin
  if (!origin) return { frame: clip.offset, ticks: 0, bpm }
  if (origin.bpm === bpm) return origin
  const frame = position(clip.region, origin, sourceRate(asset, clip.region))
  return { frame, ticks: 0, bpm }
}

function position(region, { frame, ticks, bpm }, rate) {
  const x = frame + framesAt(ticks, rate, bpm)
  const { start, end } = region.trimFrames
  return region.loop && x >= end ? start + (x - start) % (end - start) : x
}

// Addition of fractional frame intervals can put an exact loop boundary
// a few ulps below the last frame. Keep fractional phase everywhere else.
function snapFrame(frame) {
  return Math.abs(frame - Math.round(frame)) < 1e-7 ? Math.round(frame) : frame
}

function originAt(clip, asset, tick, clock) {
  if (!clock.duration) {
    const origin = basis(clip, asset, clock.bpm ?? clock)
    return { ...origin, ticks: origin.ticks + tick - clip.start }
  }
  const region = regionSettings(clip, asset)
  const rate = sourceRate(asset, region)
  const first = region.origin ? position(region, region.origin, rate) : clip.offset
  const frame = snapFrame(first + clock.duration(clip.start, tick) * rate)
  // Store only the exact source position at a mapped cut. It survives
  // moving that clip or editing tempo points before it.
  const origin = { frame, ticks: 0, bpm: clock.bpm(tick) }
  origin.frame = position(region, origin, rate)
  return origin
}

export function checkRegion(clip, asset) {
  const { region, clock, muted, offset } = clip
  if (('clock' in clip && clock !== 'local') || ('muted' in clip && typeof muted !== 'boolean'))
    throw Error('Invalid audio clip clock or mute state.')
  if (!('region' in clip)) return // Original v2 recordings played once.
  const whole = n => Number.isSafeInteger(n) && n >= 0
  const keys = (row, names) => row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).every(key => names.includes(key))
  if (!keys(region, ['version', 'trimFrames', 'loop', 'fadeInTicks', 'fadeOutTicks', 'origin', 'headTicks', 'tailTicks', 'playbackRate']) ||
      region.version !== 1 || typeof region.loop !== 'boolean' ||
      !whole(region.fadeInTicks) || !whole(region.fadeOutTicks) ||
      ['headTicks', 'tailTicks'].some(k => k in region && !whole(region[k])) ||
      !keys(region.trimFrames, ['start', 'end'])) throw Error('Invalid audio region settings.')
  if ('playbackRate' in region) {
    checkRate(region.playbackRate)
    if (region.loop) throw Error('A repitched region plays once. Choose Loop to repeat it at its original speed.')
  }
  const { start, end } = region.trimFrames
  if (!whole(start) || !whole(end) || start > offset || offset >= end || end > asset.frames)
    throw Error('Choose an offset within the trimmed recording.')
  if ('origin' in region) {
    const o = region.origin
    if (!keys(o, ['frame', 'ticks', 'bpm']) || !Number.isFinite(o.frame) || o.frame < start || o.frame >= end ||
        !whole(o.ticks) || !Number.isFinite(o.bpm) || o.bpm <= 0 ||
        Math.floor(position(region, o, sourceRate(asset, region))) !== offset)
      throw Error('Invalid audio split origin.')
  }
}

export function splitRegion(clip, tick, id, asset, clock) {
  const region = regionSettings(clip, asset)
  const length = tick - clip.start
  const origin = originAt(clip, asset, tick, clock)
  const offset = Math.floor(position(region, origin, sourceRate(asset, region)))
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
  const rate = sourceRate(asset, clip.region)
  const framesFor = ticks => clock.duration ? snapFrame(clock.duration(tick, tick + ticks) * rate)
    : framesAt(ticks, rate, clock.bpm ?? clock)
  const region = regionSettings(clip, asset)
  const { trimFrames, loop, fadeInTicks, fadeOutTicks, headTicks = 0, tailTicks = 0 } = region
  const elapsed = tick - clip.start
  const x = position(region, originAt(clip, asset, tick, clock), rate)
  const available = loop ? Infinity : trimFrames.end - x
  const frames = Math.min(available, framesFor(clip.length - elapsed))
  if (!(frames > 0)) return null
  const head = headTicks + elapsed
  const tail = Math.min(loop ? Infinity : regionTicks(tick, available / rate, clock), clip.length - elapsed + tailTicks)
  const span = Math.min(tail, clip.length - elapsed)
  const attack = fadeInTicks, release = fadeOutTicks
  const points = [0, span]
  if (attack + release > head + tail) points.push((attack * tail - release * head) / (attack + release))
  else points.push(attack - head, tail - release)
  // Web Audio ramps in seconds. Split active fades at each tempo change
  // so opposing fades remain complementary in musical time.
  if (attack || release) for (const point of clock.tempoMap ?? []) {
    const dt = point.tick - tick
    if (dt >= span) break
    if (dt > 0 && (dt < attack - head || dt > tail - release)) points.push(dt)
  }
  const fades = [...new Set(points)].filter(dt => dt >= 0 && dt <= span).sort((a, b) => a - b)
    .map(dt => ({ frame: dt === span ? frames : framesFor(dt),
      gain: Math.min(1, attack ? (head + dt) / attack : 1, release ? (tail - dt) / release : 1) }))
  const sourceFrame = Math.floor(x)
  return { sourceFrame, fraction: x - sourceFrame, frames, fades, loopFrames: loop ? trimFrames : null,
    ...(region.playbackRate != null && { playbackRate: region.playbackRate }) }
}

// Chromium can stop a slowed, higher-rate AudioBuffer early (a 48 kHz
// recording at half speed loses its tail in a 44.1 kHz mix). Give the
// source the context clock and express the entire ratio in playbackRate.
// Reuse the exact sample frames across placements, seeks and split clips.
const clocked = new WeakMap()
export function regionBuffer(ctx, buffer, region, reserve) {
  if (!(region?.playbackRate < 1 && buffer.sampleRate > ctx.sampleRate)) return buffer
  const cached = clocked.get(buffer)
  if (cached?.sampleRate === ctx.sampleRate) return cached
  reserve?.(buffer.length, buffer.numberOfChannels)
  const copy = ctx.createBuffer(buffer.numberOfChannels, buffer.length, ctx.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) copy.copyToChannel(buffer.getChannelData(c), c)
  clocked.set(buffer, copy)
  return copy
}

export function scheduleRegion(ctx, buffer, region, when, output, reserve) {
  const { sourceFrame, fraction = 0, frames, fades, loopFrames } = region
  const rate = sourceRate(buffer, region)
  const source = ctx.createBufferSource()
  source.buffer = regionBuffer(ctx, buffer, region, reserve)
  if (region.playbackRate != null) source.playbackRate.value = rate / source.buffer.sampleRate
  if (loopFrames) {
    source.loop = true
    source.loopStart = loopFrames.start / buffer.sampleRate
    source.loopEnd = loopFrames.end / buffer.sampleRate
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
  source.start(when - lead, Math.max(0, (sourceFrame + fraction - lead * rate) / source.buffer.sampleRate))
  const end = when + frames / rate
  source.stop(end)
  return { source, stop: (at = ctx.currentTime) => source.stop(Math.min(at, end)) }
}

export function crossfade(a, first, b, second, clock) {
  const end = (clip, asset) => {
    const { frames } = regionAt(clip, asset, clip.start, clock)
    return clip.start + regionTicks(clip.start, frames / sourceRate(asset, clip.region), clock)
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
