import { instrumentField, scoreLine, builtInInstruments } from '../strudel/csound.js'

export function checkOrchestra(text) {
  if (typeof text !== 'string' || !text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(text)
      || new TextEncoder().encode(text).length > 65536)
    throw Error('Use a plain text Csound orchestra up to 64 KiB.')
}

export function checkCsoundNote(row, record) {
  const { csound, gate, cps, elapsed = 0, duration, seconds } = row
  if (!csound || !Number.isFinite(csound.frequency) || csound.frequency <= 0 || typeof csound.midi !== 'boolean' ||
      !Number.isFinite(gate) || gate <= 0 || !Number.isFinite(duration) || duration <= 0 ||
      !Number.isFinite(seconds) || seconds < 0 || seconds >= record.seconds ||
      Math.abs(duration - (gate * cps - elapsed)) > 1e-7)
    throw Error('Check the Csound pitch, start and duration.')
  instrumentField(csound.instrument)
  if (!record.orchestra && typeof csound.instrument === 'string' && !builtInInstruments.includes(csound.instrument))
    throw Error('Choose a built-in Csound instrument or record its orchestra.')
  scoreLine(row, 0)
}

export function editCsoundNote(record, { index, seconds, duration, frequency, instrument, gain, midi }) {
  const original = record?.events[index]
  if (!Number.isSafeInteger(index) || !original?.csound) throw Error('Choose a captured Csound note.')
  const value = { ...original.value }
  const csound = { ...original.csound }
  const row = { ...original, csound, value }
  if (frequency !== undefined && frequency !== csound.frequency) {
    csound.frequency = frequency
    if ('note' in value) value.note = 69 + 12 * Math.log2(frequency / 440)
    for (const field of ['freq','frequency']) if (field in value) value[field] = frequency
  }
  if (gain !== undefined) {
    if (!Number.isFinite(gain) || gain < 0) throw Error('Use a non-negative Csound gain.')
    value.gain = gain
  }
  if (instrument !== undefined) csound.instrument = instrument
  if (midi !== undefined) csound.midi = midi
  if (seconds !== undefined) row.seconds = seconds
  if (duration !== undefined && duration !== row.duration) {
    row.duration = duration
    row.gate = duration / row.cps
    delete row.elapsed
    delete row.sampleGate
  }
  checkCsoundNote(row, record)
  const events = record.events.slice()
  events[index] = row
  events.sort((a, b) => a.seconds - b.seconds)
  return { ...record, events }
}

// Captured clips never execute their original pattern scope. Request a fresh
// review of each distinct embedded orchestra before opening any audio return.
export async function configureCaptures(metadata, clips, review) {
  const captures = new Map()
  const approved = new Set()
  for (const { id, trackId, performance, start, length } of clips) {
    if (!performance.events.some(e => e.csound)) continue
    const orchestra = performance.orchestra ?? ''
    if (orchestra && !approved.has(orchestra)) {
      checkOrchestra(orchestra)
      if (await review?.(orchestra) !== true) throw Error('Csound orchestra permission denied.')
      approved.add(orchestra)
    }
    const volume = performance.mix[0].volume
    const fixedVolume = performance.mix.every(p => p.volume === volume) ? volume : null
    captures.set(id, { trackId, orchestra, start, length, fixedVolume })
  }
  if (captures.size) {
    metadata.csound ??= { fileIds: [], orchestra: '' }
    metadata.csound.captures = captures
  }
}

// A custom instrument can keep sounding after its placement ends. Share
// only a constant gain, so later automation cannot change an earlier tail.
export function returnSlots(captures = new Map()) {
  const slots = new Map()
  const active = []
  for (const [id, { trackId, orchestra, start, length, fixedVolume }] of [...captures].sort((a,b) => a[1].start - b[1].start)) {
    let slot = fixedVolume == null ? undefined : active.find(s => s.trackId === trackId &&
      s.orchestra === orchestra && s.fixedVolume === fixedVolume && s.end <= start)
    if (!slot) {
      if (active.length === 8) throw Error('Use up to eight simultaneous Csound track returns.')
      slot = { id, trackId, orchestra, fixedVolume }
      active.push(slot)
    }
    slot.end = start + length
    slots.set(id, slot.id)
  }
  return slots
}
