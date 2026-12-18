import { secondsAt, ticksAt, ticksPerBeat, ticksPerCycle } from './time.js'

export const sampleRate = 44100
export const minimumLoopSeconds = 0.01

const validTick = tick => Number.isSafeInteger(tick) && tick >= 0

export function songEnd(song) {
  if (song.mode === 'live') return Infinity
  const end = song.clips.reduce((end, clip) => Math.max(end, clip.start + clip.length), 0)
  if (!validTick(end)) throw Error('Choose a valid clip length.')
  return end
}

export function checkRange(range) {
  if (!validTick(range.start) || !validTick(range.end) || range.end <= range.start)
    throw Error('Choose a positive range in whole ticks.')
}

function checkTempo(bpm) {
  if (!Number.isFinite(bpm) || bpm <= 0) throw Error('Tempo must be positive and finite.')
}

export function checkLoop(loop, bpm) {
  checkTempo(bpm)
  checkRange(loop)
  if (secondsAt(loop.end - loop.start, bpm) < minimumLoopSeconds)
    throw Error('Choose a loop at least 10 ms long.')
}

// Output ticks always advance. Only the source tick wraps. A scheduling
// chunk may include many wraps, but a score query never straddles one.
function clock(song, bpm, from, end, loop, resume) {
  checkTempo(bpm)
  if (from >= end) throw Error('Choose a position before the end of the song.')
  const clipEnds = new Map(song.clips?.map(c => [c.id, c.start + c.length]))
  const length = loop ? Infinity : end - from
  function tickAt(output) {
    if (!loop || output < end - from) return Math.min(end, from + output)
    return loop.start + (output - (end - from)) % (end - loop.start)
  }
  function passAt(output) {
    if (!loop || output < end - from) return 0
    return 1 + Math.floor((output - (end - from)) / (end - loop.start))
  }
  function* windows(output, until) {
    if (!validTick(output) || !validTick(until)) throw Error('Invalid scheduling window.')
    while (output < Math.min(until, length)) {
      const start = tickAt(output)
      const stop = Math.min(end, start + (until - output))
      yield {
        output, range: { start, end: stop },
        resume: output === 0 ? resume : output >= end - from && start === loop?.start,
      }
      output += stop - start
    }
  }
  return { bpm, end, length, tickAt, passAt, windows, clipEnds }
}

export function playback(song, bpm, { from = 0, loop = song.loop, resume = false, recording = false } = {}) {
  // A recording pass is linear and can continue beyond the last clip,
  // including when the first take is the only sound in the arrangement.
  const end = recording ? Infinity : songEnd(song)
  if (!end) throw Error('Add a clip to the arrangement first.')
  if (!validTick(from)) throw Error('Choose a position in whole ticks.')
  if (song.mode === 'live' || recording) loop = null
  if (loop) {
    checkLoop(loop, bpm)
    if (from >= loop.end || (from === 0 && !resume)) from = loop.start
  }
  return clock(song, bpm, from, loop?.end ?? end, loop, resume || from !== 0)
}

// Align replacements to a sixteenth on the old musical clock. A loop
// boundary can arrive first, in which case hand over at the wrap.
export function handoff({ plan, origin, until }, elapsed, lead) {
  const ahead = Math.ceil(ticksAt(elapsed + lead, plan.bpm))
  const tick = plan.tickAt(ahead)
  const grid = ticksPerBeat / 4
  const distance = Math.min(plan.end, Math.ceil(tick / grid) * grid) - tick
  const output = ahead + distance
  if (output >= plan.length) throw Error('Playback is ending. Press Play to start again.')
  // Retiring a graph cancels its next refill. It must already cover every
  // tick before the handoff, including any intervening loop wraps.
  if (output > until) throw Error('Update needs more lead time. The previous performance is still playing.')
  return { from: plan.tickAt(output), time: origin + secondsAt(output, plan.bpm) }
}

export function renderRange(song, cycles = song.loopCycles ?? 8) {
  return { start: 0, end: song.mode === 'live' ? cycles * ticksPerCycle : songEnd(song) }
}

export function renderPlan(song, bpm, range = renderRange(song)) {
  if (!songEnd(song)) throw Error('Add a clip to the arrangement first.')
  checkRange(range)
  const plan = clock(song, bpm, range.start, range.end, null, range.start !== 0)
  const seconds = secondsAt(plan.length, bpm)
  return { ...plan, ...renderLength(seconds) }
}

export function renderLength(seconds) {
  if (seconds > 600) throw Error('Reduce the range to render up to 10 minutes at a time.')
  const frames = Math.round(seconds * sampleRate)
  if (!frames) throw Error('Choose a longer range to render at least one sample.')
  return { frames, seconds }
}

export function scheduleWindow(plan, window, events) {
  return events.map(event => {
    const end = Math.min(plan.end, plan.clipEnds.get(event.clipId) ?? Infinity)
    const durationTicks = Math.min(event.durationTicks, end - event.tick)
    return {
      ...event, durationTicks,
      start: secondsAt(window.output + (event.tick - window.range.start), plan.bpm),
      duration: secondsAt(durationTicks, plan.bpm),
      gateLimit: secondsAt(end - event.tick, plan.bpm),
    }
  })
}
