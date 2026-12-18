import { hooks } from './hooks.js'
import { ticksPerCycle } from '../studio/time.js'
import { resolveVoice, soundKey } from '../synthVoices.js'
import { sampleKey } from './sampleRegistry.js'

function checkpoint(points, key, at) {
  let low = 0,
    high = points.length
  while (low + 1 < high) {
    const mid = (low + high) >>> 1
    if (points[mid][key] > at) high = mid
    else low = mid
  }
  return points[low]
}

export function timeAt(cycle, tempoHistory) {
  const point = checkpoint(tempoHistory, 'cycle', cycle)
  return point.seconds + (cycle - point.cycle) / point.cps
}

export function cycleAt(seconds, tempoHistory) {
  const point = checkpoint(tempoHistory, 'seconds', seconds)
  return point.cycle + (seconds - point.seconds) * point.cps
}

export const cpsAt = (seconds, points) => checkpoint(points, 'seconds', seconds).cps
const span = (arc) => arc && [arc.begin.toFraction(), arc.end.toFraction()]
const round = (seconds) => Math.round(seconds * 1e10) / 1e10

function positive(cps) {
  if (!Number.isFinite(cps) || cps <= 0) throw Error('Tempo must be positive and finite.')
  return cps
}

// Query in the pinned Cyclist's 50 ms arcs. Project the end again on
// changes, including the extra partial query needed after a speedup.
// Only this generation can own the cursor or the retained hook closures.
export function createClock(language, song, host, generation) {
  const callbacks = hooks(language)
  const tracks = new Map(song.patterns.map((p) => [p.id, p.homeTrackId]))
  let cursor,
    point,
    serial = 0
  function read({ reset, seconds, end = Infinity, live, probe, inputs = {}, synced = false }) {
    if (!(seconds > 0 && seconds <= 4)) throw Error('Invalid clock query window.')
    const changes = [],
      events = []
    if (reset) {
      cursor = { ...reset }
      point = { ...reset, cps: positive(reset.cps) }
      changes.push(point)
    }
    const until = round(cursor.seconds + seconds)
    let simultaneous = 0,
      last = -Infinity,
      queries = 0
    while (cursor.seconds < until && cursor.cycle < end) {
      const to = Math.min(until, round(cursor.seconds + 0.05))
      const priorCount = events.length
      let begin = cursor.cycle
      while (true) {
        const stop = Math.min(end, point.cycle + (to - point.seconds) * point.cps)
        if (stop - begin < 1e-11) break
        if (++queries > 4096) throw Error('Tempo changes exceed 4,096 queries in a window.')
        const limit = Math.min(stop, begin + 8)
        const haps = language
          .raw(begin, limit, point.cps, inputs, timeAt(begin, [point]), synced)
          .filter((h) => h.hasOnset() || (!synced && h.context.processParts))
          .sort(
            (a, b) => a.part.begin.compare(b.part.begin) || Number(b.value?.cps != null) - Number(a.value?.cps != null),
          )
        for (const hap of haps) {
          const cycle = +hap.part.begin
          const target = point.seconds + (cycle - point.cycle) / point.cps
          if (target >= to - 1e-10 || cycle >= end - 1e-11) break
          if (cycle < begin - 1e-10) continue
          if (cycle !== last) simultaneous = 0
          last = cycle
          if (++simultaneous > 2048) throw Error('Too many simultaneous events. Reduce pattern density.')
          if (events.length >= 65536)
            throw Error('More than 65,536 events in one clock window. Reduce pattern density.')
          if (!synced && hap.value?.cps != null && Number(hap.value.cps) !== point.cps) {
            point = { cycle, seconds: target, cps: positive(Number(hap.value.cps)) }
            changes.push(point)
          }
          const { cps } = point
          const { onSchedule, dominantSchedule, layer, locations = [] } = hap.context
          const fileId = language.owner(hap)
          const part = span(hap.part)
          const id = JSON.stringify([generation, fileId, layer, part[0], serial++])
          if (live && onSchedule) callbacks.keep(id, hap, cps)
          if (!dominantSchedule && hap.whole) hap.ensureObjectValue()
          let value = hap.value && typeof hap.value === 'object' ? hap.value : { s: hap.value }
          const gate = hap.whole ? +hap.duration / cps : 0
          const silent =
            dominantSchedule ||
            !Number.isFinite(gate) ||
            gate <= 0 ||
            (value?.cps != null && !['note', 's', 'sound', 'freq', 'n'].some((key) => value[key] != null))
          if (!silent && language.extend) {
            try { value = language.extend(hap,value,gate,cps,target) }
            catch (error) { throw Object.assign(Error(error.message), {fileId}) }
          }
          events.push({
            id,
            generation,
            fileId,
            trackId: tracks.get(fileId),
            layer,
            locations,
            ...(hap.context.csound && {csound:hap.context.csound}),
            ...(language.hydraValues && live && {hydraValues:language.hydraValues(cycle,inputs)}),
            ...(hap.context.visuals && {visuals:hap.context.visuals}),
            ...(hap.context.external && live && {external:hap.context.external}),
            value,
            cps,
            whole: span(hap.whole),
            part,
            cycle,
            tick: cycle * ticksPerCycle,
            seconds: target,
            gate,
            durationTicks: gate * cps * ticksPerCycle,
            silent: !!silent,
            hook: !!onSchedule,
          })
        }
        begin = limit
      }
      const cycle = point.cycle + (to - point.seconds) * point.cps
      cursor = cycle >= end - 1e-11 ? { cycle: end, seconds: timeAt(end, [point]) } : { cycle, seconds: to }
      // Finish the pulse at a probe boundary. A partial query here would
      // create an extra processParts callback on the next refill.
      if (probe && (cursor.cycle >= probe.end ||
          events.slice(priorCount).some((e) => e.hook || (probe.firstOnset && !e.silent)))) break
    }
    return { events, changes, cursor }
  }

  // Reconstruct only still-active gates. A one-shot may outlast its gate.
  function held(event, at) {
    if (event.csound) return event.gate * event.cps > at - event.seconds
    if (event.silent) return false
    if (event.value._phaseExtension) return event.gate > at - event.seconds
    const key = soundKey(event.value.s ?? event.value.sound)
    const sample =
      host?.registry?.has(sampleKey(key, event.value.bank)) ||
      song.instruments?.some((p) => p.slug === key || p.zones?.some((z) => z.slug === key))
    if (sample) return true
    const voice = resolveVoice(event.value, key, song.patchSlugs?.includes(key))
    return voice && !voice.drum && event.gate > at - event.seconds
  }
  let prior = []
  function query(options) {
    const result = read(options)
    if (options.reconstruct) {
      prior = prior.concat(result.events).filter((event) => held(event, result.cursor.seconds))
      if (prior.length > 65536) throw Error('Too many held events to seek. Shorten the range.')
      result.events = []
    } else if (prior.length) {
      result.events = prior.concat(result.events)
      prior = []
    }
    return result
  }
  return { query, dispatch: callbacks.dispatch }
}
