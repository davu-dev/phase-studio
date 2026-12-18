import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportProject, restoreLive, createStrudelSet, newFile } from '../src/project.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { maxBytes, parseMidi, writeMidi } from '../src/midi/file.js'
import { importMidi, defaultVoice, importWarnings } from '../src/midi/import.js'
import { exportMidi } from '../src/midi/export.js'

const song = {
  length: 6500,
  tempoMap: [{ tick: 0, bpm: 120 }, { tick: 3120, bpm: 90 }],
  meterMap: [{ tick: 0, numerator: 3, denominator: 4 }, { tick: 2880, numerator: 7, denominator: 8 }],
  markers: [{ tick: 2880, name: 'Chœur' }],
  parts: [
    { name: 'Bass', channel: 4, program: 33, notes: [
      { tick: 0, duration: 240, key: 36, velocity: 1 },
      { tick: 0, duration: 960, key: 43, velocity: 127 },
      { tick: 240, duration: 240, key: 36, velocity: 95 },
      { tick: 3120, duration: 2000, key: 48, velocity: 64 },
    ] },
    { name: 'Beat', channel: 10, program: 0, notes: [
      { tick: 0, duration: 180, key: 36, velocity: 83 },
      { tick: 127, duration: 32, key: 42, velocity: 12 },
      { tick: 2880, duration: 960, key: 38, velocity: 127 },
    ] },
  ],
}
const file = writeMidi(song)
function raw(bytes, division = 480) {
  return Uint8Array.of(77,84,104,100,0,0,0,6,0,0,0,1,division >> 8,division & 255,77,84,114,107,
    0,0,0,bytes.length,...bytes)
}

test('both MIDI file formats round-trip chords, velocity, channel 10, sustained gates, tempo and meter', () => {
  for (const format of [0, 1]) {
    const result = parseMidi(writeMidi(song, format))
    assert.equal(result.ppq, 960)
    assert.equal(result.format, format)
    assert.equal(result.count, 7)
    assert.equal(result.length, 6500)
    assert.deepEqual(result.warnings, [])
    for (const key of ['markers', 'tempoMap', 'meterMap']) assert.deepEqual(result[key], song[key])
    const strip = ({ channel, program, notes }) => ({ channel, program, notes })
    assert.deepEqual(result.parts.map(strip), song.parts.map(strip))
    assert.deepEqual(result.parts.map(defaultVoice), ['bass', 'drums'])
  }
})

test('external 480 PPQ format 0 handles running status, interleaved data, overlapping attacks and pedal', () => {
  const midi = parseMidi(raw([
    0,0xc0,4, 0,0x90,60,96, 40,60,50, 40,60,0, 0,0xb0,64,127, 20,0x80,60,0,
    0,0x99,36,72, 20,36,0, 0,0xe0,0,64, 0x81,0,0xb0,64,0, 0,255,47,0,
  ]))
  assert.equal(midi.parts[0].program, 4)
  assert.equal(midi.parts[1].channel, 10)
  assert.deepEqual(midi.parts[0].notes, [
    { key: 60, tick: 0, duration: 160, velocity: 96 },
    { key: 60, tick: 80, duration: 416, velocity: 50 },
  ])
  assert.match(midi.warnings.join(' '), /Sustain pedals/)
  assert.match(midi.warnings.join(' '), /pitch bends/)
})

test('malformed files and unsupported clocks fail within their own chunk', () => {
  assert.throws(() => parseMidi(raw([0,255,47,0], 0xe728)), /SMPTE/)
  assert.throws(() => parseMidi(raw([0,255,47,0])), /no playable/)
  assert.throws(() => parseMidi(raw([0,65,70])), /running status/)
  assert.throws(() => parseMidi(raw([0,0x90,128,127])), /data byte/)
  assert.throws(() => parseMidi(raw([255,255,255,255,0])), /variable-length/)
  assert.throws(() => parseMidi(raw([0,255,81,3,1])), /Truncated/)
  assert.throws(() => parseMidi(raw([0,255,81,3,0,0,0])), /zero/)
  assert.throws(() => parseMidi(new Uint8Array(maxBytes + 1)), /8 MB/)
  assert.throws(() => parseMidi(file.slice(0, -1)), /Truncated/)
  const sequential = file.slice()
  sequential[9] = 2
  assert.throws(() => parseMidi(sequential), /type 1/)
})

test('new Arrange song plays, survives a backup, and re-exports matching note and conductor events', async () => {
  const midi = parseMidi(file)
  const project = importMidi(midi, 'Demo?.mid', ['keys', 'drums'])
  assert.equal(project.mode, 'arrange')
  assert.equal(project.name, 'Demo')
  assert.deepEqual(project.patterns.map(p => p.kind), ['notes', 'drums'])
  assert.deepEqual(project.patterns[1].phrase.events.map(e => e.sound), ['bd', 'hh', 'sd'])
  assert.equal(project.patterns[0].phrase.events[0].sound, 'keys')
  assert.equal(project.clips.length, 2)
  const restored = restoreLive(exportProject(project))
  assert.notEqual(project.id, restored.id)
  assert.deepEqual(parseMidi(writeMidi(exportMidi(restored))), midi)
  const score = await compileScore(scoreInput(restored))
  const played = score.events({ start: 0, end: midi.length })
  assert.equal(played.length, 7)
  assert.equal(played[0].value.s, 'keys')
  assert.ok(Math.abs(played[0].value.gain - 1 / 127) < 1e-6)
  assert.equal(played[2].value.s, 'bd')
  assert.ok(Math.abs(played.at(-1).tick - 3120) < 1e-6)
})

test('dense parts split into linked visual clips and protect long note gates', () => {
  const notes = Array.from({ length: 1100 }, (_, i) => ({ tick: i * 60, duration: 60, key: 60, velocity: 100 }))
  const midi = { ...song, length: 70000, parts: [{ ...song.parts[0], notes }] }
  const project = importMidi(midi, 'dense.midi')
  assert.equal(project.patterns.length, 2)
  assert.equal(project.clips[1].start, 1024 * 60)
  assert.equal(exportMidi(project).count, 1100)
  notes[0].duration = 300000
  assert.throws(() => importMidi(midi, 'long.mid'), /64 cycles/)
})

test('Live repeats data-only literal code, skips dynamic JS, and offers trace notes for a played pass', () => {
  const project = createStrudelSet('Demo', [
    newFile('lead.strudel', 'setcpm(100/4)\nnote("c4 e4").s("piano")'),
    newFile('kick.strudel', 's("bd ~ hh sd")'),
    newFile('gen.strudel', 'globalThis.shouldNeverExecute = true\nnote("d4").sometimes(x => x.rev())'),
  ])
  const midi = exportMidi(project, { cycles: 2 })
  assert.equal(globalThis.shouldNeverExecute, undefined)
  assert.equal(midi.count, 10)
  assert.equal(midi.tempoMap[0].bpm, 100)
  assert.equal(midi.parts[1].channel, 10)
  assert.match(midi.warnings.join(' '), /gen.strudel skipped/)
  const trace = { mode: 'live', pass: 1, loop: { start: 3840, end: 7680 }, from: 0, end: 5000,
    bpm: 110, revision: 0, events: [0, 1].map(pass => ({ pass, trackId: project.tracks[2].id,
      tick: pass * 3840, durationTicks: 240, value: { note: 'd4', gain: .5, s: 'sine' } })) }
  const heard = exportMidi(project, { trace })
  assert.equal(heard.count, 1)
  assert.deepEqual(heard.parts[0].notes, [{ tick: 0, duration: 240, key: 62, velocity: 64 }])
  assert.equal(heard.length, 1160)
})

test('Arrange respects solo routing, source offset, clip boundaries and a meter change inside a selection', () => {
  const project = importMidi(parseMidi(file), 'loop.mid')
  project.tracks[0].solo = true
  project.clips[0].offset = 120
  const midi = exportMidi(project, { range: { start: 100, end: 3200 } })
  assert.equal(midi.parts.length, 1)
  assert.equal(midi.parts[0].notes[0].duration, 20)
  assert.equal(midi.parts[0].notes.at(-1).duration, 200)
  assert.equal(midi.tempoMap[1].tick, 3020)
  assert.equal(midi.meterMap[1].tick, 2780)
  assert.equal(midi.markers[0].tick, 2780)
  assert.match(midi.warnings.join(' '), /silent parts/)
})

test('drum rolls, chance, swing, and unmapped percussion have explicit conversion rules', () => {
  const midi = parseMidi(file)
  midi.parts[1].notes[0].key = 99
  assert.match(importWarnings(midi, ['bass', 'drums']).join(' '), /Unmapped drum/)
  const project = importMidi(midi, 'groove.mid')
  const phrase = project.patterns[1].phrase
  phrase.events = [{ tick: 240, duration: 240, rolls: 3, sound: 'hh', velocity: .8, chance: .5 },
    { tick: 960, duration: 120, sound: 'sd', velocity: .8, chance: 0 }]
  phrase.swing = .5
  const out = exportMidi(project)
  assert.deepEqual(out.parts[1].notes.map(n => n.tick), [360, 400, 440])
  assert.match(out.warnings.join(' '), /Chance/)
})

test('selected Sound Lab synth copies once with fresh identity and survives an independent backup', () => {
  const midi = parseMidi(file)
  const source = importMidi(midi, 'source.mid')
  const patch = source.patches[0]
  const voices = midi.parts.map(() => 'patch:' + patch.id)
  const song = importMidi(midi, 'revoiced.mid', voices, source.patches)
  assert.equal(song.patches.length, 1)
  assert.notEqual(song.patches[0].id, patch.id)
  assert.notEqual(song.patches[0].oscA, patch.oscA)
  const restored = restoreLive(exportProject(song))
  assert.deepEqual(restored.patterns.map(p => p.phrase.events[0].sound), [patch.slug, patch.slug])
  assert.equal(restored.patterns[1].kind, 'notes')
})

test('captured notes convert to ticks across a mapped tempo change', () => {
  const project = importMidi(parseMidi(file), 'mapped.mid')
  project.tempoMap = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }]
  project.clips[0].performance = {
    mix: [{ seconds: 0, volume: 1 }],
    events: [{ seconds: .25, duration: .75, value: { note: 60, s: 'piano', velocity: .5 } }],
  }
  const note = exportMidi(project).parts[0].notes[0]
  assert.deepEqual(note, { key: 60, velocity: 64, tick: 480, duration: 960 })
})
