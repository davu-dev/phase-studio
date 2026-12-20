import { chords, clamp, playDefaults } from './model.js'
import { quantize } from './vocals.js'
import { ticksPerBeat, ticksPerCycle } from '../studio/time.js'
import { maxPhraseEvents, maxPhraseTicks } from '../visual/code.js'

export function notesFor(p, midi) {
  const root = quantize(midi, p.key, p.scale)
  return [...new Set(chords[p.chord].map(n => quantize(root + n, p.key, p.scale)))]
}
export function velocityFor(p, v) {
  const x = clamp(v, 1 / 127, 1)
  return p.curve === 'Soft' ? Math.sqrt(x) : p.curve === 'Hard' ? x * x : p.curve === 'Fixed' ? p.velocity : x
}
export function arp(p, notes, index, random = Math.random) {
  const step = p.steps[index % p.steps.length]
  if (!notes.length || !step || step === '-' || step === '.') return null
  const pool = []
  for (let i = 0; i < p.octaves; i++) for (const note of notes) if (note + 12 * i <= 127) pool.push(note + 12 * i)
  if (p.order !== 'As played') pool.sort((a, b) => a - b)
  if (p.order === 'Down') pool.reverse()
  if (p.order === 'Bounce') pool.push(...pool.slice(1, -1).reverse())
  const position = p.order === 'Random' ? Math.floor(random() * pool.length) : index % pool.length
  return { midi: pool[position], accent: step === 'X' ? 1 : 0.76 }
}
export function asPhrase(events, sound, grid = 0) {
  if (!events.length) throw Error('Record at least one note first.')
  if (events.length > maxPhraseEvents) throw Error('Record a shorter phrase of up to 1,024 notes.')
  const notes = events.map(({ midi, tick, duration, velocity }) => {
    // Leave space for the final note when quantization rounds up to bar 65.
    const at = grid ? Math.min(maxPhraseTicks - grid, Math.round(tick / grid) * grid) : Math.round(tick)
    const gate = clamp(Math.round(duration), 1, maxPhraseTicks - at)
    return { midi, tick: at, duration: gate, velocity: clamp(velocity, 0.001, 1), sound }
  })
  const last = Math.max(...notes.map(n => n.tick + n.duration))
  if (last > maxPhraseTicks) throw Error('Record a shorter phrase of up to 64 bars.')
  return { length: Math.ceil(last / ticksPerCycle) * ticksPerCycle, events: notes }
}

// The same controller drives the main piano and the recording keyboard.
// active describes input keys, sounding describes the resulting pitches.
export function player(voice, onNote = () => {}, show = () => {}) {
  const active = new Map(),
    sounding = new Set()
  let timer,
    step = 0,
    last,
    mono,
    nextBeat
  function finish(row, at) {
    if (!sounding.delete(row)) return
    clearTimeout(row.off)
    row.stop()
    row.end(at)
    show([...sounding].map(v => v.midi))
  }
  function start(key, midi, level, seconds, accent = 1, at) {
    const { patch, p, bpm } = active.get(key),
      velocity = velocityFor(p, level) * accent
    let stop
    if (
      !patch.assetId &&
      p.legato &&
      p.order === 'Off' &&
      p.chord === 'Off' &&
      mono &&
      sounding.has(mono) &&
      mono.stop.retune
    ) {
      stop = mono.stop
      mono.end(at)
      sounding.delete(mono)
      stop.retune(midi, p.glide)
    } else {
      stop = voice(patch, midi, velocity)
      if (p.glide && last != null && p.chord === 'Off' && stop.retune) stop.retune(midi, p.glide, last)
    }
    last = midi
    const row = { key, midi, stop, end: onNote(midi, velocity, bpm, at) ?? (() => {}) }
    sounding.add(row)
    mono = row
    show([...sounding].map(v => v.midi))
    if (seconds) row.off = setTimeout(() => finish(row), seconds * 1000)
  }
  function tick() {
    const n = active.values().next().value
    if (!n) return
    const { p, bpm } = n
    const notes = [...new Set([...active.values()].flatMap(a => a.notes))]
    const hit = arp(p, notes, step++)
    const duration = 60 / bpm / p.division
    if (hit) {
      // Keep each key's intensity, including octave repeats of a chord.
      const [key, input] =
        [...active].find(([, a]) => a.notes.includes(hit.midi)) ??
        [...active].find(([, a]) => a.notes.some(note => hit.midi >= note && (hit.midi - note) % 12 === 0))
      start(key, hit.midi, input.velocity, duration * p.gate, hit.accent)
    }
    // Schedule against the beat clock so render time cannot accumulate as drift.
    const now = performance.now()
    nextBeat += duration * 1000
    if (nextBeat < now) nextBeat = now + duration * 1000
    timer = setTimeout(tick, nextBeat - now)
  }
  function down(key, patch, midi, velocity, bpm, at) {
    if (active.has(key)) return
    const p = patch.design?.play ?? playDefaults,
      notes = notesFor(p, midi)
    active.set(key, { patch, p, notes, velocity, bpm })
    if (p.order === 'Off') notes.forEach(note => start(key, note, velocity, undefined, 1, at))
    else if (!timer) {
      nextBeat = performance.now()
      tick()
    }
  }
  function up(key, at) {
    const n = active.get(key)
    if (!n) return
    active.delete(key)
    if (!active.size) {
      clearTimeout(timer)
      timer = null
      step = 0
    }
    if (n.p.order !== 'Off') {
      if (!active.size) for (const row of sounding) finish(row, at)
      return
    }
    if (n.p.legato && n.p.chord === 'Off' && !n.patch.assetId && active.size && mono?.key === key) {
      const [k, a] = [...active.entries()].at(-1)
      start(k, a.notes[0], a.velocity, undefined, 1, at)
    }
    for (const row of sounding) if (row.key === key) finish(row, at)
  }
  function stop() {
    active.clear()
    clearTimeout(timer)
    timer = null
    step = 0
    last = mono = null
    for (const row of sounding) finish(row)
  }
  return { down, up, stop }
}
export function noteRecorder(getTime = () => performance.now(), timeline) {
  let first, start, grid
  const notes = []
  return {
    notes,
    get start() { return start },
    reset() {
      notes.length = 0
      first = start = grid = undefined
    },
    add(midi, velocity, bpm, now = getTime()) {
      if (notes.length >= maxPhraseEvents) return
      if (first == null) {
        first = now
        // Anchor an Arrange clip at the first keypress. A queued MIDI event
        // can be older than the transport position we see in its handler.
        const cursor = timeline?.()
        if (cursor) {
          grid = cursor.grid
          const delay = cursor.playing ? Math.max(0, getTime() - now) : 0
          start = Math.max(0, Math.round(grid.advance(cursor.tick, -delay / 1000)))
        }
      }
      const tickAt = time => {
        const seconds = Math.max(0, time - first) / 1000
        return grid ? grid.advance(start, seconds) - start : seconds * ticksPerBeat * bpm / 60
      }
      const item = { midi, velocity, tick: tickAt(now), duration: 1 }
      if (Math.round(item.tick) >= maxPhraseTicks) return
      notes.push(item)
      return (end = getTime()) => (item.duration = Math.max(1, Math.min(maxPhraseTicks, tickAt(end)) - item.tick))
    },
  }
}
