import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editNotes, stepsToPhrase, appendBar, removeBar, drumLanes } from '../src/visual/phraseEdits.js'
import { checkPhrase, printPhrase, readPhrase } from '../src/visual/code.js'
import { compileScore } from '../src/studio/score.js'
import { createProject, exportProjectV2, restoreLive, uid, upgradeStudio } from '../src/project.js'

const base = { length: 3840, events: [] }
const note = { tick: 0, midi: 60, duration: 240, sound: 'keys', velocity: 0.85 }
const triad = () => editNotes(base, [], { type: 'draw', note, intervals: [0, 4, 7] })
function reload(phrase) {
  const p = createProject('Beat')
  const song = upgradeStudio({ current: p.id, projects: [p] }, uid).projects[0]
  delete song.patterns[0].source
  Object.assign(song.patterns[0], { kind: 'drums', phrase })
  return restoreLive(exportProjectV2(song)).patterns[0].phrase
}
async function heard(phrase, bars = 1) {
  const score = await compileScore({ mode: 'live', bpm: 120, patterns: [
    { id: 'p', name: 'Beat', kind: 'drums', phrase, homeTrackId: 't' },
  ] })
  return score.events({ start: 0, end: bars * 3840 })
}

test('chords stay together and drum accents survive reload', async () => {
  const chord = triad()
  const phrase = stepsToPhrase(['bd', 'hh', 'rim'], [
    Array.from({ length: 16 }, (_, i) => i % 4 === 0), [null, { velocity: 0.4, chance: 0, rolls: 3 }],
  ], 16, 0)
  const kicks = phrase.events.filter(e => e.sound === 'bd')
  const restoredHit = reload(phrase).events.at(-1)
  assert.deepEqual(chord.events.map(e => e.midi), [60, 64, 67])
  assert.deepEqual(kicks.map(e => e.tick), [0, 960, 1920, 2880])
  assert.equal(restoredHit.velocity, 0.4)
  assert.deepEqual(reload(phrase), phrase)
  assert.deepEqual((await heard(phrase)).map(e => e.tick), [0, 960, 1920, 2880])
  assert.deepEqual((await heard(chord)).map(e => [e.tick, +e.value.note]), [[0, 60], [0, 64], [0, 67]])
})

test('group edits clamp as one gesture, quantize by strength and never mutate their input', () => {
  const chord = triad()
  const moved = editNotes(chord, [0, 1, 2], { type: 'move', ticks: 124, semitones: 90 })
  assert.deepEqual(moved.events.map(e => e.midi), [120, 124, 127])
  const quantized = editNotes(moved, [0, 1], { type: 'quantize', strength: 0.5, grid: 240 })
  assert.deepEqual(quantized.events.map(e => e.tick), [182, 182, 124])
  assert.equal(editNotes(chord, [0], { type: 'resize', ticks: 80 }).events[0].duration, 320)
  assert.deepEqual(editNotes(chord, [0, 2], { type: 'erase' }).events, [chord.events[1]])
  assert.deepEqual(chord, triad())
  assert.equal(base.events.length, 0)
})

test('step resolutions divide a bar and swing delays offbeats before roll subdivision and probability', async () => {
  for (const steps of [16, 32, 64]) {
    const unit = 3840 / steps
    const phrase = stepsToPhrase(['sd'], [[true, { chance: 1, rolls: 3 }, true]], steps, 0)
    assert.deepEqual((await heard(phrase)).map(e => e.tick), [0, unit, unit + unit/3, unit + unit*2/3, unit*2])
    phrase.swing = 0.5
    assert.deepEqual((await heard(phrase)).map(e => e.tick), [0, unit*1.5, unit*5/3, unit*11/6, unit*2])
    phrase.events[1].chance = 0.5
    assert.match(printPhrase(phrase), /degradeBy\(0.5\).ply\(3\)/)
    const events = await heard(phrase, 8)
    for (let bar = 0; bar < 8; bar++) {
      const count = events.filter(e => Math.floor(e.tick / 3840) === bar).length
      assert.ok(count === 2 || count === 5)
    }
  }
})

test('append, vary and change resolution without losing off-grid events or empty lanes', async () => {
  const phrase = stepsToPhrase(['bd', 'custom'], [[true, true]], 64, 0)
  phrase.events[1].tick = 63
  phrase.steps = 16
  const copy = appendBar(phrase, 0)
  assert.deepEqual(reload(copy), copy)
  assert.deepEqual(drumLanes(copy), ['bd', 'custom'])
  assert.deepEqual((await heard(copy, 2)).map(e => e.tick), [0, 63, 3840, 3903])
  assert.deepEqual(readPhrase(printPhrase(copy)).phrase.events, copy.events)
  const varied = appendBar(phrase, 0, true)
  assert.deepEqual(varied.events.slice(0, 2), phrase.events)
  assert.notDeepEqual(varied, copy)
  for (const bad of [{ steps: 24 }, { kit: ['__'] }, { kit: ['hh', 'hh'] }, { swing: 1 }])
    assert.throws(() => checkPhrase({ ...phrase, ...bad }, 'drums'))
  for (const bad of [{ chance: -1 }, { chance: '1' }, { rolls: 0 }, { rolls: 2.5 }, { rolls: 10 }])
    assert.throws(() => checkPhrase({ ...phrase, events: [{ ...phrase.events[0], ...bad }] }, 'drums'))
})

test('removing a middle bar cuts overlapping gates, drops its onsets and shifts later notes', () => {
  const phrase = { length: 3 * 3840, events: [
    { ...note, tick: 3600, duration: 480 },
    { ...note, tick: 3600, duration: 4320, midi: 64 },
    { ...note, tick: 3840 },
    { ...note, tick: 7679 },
    { ...note, tick: 7680 },
  ] }
  const original = structuredClone(phrase)
  assert.deepEqual(removeBar(phrase, 1), { length: 7680, events: [
    { ...note, tick: 3600 },
    { ...note, tick: 3600, duration: 480, midi: 64 },
    { ...note, tick: 3840 },
  ] })
  assert.deepEqual(phrase, original)
})

test('removing the first or partial last bar preserves drum settings, hits and empty lanes', () => {
  const kit = stepsToPhrase(['bd', 'rim'], [[{ velocity: 0.4, rolls: 3, chance: 0.5 }]], 32, 0.25)
  const phrase = { ...kit, length: 3840 + 960, events: [...kit.events, { ...kit.events[0], tick: 3903 }] }
  assert.deepEqual(removeBar(phrase, 0), { ...kit, length: 960, events: [{ ...kit.events[0], tick: 63 }] })
  assert.deepEqual(removeBar(phrase, 1), kit)
})

test('the only bar and invalid bar indexes leave the phrase untouched', () => {
  assert.equal(removeBar(base, 0), base)
  const phrase = appendBar(triad(), 0)
  for (const index of [-1, 0.5, 2, NaN]) assert.equal(removeBar(phrase, index), phrase)
})

test('quantize clamps each selected onset by its longest gate', () => {
  const phrase = { ...base, events: [
    { ...note, tick: 3750, duration: 90 },
    { ...note, tick: 3750, duration: 30, midi: 64 },
    { ...note, tick: 710, duration: 30 },
    { ...note, tick: 710, duration: 120, midi: 64 },
  ] }
  const snap = { type: 'quantize', grid: 240, strength: 1 }
  assert.deepEqual(editNotes(phrase, [0, 1, 2, 3], snap).events.map(e => e.tick), [3750, 3750, 720, 720])
  assert.deepEqual(editNotes(phrase, [1], snap).events.map(e => e.tick), [3750, 3810, 710, 710])
})
