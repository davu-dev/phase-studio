import { replayPrefix, seedHeld } from './history.js'
import { cycleAt, timeAt, cpsAt } from './clock.js'
import { ticksPerCycle, displayTick } from '../studio/time.js'
import { checkRange, renderRange, renderLength } from '../studio/transport.js'

// Output is in seconds throughout a live Strudel set, including a bounce.
// Only the editor and the fixed Arrange timeline need tick coordinates.
export async function performancePlan(program, bpm, { from = 0, replacement, end, synced, inputs, checkpoint } = {}) {
  const prefix = checkpoint?.history && replayPrefix(checkpoint)
  const tempoHistory = checkpoint?.tempo?.slice() ?? replacement?.history.slice() ?? []
  let reset = { cycle: 0, seconds: 0, cps: bpm / 240 }
  if (replacement) reset = { ...reset, cycle: replacement.cycle, seconds: replacement.seconds }
  if (prefix) reset = prefix.reset
  let cursor = prefix ? { seconds: prefix.start, cycle: cycleAt(prefix.start, tempoHistory) } : reset
  async function query(options) {
    const result = await program.timing({ reset, ...options, synced, inputs })
    reset = undefined
    cursor = result.cursor
    for (const point of result.changes) {
      if (point.cycle === tempoHistory.at(-1)?.cycle) tempoHistory.pop()
      tempoHistory.push(point)
    }
    if (tempoHistory.length > 65536) throw Error('More than 65,536 tempo changes. Shorten this performance.')
    return result.events
  }
  if (!Number.isFinite(from) || from < 0) throw Error('Invalid playback position.')
  const reconstruct = !prefix || checkpoint.seconds > checkpoint.committed
  for (let i = 0; reconstruct && cursor.cycle < from / ticksPerCycle; i++) {
    if (i >= 4096) throw Error('Seek exceeds 4,096 timing windows. Choose an earlier position.')
    await query({ end: from / ticksPerCycle, seconds: 4, reconstruct: true })
  }
  const offset = cursor.seconds
  let anchor, correction
  async function sharedWindow(seconds, point) {
    // Split at the sender's effective phase. When a pulse arrives after
    // that boundary, converge monotonically over the next window instead
    // of duplicating an onset or moving an already scheduled voice.
    const events = []
    const until = cursor.seconds + seconds
    if (point && point !== anchor && point.seconds < until) {
      anchor = point
      if (point.seconds > cursor.seconds + 1e-9)
        events.push(...(await query({ seconds: point.seconds - cursor.seconds, live: true })))
      const delta = point.cycle + (cursor.seconds - point.seconds) * point.cps - cursor.cycle
      const span = Math.max(0.1, (-2 * delta) / point.cps)
      correction = Math.abs(delta) > 1e-9 ? { until: cursor.seconds + span, cps: point.cps } : undefined
      reset = { ...cursor, cps: point.cps + delta / span }
    }
    if (correction && correction.until <= until + 1e-9) {
      if (correction.until > cursor.seconds + 1e-9)
        events.push(...(await query({ seconds: correction.until - cursor.seconds, live: true })))
      reset = { ...cursor, cps: correction.cps }
      correction = undefined
    }
    if (until > cursor.seconds + 1e-9) events.push(...(await query({ seconds: until - cursor.seconds, live: true })))
    return events
  }
  const plan = {
    dynamic: true,
    bpm,
    tempoHistory,
    offset,
    length: Infinity,
    passAt: () => 0,
    tickAt: (output) => displayTick(cycleAt(output + offset, tempoHistory)),
    rateAt: (output) => cpsAt(output + offset, tempoHistory),
    get until() {
      return cursor.seconds - offset
    },
    get cycle() {
      return cursor.cycle
    },
    async next(seconds, point) {
      const events = []
      if (prefix) {
        const to = Math.min(checkpoint.committed, cursor.seconds + seconds)
        events.push(...prefix.read(to, offset))
        if (to > cursor.seconds) {
          seconds -= to - cursor.seconds
          cursor = { seconds: to, cycle: cycleAt(to, tempoHistory) }
        }
      }
      if (seconds > 1e-9) {
        const batch = synced ? await sharedWindow(seconds, point) : await query({ seconds, end, live: end == null })
        for (const event of batch) events.push(event)
      }
      for (const event of events) {
        const age = Math.max(0, offset - event.seconds)
        event.start = Math.max(0, event.seconds - offset)
        event.duration = Math.max(0, event.gate - age)
        event.gateLimit = Infinity
        event.pass = 0
        if (age) {
          event.hook = false
          event.elapsed = age
          event.tick = from
          event.sampleGate = event.gate
          event.durationTicks = event.duration * event.cps * ticksPerCycle
        }
      }
      return events
    },
  }
  return plan
}

// Query once before allocating the offline buffer. Re-querying would draw
// different random values, and could even produce a different tempo map.
export async function planRange(program, song, bpm, range = renderRange(song)) {
  checkRange(range)
  const end = range.end / ticksPerCycle
  const plan = await performancePlan(program, bpm, { from: range.start, end })
  const batches = []
  let bytes = 0
  while (plan.cycle < end) {
    const events = await plan.next(3)
    bytes += JSON.stringify(events).length * 2
    if (bytes > 64 * 1024 * 1024) throw Error('Strudel event trace exceeds 64 MiB. Shorten the render range.')
    batches.push(events)
    if (plan.until > 600 + 1e-8) throw Error('Reduce the range to render up to 10 minutes at a time.')
  }
  const seconds = Math.round((timeAt(end, plan.tempoHistory) - plan.offset) * 1e10) / 1e10
  for (const events of batches)
    for (const e of events) {
      e.gateLimit = seconds - e.start
      e.duration = Math.min(e.gateLimit, e.duration)
    }
  return { ...plan, ...renderLength(seconds), length: seconds, batches }
}

// Capture the projected audio events independently of the smaller visual
// note trace. Only read the audible session up to the audio clock frontier.
export function enterPerformance(take, session, now) {
  const { plan, origin, inputs } = session
  const entering = !take.played
  take.origin ??= now
  take.played ??= { version: 1, tempoHistory: [], inputs: [], events: [] }
  if (entering) seedHeld(take.played, session, now)
  const { tempoHistory } = take.played
  const seconds = now - take.origin
  const offset = now - origin + plan.offset
  tempoHistory.push({ seconds, cycle: cycleAt(offset, plan.tempoHistory), cps: plan.rateAt(now - origin) })
  session.firstInput = session.inputHistory.length
  take.played.inputs.push({ seconds, values: { ...inputs } })
  session.nextPoint = plan.tempoHistory.findIndex((p) => p.seconds > offset)
  if (session.nextPoint < 0) session.nextPoint = plan.tempoHistory.length
  session.captured = now
}

export function collectPerformance(take, session, until) {
  const { played, origin } = take
  if (!played || session.captured == null || until <= session.captured) return
  const { plan, inputHistory } = session
  for (; session.nextPoint < plan.tempoHistory.length; session.nextPoint++) {
    const point = plan.tempoHistory[session.nextPoint]
    const when = session.origin + point.seconds - plan.offset
    if (when >= until) break
    played.tempoHistory.push({ ...point, seconds: when - origin })
  }
  for (; session.firstInput < inputHistory.length; session.firstInput++) {
    const input = inputHistory[session.firstInput]
    const when = session.origin + input.start
    if (when >= until) break
    played.inputs.push({ seconds: when - origin, values: input.values })
  }
  for (const e of session.events) {
    const when = session.origin + e.start
    if (e.carried || when < session.captured || when >= until) continue
    if (e.hook || e.value?.cps != null || session.sync) played.requiresCapture = true
    if (!e.played) continue
    if (played.events.length >= 65536) {
      played.overflow = true
      break
    }
    const { fileId, whole, part, layer, cps, value, duration, elapsed, sampleGate } = e
    played.events.push({
      fileId,
      seconds: when - origin,
      duration,
      cps,
      value,
      whole,
      part,
      layer,
      ...(elapsed && { elapsed, sampleGate }),
      ...(e.sample && { sampleId: e.sample.assetId }),
    })
  }
  session.captured = until
  played.seconds = until - origin
}
