import { secondsAt, ticksAt, ticksPerBeat } from './time.js'

// The Arrange ruler describes bars, while Strudel keeps its four-quarter
// cycle. A signature change starts a fresh bar, even after a short pickup.
export function checkConductor(song) {
  for (const key of ['tempoMap', 'meterMap']) {
    if (!(key in song)) continue
    const rows = song[key]
    if (!Array.isArray(rows) || rows.length > 4096 || (rows.length && rows[0]?.tick !== 0))
      throw Error('Start each map at tick 0 and use up to 4,096 points.')
    let last = -1
    for (const point of rows) {
      if (!Number.isSafeInteger(point?.tick) || point.tick <= last || Object.getPrototypeOf(point) !== Object.prototype)
        throw Error('Use increasing whole ticks in the tempo and meter maps.')
      last = point.tick
      if (key === 'tempoMap') {
        if (Object.keys(point).length !== 2 || !Number.isFinite(point.bpm) || point.bpm < 30 || point.bpm > 320)
          throw Error('Choose a tempo from 30 to 320 BPM.')
      } else if (Object.keys(point).length !== 3 || !Number.isInteger(point.numerator) ||
        point.numerator < 1 || point.numerator > 32 || ![1,2,4,8,16,32].includes(point.denominator)) {
        throw Error('Choose 1–32 beats and a beat unit of 1, 2, 4, 8, 16 or 32.')
      }
    }
  }
}

function indexAt(points, key, n) {
  let lo = 0, hi = points.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid][key] <= n) lo = mid
    else hi = mid
  }
  return lo
}

export function gridFor(song, fallbackBpm = song.bpm) {
  const tempoMap = song.tempoMap?.length ? song.tempoMap : [{tick:0,bpm:fallbackBpm}]
  const meterMap = song.meterMap?.length ? song.meterMap : [{tick:0,numerator:4,denominator:4}]
  const tempos = [], meters = []
  for (const point of tempoMap) {
    const prev = tempos.at(-1)
    const time = prev ? prev.time + secondsAt(point.tick - prev.tick,prev.bpm) : 0
    tempos.push({...point,time})
  }
  for (const point of meterMap) {
    const prev = meters.at(-1)
    const first = prev ? prev.first + Math.ceil((point.tick - prev.tick) / prev.width) : 1
    const unit = ticksPerBeat * 4 / point.denominator
    meters.push({...point,first,unit,width:unit * point.numerator})
  }
  function seconds(tick) {
    const p = tempos[indexAt(tempos,'tick',tick)]
    return p.time + secondsAt(tick-p.tick,p.bpm)
  }
  function ticks(time) {
    const p = tempos[indexAt(tempos,'time',time)]
    const value = p.tick + ticksAt(time-p.time,p.bpm)
    return Math.abs(value-Math.round(value))<1e-8 ? Math.round(value) : value
  }
  function position(tick) {
    const m = meters[indexAt(meters,'tick',tick)]
    const offset = tick - m.tick
    return {
      bar: m.first + Math.floor(offset / m.width),
      beat: 1 + Math.floor(offset % m.width / m.unit),
      subtick: offset % m.unit,
    }
  }
  function tick(bar,beat=1,subtick=0) {
    const m = meters[indexAt(meters,'first',bar)]
    return m.tick + (bar-m.first)*m.width + (beat-1)*m.unit + subtick
  }
  function next(n,field) {
    const i = indexAt(meters,'tick',n)
    const m = meters[i], unit = m[field]
    return Math.min(meters[i+1]?.tick ?? Infinity,m.tick+(Math.floor((n-m.tick)/unit)+1)*unit)
  }
  return {
    tempoMap, meterMap, seconds, ticks, position, tick,
    duration:(a,b) => seconds(b)-seconds(a),
    advance:(n,s) => ticks(seconds(n)+s),
    bpm:n => tempos[indexAt(tempos,'tick',n)].bpm,
    meter:n => meterMap[indexAt(meters,'tick',n)],
    beatTicks:n => meters[indexAt(meters,'tick',n)].unit,
    nextBar:n => next(n,'width'),
    nextBeat:n => next(n,'unit'),
  }
}
