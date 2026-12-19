import { cycleAt, timeAt } from '../strudel/clock.js'

// Return only beats in this half-open slice of the output clock. Loop wraps
// and conductor changes already have an authoritative mapping in the plan.
export function beatsIn(plan, start, end) {
  const result = []
  if (plan.dynamic) {
    const from = cycleAt(start + plan.offset, plan.tempoHistory)
    const to = cycleAt(end + plan.offset, plan.tempoHistory)
    // Four quarter notes per Live cycle. Bound pathological user code tempos.
    for (let beat=Math.ceil(from*4-1e-9); beat<to*4-1e-9 && result.length<16; beat++) {
      result.push({ at:timeAt(beat/4,plan.tempoHistory)-plan.offset, accent:beat%4===0 })
    }
  } else {
    const from = Math.ceil(plan.ticksAt(start)-1e-7)
    const to = Math.ceil(plan.ticksAt(end)-1e-7)
    for (const { output,range } of plan.windows(from,to)) {
      const { grid } = plan
      let tick = grid.position(range.start).subtick ? grid.nextBeat(range.start) : range.start
      while (tick < range.end) {
        result.push({ at:plan.secondsAt(output+tick-range.start), accent:grid.position(tick).beat===1 })
        tick = grid.nextBeat(tick)
      }
    }
  }
  return result
}

// The monitor is downstream of the recorder and never used by offline renders.
export function listenToBeats(read) {
  let owner, bus, through
  function schedule() {
    const {session,context,monitor} = read()
    if (owner!==session) {
      bus?.disconnect()
      owner=session
      through=0
      if (!session || session.options.recordPass) return
      bus=context.createGain()
      bus.connect(monitor)
    }
    if (!session || session.options.recordPass || context.state!=='running') return
    const now=context.currentTime
    const elapsed=now-session.origin
    const start=Math.max(through,elapsed-.008)
    const end=elapsed+.085
    if (start>=end) return
    for (const {at,accent} of beatsIn(session.plan,start,end)) {
      const when=Math.max(now,at+session.origin)
      const tone=context.createOscillator(), gain=context.createGain()
      tone.frequency.value=accent?1320:880
      gain.gain.setValueAtTime(.115,when)
      gain.gain.exponentialRampToValueAtTime(.0001,when+.045)
      tone.connect(gain).connect(bus)
      tone.start(when)
      tone.stop(when+.05)
    }
    through=end
  }
  schedule()
  const timer=setInterval(schedule,30)
  return ()=>{clearInterval(timer);bus?.disconnect()}
}
