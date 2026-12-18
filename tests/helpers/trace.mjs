import { compileScore } from '../../src/studio/score.js'
import { ticksPerCycle, secondsAt } from '../../src/studio/time.js'

// Check the score produced from editor files at musical cycle boundaries.
export async function liveTrace(files, bpm, logs) {
  const patterns = files.map(({ id, name, code }) => ({ id, name, homeTrackId: id, kind: 'code', source: code }))
  const score = await compileScore({ mode: 'live', bpm, patterns }, logs)
  return {
    bpm: score.bpm,
    query(from, to, resume = false) {
      const range = { start: from * ticksPerCycle, end: to * ticksPerCycle }
      return score.events(range, resume).map(({ tick, durationTicks, ...event }) => ({
        ...event,
        start: secondsAt(tick, score.bpm),
        duration: secondsAt(durationTicks, score.bpm),
      }))
    },
  }
}
