import { modEnvelopes } from '../workshop/model.js'

// Schedule from the actual phase of the note. A seek may already be in
// decay or release, and a short gate can end before attack is complete.
export function modEnvelope(param, design, index, start, gate, elapsed = 0) {
  let shape = modEnvelopes(design)[index]
  function schedule(off, from) {
    const a = Math.max(.001, shape.attack)
    const d = Math.max(.001, shape.decay)
    const r = Math.max(.001, shape.release)
    const s = shape.sustain
    const level = t => t < a ? t / a : s + (1-s) * Math.max(0, 1 - (t-a)/d) ** 3
    const value = t => t < off ? level(t) : level(off) * Math.max(0,1 - (t-off)/r) ** 3
    const time = t => start + (t-elapsed)
    const point = t => {
      if (t > from) param.linearRampToValueAtTime(value(t), time(t))
    }
    param.cancelScheduledValues(time(from))
    param.setValueAtTime(value(from),time(from))
    if (a < off) point(a)
    for (const k of [.06,.16,.32,.56,.78,1]) {
      const t = a + k*d
      if (t >= off) break
      point(t)
    }
    if (Number.isFinite(off)) {
      point(off)
      for (const k of [.09,.24,.48,.72,1]) point(off + r*k)
    }
  }
  schedule(gate, elapsed)
  return {
    release(now, minimum) {
      const from = elapsed + Math.max(0, now-start)
      schedule(Math.max(minimum,from),from)
    },
    update(next, now) {
      const updated = modEnvelopes(next)[index]
      if (Object.keys(shape).every(key => shape[key] === updated[key])) return
      shape = updated
      schedule(gate,elapsed + Math.max(0,now-start))
    },
  }
}
