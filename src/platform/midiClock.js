// MIDI real-time messages carry ticks, not BPM. A 12-interval moving
// estimate smooths USB bursts. Publish exact pulse positions to Phase's
// existing shared-clock planner, which owns all scheduling and phase repair.
const pulsesPerCycle = 96
const timeoutMs = 1000
const lost = 'MIDI clock lost. Check the source, then send Start or Continue.'

export function incomingClock({ command, changed, notice }) {
  let pulse = 0, times = [], timer, pending, source, point, started, lastUpdate = -Infinity
  function stop() {
    clearTimeout(timer)
    const wasRunning = !!source
    pending = source = point = started = undefined
    times = []
    if (wasRunning) changed()
    return wasRunning
  }
  function halt() {
    if (stop()) command('stop')
  }
  function watch() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      halt()
      notice(lost)
    }, timeoutMs)
  }
  function receive(data, timestamp = performance.now()) {
    const [status, low, high] = data
    if (status === 0xfc) return halt()
    if (status === 0xf2) {
      // Song Position Pointer counts sixteenth notes, least-significant byte first.
      if (!source && !pending && low >= 0 && low < 128 && high >= 0 && high < 128)
        pulse = ((high << 7) | low) * 6
      return
    }
    if (status === 0xfa || status === 0xfb) {
      if (source || pending) halt()
      if (status === 0xfa) pulse = 0
      pending = status === 0xfa ? 'start' : 'continue'
      watch()
      return
    }
    if (status !== 0xf8 || !Number.isFinite(timestamp)) return
    if (times.length && (timestamp < times.at(-1) || timestamp - times.at(-1) > 500)) times = []
    times.push(timestamp)
    if (times.length > 13) times.shift()
    if (!pending && !source) return
    started ??= { timestamp, cycle: pulse / pulsesPerCycle }
    const cycle = pulse++ / pulsesPerCycle
    if (times.length < 4) return
    const interval = (timestamp - times[0]) / (times.length - 1)
    if (interval < 4 || interval > 500) return
    const cps = 1000 / (interval * pulsesPerCycle)
    const wall = Date.now() + timestamp - performance.now()
    started.seconds ??= started.cycle / cps
    point = { cycle, cps, wall, seconds: started.seconds + (timestamp - started.timestamp) / 1000 }
    watch()
    if (pending) {
      const action = pending
      pending = undefined
      source = {
        get state() { return source === this ? point : undefined },
        check() {
          if (source !== this) throw Error('MIDI clock stopped.')
          if (Date.now() - point.wall > timeoutMs) {
            notice(lost)
            throw Error(lost)
          }
        },
      }
      changed()
      command(action)
    } else if (timestamp - lastUpdate >= 250) {
      changed()
      lastUpdate = timestamp
    }
  }
  return {
    receive,
    stop,
    halt,
    clock() {
      if (!source) throw Error('Waiting for MIDI Start or Continue and clock pulses.')
      source.check()
      return source
    },
    bpm: () => point && Math.round(point.cps * 2400) / 10,
  }
}
