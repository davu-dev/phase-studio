// Strudel reads control values at note onsets. Use the musical tick from the
// same event window in Live, Arrange, captured clips and the offline render.
export const mixParameters = Object.freeze({
  mixVolume: ['Channel volume ×', 0, 2, 1],
  mixPan: ['Channel pan', -1, 1, 0],
  mixFilter: ['Channel low-pass (Hz)', 20, 20000, 20000],
  mixDelay: ['Delay send', 0, 1, 0],
  mixReverb: ['Reverb send', 0, 1, 0],
})
export const fxParameters = Object.freeze({
  ...mixParameters,
  cutoff: ['Low-pass (Hz)', 20, 20000, 1200],
  hcutoff: ['High-pass (Hz)', 20, 20000, 200],
  room: ['Reverb', 0, 1, .35],
  delay: ['Delay', 0, 1, .35],
  delayfeedback: ['Delay feedback', 0, .98, .5],
  delaytime: ['Delay time (s)', 0, 1, .25],
  djf: ['DJ filter', 0, 1, .5],
  pan: ['Pan', 0, 1, .5],
  duckdepth: ['Duck depth', 0, 1, .8],
  postgain: ['Post gain', 0, 1, 1],
})

export function validateFx(parameter, points) {
  if (!Object.hasOwn(fxParameters, parameter)) throw Error('Unknown Strudel FX parameter.')
  const [,min,max] = fxParameters[parameter]
  if (!Array.isArray(points) || !points.length || points.length > 4096 || points[0]?.tick !== 0)
    throw Error('Start at beat 0 and use up to 4,096 automation points.')
  let last = -1
  for (const point of points) {
    if (!Number.isSafeInteger(point?.tick) || point.tick <= last || Object.keys(point).length !== 3 ||
        !['linear','hold'].includes(point.curve) || !Number.isFinite(point.value) || point.value < min || point.value > max)
      throw Error('Use increasing beats and values from ' + min + ' to ' + max + '.')
    last = point.tick
  }
}

// A point's curve describes how to arrive at that point. Binary search keeps
// a random seek and a backwards loop identical to forward evaluation.
export function valueAt(points, tick) {
  let lo = 0, hi = points.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].tick <= tick + 1e-8) lo = mid
    else hi = mid
  }
  const a = points[lo], b = points[hi]
  if (b?.curve !== 'linear' || tick <= a.tick) return a.value
  return a.value + (b.value - a.value) * ((tick - a.tick) / (b.tick - a.tick))
}

export function fxReader(lanes = []) {
  const tracks = new Map()
  for (const lane of lanes) {
    if (!Object.hasOwn(fxParameters, lane.parameter) || Object.hasOwn(mixParameters, lane.parameter)) continue
    if (!tracks.has(lane.targetId)) tracks.set(lane.targetId, [])
    tracks.get(lane.targetId).push(lane)
  }
  return (id, tick, value) => {
    if (!tracks.has(id)) return value
    const next = { ...value }
    for (const lane of tracks.get(id)) next[lane.parameter] = valueAt(lane.points, tick)
    return next
  }
}
