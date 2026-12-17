export const ticksPerBeat = 960
export const ticksPerCycle = ticksPerBeat * 4

export function secondsAt(tick, bpm) {
  return tick * 60 / (ticksPerBeat * bpm)
}

export function ticksAt(seconds, bpm) {
  return seconds * bpm * ticksPerBeat / 60
}
