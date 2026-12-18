import { checkLive, colors, createAudioProject, uid, unique } from '../project.js'
import { validateSong } from '../studio/references.js'
import { checkBackupLimits, maxCodeFiles } from '../studio/song.js'
import { instruments } from '../synthVoices.js'
import { maxPhraseEvents, maxPhraseTicks } from '../visual/code.js'
import { midiName } from './file.js'

// Use built-in voices so a new project plays without external sound banks.
// Distinct percussion aliases retain the common GM keys through an edit.
export const drumKeys = {
  kick:35, bd:36, rim:37, sd:38, cp:39, sn:40, lt:41, hh:42, mt:43, ch:44,
  tom:45, oh:46, ht:48, cr:49, rd:51, cymbal:52, ride:53, cb:56, crash:57,
  perc:60, maracas:70, click:75, shaker:82,
}
const hits = new Map(Object.entries(drumKeys).map(([sound, key]) => [key, sound]))
const families = ['piano','bell','organ','pluck','bass','strings','strings','saw',
  'flute','flute','square','pad','pad','pluck','bell','sine']

export function defaultVoice({ channel, program }) {
  if (channel === 10) return 'drums'
  if (program === 4 || program === 5) return 'electricpiano'
  return families[program >> 3]
}

export function importWarnings(midi, voices) {
  const warnings = [...midi.warnings]
  if (midi.parts.some((part, i) => voices[i] === 'drums' && part.notes.some(n => !hits.has(n.key))))
    warnings.push('Unmapped drum keys use a generic percussion hit. Use a melodic voice to keep every pitch.')
  if (midi.length > maxPhraseTicks || midi.parts.some(part => part.notes.length > maxPhraseEvents))
    warnings.push('Long or dense parts may be divided into several editable patterns.')
  return warnings
}

function chunks(notes, end) {
  const groups = []
  for (const note of notes) {
    if (note.duration > maxPhraseTicks) throw Error('A note spans more than 64 cycles. Split the note before importing.')
    const off = note.tick + note.duration
    let group = groups.at(-1)
    if (!group || group.notes.length === maxPhraseEvents || off - group.start > maxPhraseTicks) {
      const start = !group && off <= maxPhraseTicks ? 0 : note.tick
      group = { start, end: off, notes: [] }
      groups.push(group)
    }
    group.notes.push(note)
    group.end = Math.max(group.end, off)
  }
  const last = groups.at(-1)
  if (end - last.start <= maxPhraseTicks) last.end = end
  return groups
}

export function importMidi(midi, filename, voices = midi.parts.map(defaultVoice), patches = []) {
  const song = createAudioProject(midiName(filename.replace(/\.midi?$/i, ''), 'MIDI import'))
  // Synth patches are self-contained. Copy the chosen ones once, assigning
  // fresh IDs so neither project refers to the other after an edit.
  const chosen = patches.filter(p => voices.includes('patch:' + p.id))
  if (chosen.length) {
    song.patches = chosen.map(p => ({ ...structuredClone(p), id: uid() }))
    song.sound = song.patches[0].id
  }
  song.tempoMap = midi.tempoMap
  song.meterMap = midi.meterMap
  song.bpm = midi.tempoMap[0].bpm
  song.markers = midi.markers.map(m => ({ ...m, id: uid() }))
  midi.parts.forEach((part, i) => {
    const patch = chosen.find(p => voices[i] === 'patch:' + p.id)
    const voice = patch?.slug ?? voices[i], drums = voices[i] === 'drums'
    if (!drums && !patch && !instruments.includes(voice)) throw Error('Choose a sound for each MIDI part.')
    for (const { start, end, notes } of chunks(part.notes, midi.length)) {
      if (song.patterns.length >= maxCodeFiles) throw Error('Split this file into fewer than 257 patterns before importing.')
      const name = unique(part.name + '.strudel', song.patterns, true)
      const track = { id: uid(), name, volume: .85, muted: false, solo: false, pan: 0,
        color: colors[i % colors.length], outputId: 'master',
        midiChannel: part.channel, midiProgram: part.program }
      const events = notes.map(({ tick, key, velocity, duration }) => ({
        tick: tick - start, duration, velocity: velocity / 127,
        ...(drums ? { sound: hits.get(key) ?? 'perc' } : { sound: voice, midi: key }),
      }))
      const phrase = { length: end - start, events }
      const pattern = { id: uid(), name, kind: drums ? 'drums' : 'notes', phrase, homeTrackId: track.id }
      song.tracks.push(track)
      song.patterns.push(pattern)
      song.clips.push({ id: uid(), patternId: pattern.id, trackId: track.id, start, length: phrase.length,
        offset: 0, clock: 'local', muted: false })
    }
  })
  song.open = song.patterns.slice(0, 3).map(p => p.id)
  song.active = song.open[0]
  validateSong(song)
  checkBackupLimits(song)
  return checkLive(song)
}
