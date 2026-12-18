import { ticksPerBeat } from '../studio/time.js'

// Standard MIDI files, formats 0 and 1. Internal ticks always use Phase's PPQ.
export const maxBytes = 8 * 1024 * 1024
export const maxNotes = 32768
export const maxTick = 4096 * 4 * ticksPerBeat
const decoder = new TextDecoder()
const encoder = new TextEncoder()

export function midiName(text, fallback) {
  const name = text.replace(/[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').slice(0, 48).trim()
  return name && !/^\.+$/.test(name) ? name : fallback
}

function checkTick(tick) {
  if (!Number.isSafeInteger(tick) || tick < 0 || tick > maxTick)
    throw Error('MIDI files can span up to 4,096 four-beat cycles.')
  return tick
}

function noteLimit(count) {
  if (count > maxNotes) throw Error('Use up to 32,768 MIDI notes.')
}

function within(n, min, max) {
  return Number.isInteger(n) && n >= min && n <= max
}

export function parseMidi(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (data.byteLength > maxBytes) throw Error('Choose a MIDI file up to 8 MB.')
  let at = 0, limit = data.length
  function byte() {
    if (at >= limit) throw Error('Truncated MIDI event or chunk.')
    return data[at++]
  }
  function number(size) {
    let n = 0
    while (size--) n = n * 256 + byte()
    return n
  }
  function vlq() {
    let n = 0
    for (let i = 0; i < 4; i++) {
      const b = byte()
      n = n * 128 + (b & 127)
      if (b < 128) return n
    }
    throw Error('Invalid MIDI variable-length number.')
  }
  function chunk(tag) {
    limit = data.length
    if (String.fromCharCode(byte(), byte(), byte(), byte()) !== tag) throw Error('Expected a MIDI ' + tag + ' chunk.')
    const size = number(4)
    if (at + size > limit) throw Error('Truncated MIDI ' + tag + ' chunk.')
    limit = at + size
  }
  chunk('MThd')
  const format = number(2), tracks = number(2), ppq = number(2)
  if (format > 1 || (format === 0 && tracks !== 1)) throw Error('Choose a standard type 0 or type 1 MIDI file.')
  if (!ppq || ppq & 0x8000) throw Error('Choose beat-based MIDI timing (PPQ). SMPTE timecode is unsupported.')
  if (!tracks || tracks > 512) throw Error('Use 1–512 MIDI tracks.')
  at = limit

  const warnings = new Set(), parts = [], markers = []
  const tempo = new Map([[0, { tick: 0, bpm: 120 }]])
  const meter = new Map([[0, { tick: 0, numerator: 4, denominator: 4 }]])
  let length = 0, count = 0, events = 0
  for (let track = 0; track < tracks; track++) {
    chunk('MTrk')
    let clock = 0, tick = 0, name = '', running = 0, ended = false
    const channels = new Map()
    function finish(note) {
      note.duration = Math.max(1, tick - note.tick)
      length = Math.max(length, checkTick(note.tick + note.duration))
    }
    while (at < limit) {
      if (++events > 500000) throw Error('Use up to 500,000 MIDI messages.')
      clock += vlq()
      tick = checkTick(Math.round(clock * ticksPerBeat / ppq))
      length = Math.max(length, tick)
      let status = byte()
      if (status < 128) {
        if (!running) throw Error('Missing MIDI running status.')
        at--
        status = running
      }
      running = status < 240 ? status : 0
      if (status >= 240) {
        if (![240, 247, 255].includes(status)) throw Error('Invalid MIDI system event.')
        const type = status === 255 ? byte() : -1
        const size = vlq(), end = at + size
        if (end > limit) throw Error('Truncated MIDI metadata.')
        if (type === 47) {
          if (size || end !== limit) throw Error('Invalid MIDI track ending.')
          ended = true
          break
        } else if (type === 3 || type === 6) {
          const text = midiName(decoder.decode(data.subarray(at, Math.min(at + 192, end))), '')
          if (type === 3) name ||= text
          else if (text) {
            if (markers.length >= 4096) throw Error('Use up to 4,096 MIDI markers.')
            markers.push({ tick, name: text })
          }
        } else if (type === 81) {
          if (size !== 3) throw Error('Invalid MIDI tempo message.')
          const micros = number(3)
          if (!micros) throw Error('MIDI tempo cannot be zero.')
          const bpm = Math.round(60000000000 / micros) / 1000
          if (bpm < 30 || bpm > 320) warnings.add('Tempos were limited to 30–320 BPM.')
          tempo.set(tick, { tick, bpm: Math.max(30, Math.min(320, bpm)) })
        } else if (type === 88) {
          if (size !== 4) throw Error('Invalid MIDI meter message.')
          const numerator = byte(), denominator = 2 ** byte()
          if (!numerator || numerator > 32 || denominator > 32) warnings.add('Unsupported time signatures were skipped.')
          else meter.set(tick, { tick, numerator, denominator })
        } else if (type === -1) warnings.add('System exclusive messages were skipped.')
        if (tempo.size > 4096 || meter.size > 4096) throw Error('Use up to 4,096 tempo or meter changes.')
        at = end
        continue
      }
      const type = status >> 4, channel = (status & 15) + 1
      const a = byte(), b = type === 12 || type === 13 ? 0 : byte()
      if (a > 127 || b > 127) throw Error('Invalid MIDI data byte.')
      if (!channels.has(channel)) channels.set(channel, {
        part: { channel, program: 0, notes: [] }, held: new Map(), pedal: false, sustained: [],
      })
      const state = channels.get(channel)
      const { part, held, sustained } = state
      if (type === 9 && b) {
        noteLimit(++count)
        const note = { tick, key: a, velocity: b }
        part.notes.push(note)
        if (!held.has(a)) held.set(a, { queue: [], first: 0 })
        held.get(a).queue.push(note)
      } else if (type === 8 || type === 9) {
        const pending = held.get(a)
        if (!pending) warnings.add('Unmatched note-offs were skipped.')
        else {
          const note = pending.queue[pending.first++]
          if (pending.first === pending.queue.length) held.delete(a)
          if (state.pedal) sustained.push(note)
          else finish(note)
        }
      } else if (type === 12) {
        if (!part.notes.length) part.program = a
        else if (part.program !== a) warnings.add('Only the first instrument on each channel was used.')
      } else if (type === 11 && a === 64) {
        state.pedal = b >= 64
        if (!state.pedal) while (sustained.length) finish(sustained.pop())
        warnings.add('Sustain pedals were converted to longer notes.')
      } else warnings.add('Other controllers, pressure and pitch bends were skipped.')
    }
    if (!ended) warnings.add('A missing end marker was inferred from the last event.')
    for (const { part, held, sustained } of channels.values()) {
      if (!part.notes.length) continue
      if (held.size) warnings.add('Unreleased notes were closed at the track end.')
      for (const { first, queue } of held.values()) queue.slice(first).forEach(finish)
      sustained.forEach(finish)
      const suffix = channels.size > 1 ? ' ch ' + part.channel : ''
      part.name = (name || (part.channel === 10 ? 'Drums' : 'Track ' + (track + 1))) + suffix
      parts.push(part)
    }
    if (parts.length > 256) throw Error('Use up to 256 MIDI parts.')
  }
  if (!count) throw Error('This MIDI file contains no playable notes.')
  const byTick = (a, b) => a.tick - b.tick
  return { format, ppq, length, count, parts, markers: markers.sort(byTick), warnings: [...warnings],
    tempoMap: [...tempo.values()].sort(byTick), meterMap: [...meter.values()].sort(byTick) }
}

function variable(n) {
  const result = [n & 127]
  while ((n >>>= 7)) result.unshift(128 | (n & 127))
  return result
}

function label(type, name) {
  const bytes = encoder.encode(name)
  return [255, type, ...variable(bytes.length), ...bytes]
}

// SMF 1 has a dedicated conductor track. SMF 0 folds all events into
// that track. At a repeated note boundary release before attacking.
export function writeMidi({ length, parts, tempoMap, meterMap, markers = [] }, format = 1) {
  checkTick(length)
  noteLimit(parts.reduce((n, part) => n + part.notes.length, 0))
  if (!parts.length || parts.length > 256) throw Error('Use 1–256 MIDI parts.')
  if (tempoMap.length > 4096 || meterMap.length > 4096 || markers.length > 4096)
    throw Error('Use up to 4,096 points per MIDI map.')
  if (![0, 1].includes(format)) throw Error('Use MIDI type 0 or 1.')
  const tracks = format ? parts.length + 1 : 1
  const data = [77,84,104,100, 0,0,0,6, 0,format, tracks >> 8, tracks & 255, ticksPerBeat >> 8, ticksPerBeat & 255]
  function track(name, events) {
    data.push(77,84,114,107, 0,0,0,0)
    const start = data.length
    data.push(0, ...label(3, name))
    let time = 0
    for (const { tick, message } of events.sort((a, b) => a.tick - b.tick || a.order - b.order)) {
      if (checkTick(tick) > length) throw Error('MIDI event exceeds the export range.')
      data.push(...variable(tick - time), ...message)
      time = tick
    }
    data.push(...variable(length - time), 255, 47, 0)
    const size = data.length - start
    for (let i = 1; i <= 4; i++) data[start - i] = (size >>> (8 * (i - 1))) & 255
  }
  const conductor = []
  for (const { tick, bpm } of tempoMap) {
    const us = Math.round(60000000 / bpm)
    if (!Number.isFinite(us) || us < 1 || us > 0xffffff) throw Error('Invalid MIDI tempo.')
    conductor.push({ tick, order: 0, message: [255,81,3, us >> 16, (us >> 8) & 255, us & 255] })
  }
  for (const { tick, numerator, denominator } of meterMap) {
    if (!within(numerator, 1, 32) || !within(Math.log2(denominator), 0, 5)) throw Error('Invalid MIDI meter.')
    conductor.push({ tick, order: 1, message: [255,88,4,numerator,Math.log2(denominator),24,8] })
  }
  for (const { tick, name } of markers) conductor.push({ tick, order: 2, message: label(6, name) })
  if (format) track('Conductor', conductor)
  for (const { name, channel, program, notes } of parts) {
    if (!within(channel, 1, 16) || !within(program ?? 0, 0, 127)) throw Error('Invalid MIDI channel or program.')
    const ch = channel - 1
    const events = ch === 9 ? [] : [{ tick: 0, order: 0, message: [192 + ch, program ?? 0] }]
    for (const { tick, key, duration, velocity } of notes) {
      if (!within(key, 0, 127) || !within(velocity, 1, 127) || !within(duration, 1, length))
        throw Error('Invalid MIDI pitch, velocity or gate.')
      events.push({ tick, order: 2, message: [144 + ch, key, velocity] })
      events.push({ tick: tick + duration, order: 1, message: [128 + ch, key, 0] })
    }
    if (format) track(name, events)
    else for (const event of events) conductor.push(event)
  }
  if (!format) track(parts.length === 1 ? parts[0].name : 'MIDI', conductor)
  return new Uint8Array(data)
}
