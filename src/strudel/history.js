import { rememberReplay } from './gestureTimeline.js'
import { cycleAt, cpsAt, timeAt } from './clock.js'
import { ticksPerCycle } from '../studio/time.js'
import { resolveVoice, soundKey } from '../synthVoices.js'

// Store resolved onsets, never worker callbacks, audio buffers or sample
// plans. Rewinding can visit a generation whose worker has already exited.
function heldLength(e) {
  if (e.csound) return e.gate * e.cps - (e.elapsed ?? 0)
  if (e.samplePlan) return e.samplePlan.remaining
  if (resolveVoice(e.value, soundKey(e.value.s ?? e.value.sound))?.drum) return 0
  return e.duration
}

export function commitHistory(session, events) {
  const { plan, until } = session
  const history = (session.history ??= { from: plan.offset, events: [], end: plan.offset })
  if (plan.offset + until <= history.end + 1e-9) return
  for (const e of events) {
    if (!e.played || e.replayed || e.carried) continue
    const {
      id,
      fileId,
      trackId,
      layer,
      locations,
      value,
      cps,
      whole,
      part,
      cycle,
      tick,
      seconds,
      gate,
      durationTicks,
    } = e
    const row = {
      id,
      fileId,
      trackId,
      layer,
      locations,
      value,
      cps,
      whole,
      part,
      cycle,
      tick,
      seconds,
      gate,
      durationTicks,
      ...(e.csound && { csound:e.csound, silent:true }),
      replayed: true,
      expires: plan.offset + e.start + heldLength(e),
    }
    history.events.push(row)
    // A later refill can cut this note. Point from the live plan to its
    // record, keeping the checkpoint free of plans, buffers and callbacks.
    if (e.samplePlan?.cutGroup != null) {
      e.samplePlan.history = { row, start: plan.offset + e.start }
    }
  }
  if (history.events.length > 65536) {
    const removed = history.events.splice(0, history.events.length - 65536)
    for (const row of removed) history.from = Math.max(history.from, row.expires, row.seconds)
  }
  history.end = plan.offset + until
}

export function checkpointAt(session, seconds, seekTick) {
  const { plan, inputs, history } = session
  if (!plan.dynamic || session.sync) return
  const tempo = plan.tempoHistory.filter((p) => p.seconds <= history.end)
  if (seekTick != null) seconds = timeAt(seekTick / ticksPerCycle, tempo)
  if (seconds < history.from - 1e-9) return
  return rememberReplay({
    seconds, bpm: cpsAt(seconds, tempo) * 240, inputs: { ...inputs }, committed: history.end, tempo, history,
  }, plan)
}

// A pause may end inside already committed lookahead. Reuse that prefix
// until the old frontier, then start the new worker at the exact boundary.
export function replayPrefix(checkpoint) {
  const { history, seconds, tempo, committed } = checkpoint
  const start = Math.min(seconds, committed)
  const reset = { cycle: cycleAt(committed, tempo), seconds: committed, cps: cpsAt(committed, tempo) }
  let index = 0
  return {
    start,
    reset,
    read(to, offset) {
      const events = []
      while (index < history.events.length && history.events[index].seconds < to - 1e-10) {
        const row = history.events[index++]
        if (row.seconds < offset && row.expires <= offset) continue
        events.push({ ...row })
      }
      return events
    },
  }
}

export function seedHeld(played, session, now) {
  for (const e of session.events) {
    const age = now - session.origin - e.start
    if (!e.played || age <= 0 || age >= heldLength(e)) continue
    const { fileId, whole, part, layer, cps, value } = e
    played.requiresCapture = true
    played.events.push({
      fileId,
      seconds: 0,
      whole,
      part,
      layer,
      cps,
      value,
      duration: Math.max(0, (e.samplePlan?.length ?? e.duration) - age),
      elapsed: (e.elapsed ?? 0) + age,
      sampleGate: e.samplePlan?.gate ?? e.sampleGate ?? e.gate,
      ...(e.csound && { csound:e.csound, gate:e.gate }),
      ...(e.sample && { sampleId: e.sample.assetId }),
    })
  }
}
