// Compare both legacy and tick-based events in seconds. Ignore only the
// floating-point noise of converting one timebase to another.
export function trace(events, bpm) {
  const seconds = (raw, ticks) => Number((raw ?? ticks * 60 / (960 * bpm)).toFixed(10))
  return events.map(({ fileId, value, locations, tick, durationTicks, start, duration }) => ({
    fileId, value, locations, start: seconds(start, tick), duration: seconds(duration, durationTicks),
  }))
}
