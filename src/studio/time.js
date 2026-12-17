export const ticksPerBeat = 960
export const ticksPerCycle = ticksPerBeat * 4

export function secondsAt(tick, bpm) {
  return tick * 60 / (ticksPerBeat * bpm)
}

export function ticksAt(seconds, bpm) {
  return seconds * bpm * ticksPerBeat / 60
}

// Project a continuous position only at the editor boundary. Rational
// onsets and gates stay on the source clock while scheduling.
export function displayTick(cycle) {
  return Math.floor(cycle * ticksPerCycle + 1e-8)
}
