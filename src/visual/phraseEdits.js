import { checkPhrase } from './code.js'
import { ticksPerCycle as bar } from '../studio/time.js'

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

// Event indexes belong to a single phrase revision. Constrain whole groups
// together so a chord at an edge never collapses to one note.
export function editNotes(phrase, selection, operation) {
  const { events, length } = phrase
  const selected = new Set(selection)
  const group = events.filter((_, i) => selected.has(i))
  const { type, ticks = 0, semitones = 0, grid, strength } = operation
  const finish = events => checkPhrase({ ...phrase, events }, 'notes')
  if (type === 'draw') {
    const { note, intervals = [0] } = operation
    return finish(events.concat(intervals.map(n => ({ ...note, midi: note.midi + n }))))
  }
  if (type === 'erase') return finish(events.filter((_, i) => !selected.has(i)))
  if (!group.length) return phrase
  if (type === 'quantize') {
    const longest = new Map()
    for (const { tick, duration } of group)
      longest.set(tick, Math.max(longest.get(tick) ?? 0, duration))
    const starts = new Map()
    for (const [tick, duration] of longest) {
      const target = Math.round(tick / grid) * grid
      starts.set(tick, clamp(Math.round(tick + (target - tick) * strength), 0, length - duration))
    }
    return finish(events.map((e, i) => selected.has(i) ? { ...e, tick: starts.get(e.tick) } : e))
  }
  const shift = clamp(ticks, Math.max(...group.map(e => type === 'resize' ? 1 - e.duration : -e.tick)),
    Math.min(...group.map(e => length - e.tick - e.duration)))
  const transpose = clamp(semitones, Math.max(...group.map(e => -e.midi)), Math.min(...group.map(e => 127 - e.midi)))
  return finish(events.map((e, i) => {
    if (!selected.has(i)) return e
    switch (type) {
      case 'move': return { ...e, tick: e.tick + shift, midi: e.midi + transpose }
      case 'resize': return { ...e, duration: e.duration + shift }
      case 'voice': {
        const {sample,...rest} = e
        return {...rest,...operation.values}
      }
      case 'set': return { ...e, ...operation.values }
      default: throw Error('Unknown note operation.')
    }
  }))
}

export const defaultKit = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'shaker']

export function drumLanes(phrase) {
  return [...new Set([...(phrase.kit ?? defaultKit), ...phrase.events.map(e => e.sound)])]
}

export function stepsToPhrase(kit, rows, steps = 16, swing = 0) {
  const duration = bar / steps
  const events = []
  rows.forEach((row, lane) => row.forEach((hit, step) => {
    if (hit == null || hit === false) return
    const values = typeof hit === 'number' ? { velocity: hit } : hit
    events.push({ velocity: 0.8, ...values, sound: kit[lane], tick: duration * step, duration })
  }))
  return checkPhrase({ length: bar, events, kit: [...kit], steps, swing }, 'drums')
}

// Delete onsets in the cut and close the gap. A held note that started
// earlier keeps the portions on either side as a single, shorter note.
export function removeBar(phrase, index) {
  if (phrase.length <= bar || !Number.isInteger(index) || index < 0 || index >= Math.ceil(phrase.length / bar))
    return phrase
  const start = index * bar
  const end = Math.min(start + bar, phrase.length)
  const removed = end - start
  const events = []
  for (const event of phrase.events) {
    if (event.tick >= end) events.push({ ...event, tick: event.tick - removed })
    else if (event.tick < start) {
      const overlap = clamp(event.tick + event.duration - start, 0, removed)
      events.push(overlap ? { ...event, duration: event.duration - overlap } : event)
    }
  }
  return checkPhrase({ ...phrase, length: phrase.length - removed, events })
}

// Append after the last complete or partial bar. Copy onsets only, clipping
// gates crossing the boundary on the new bar, leaving the original intact.
export function appendBar(phrase, page, vary = false) {
  const start = page * bar
  const next = Math.ceil(phrase.length / bar) * bar
  const events = phrase.events.filter(e => e.tick >= start && e.tick < start + bar)
    .map(e => ({ ...e, tick: next + e.tick - start, duration: Math.min(e.duration, start + bar - e.tick) }))
  if (vary && events.length) {
    // Alternate accents, then add a quiet pickup on the last free step.
    events.forEach((e, i) => {
      e.velocity = i % 2 ? e.velocity * 0.7 : e.velocity > 0.9 ? 0.8 : 1
    })
    const duration = bar / (phrase.steps ?? 16)
    const {sound,sample} = events.at(-1)
    for (let tick = next + bar - duration; tick >= next; tick -= duration) {
      if (!events.some(e => e.sound === sound && e.tick === tick)) {
        events.push({ tick, sound, duration, velocity: 0.45, ...(sample && {sample}) })
        break
      }
    }
  }
  return checkPhrase({ ...phrase, length: next + bar, events: phrase.events.concat(events) })
}
