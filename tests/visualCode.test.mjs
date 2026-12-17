import assert from 'node:assert/strict'
import { test } from 'node:test'
import { printPhrase, readPhrase } from '../src/visual/code.js'
import { capture, performanceTrace } from '../src/visual/capture.js'
import { compilePatterns } from '../src/engine-patterns.js'
import { compileScore } from '../src/studio/score.js'
import { historyFor } from '../src/studio/history.js'
import { scoreInput } from '../src/studio/song.js'
import { makeIndependent, newClip } from '../src/arrange/placements.js'
import { createProject, exportProjectV2, restoreLive, uid, upgradeStudio } from '../src/project.js'

const phrase = { length: 1920, events: [
  { tick: 123, duration: 421, midi: 60, sound: 'keys', velocity: 0.73 },
  { tick: 123, duration: 847, midi: 64, sound: 'keys', velocity: 1 },
  { tick: 1200, duration: 720, midi: 72, sound: 'glass_pluck', velocity: 0.5 },
] }
const raw = '// verse\nnote("[c4,e4] ~ [d4 g4] c5").sound("keys").gain(.45).clip(.5);'
async function heard(code) {
  const compiled = await compilePatterns([{ id: 'p', name: 'p', code }], 120)
  const events = compiled.queryPattern('p', 0, 1)
  return capture(events.map(e => ({ tick: +e.start.mul(3840), durationTicks: +e.duration.mul(3840), value: e.value })),
    { start: 0, end: 3840 }).events
}

test('unsupported code stays byte-for-byte intact', () => {
  const original = { source: '// keep me\r\nnote("c3").sometimes(x => x.rev())\n' }
  const before = original.source
  assert.deepEqual(readPhrase(printPhrase(phrase)).phrase, phrase)
  assert.equal(readPhrase('note("c3").sometimes(x => x.rev())').ok, false)
  assert.match(readPhrase(original.source).reason, /sometimes/)
  assert.equal(original.source, before)
  for (const code of ['note("c3"', 'note("c4"); globalThis.run = 1', 'note("c3").gain(Math.random())',
    'note("<c3 g3>")', 's("hh*999999")', 's("bd").bank("foo")', 's("bd").gain(2)', 'note("0 1 2 3 4 5 6")',
    's("bd")' + ' '.repeat(270000)]) assert.equal(readPhrase(code).ok, false, code.slice(0, 72))
  assert.equal(globalThis.run, undefined)
})

test('literal timing and generated notes agree with Strudel 1.3.0', async () => {
  for (const code of [raw, 'stack(s("bd ~ sd [hh hh]").gain(0.6),s("hh*4"))',
    'note("c#3 db3").dur(.25)', 'note(48).s("saw")', 's("~")']) {
    const parsed = readPhrase(code)
    assert.equal(parsed.ok, true, parsed.reason)
    const ordered = parsed.phrase.events.toSorted((a, b) => a.tick - b.tick)
    assert.deepEqual(await heard(code), ordered)
    assert.deepEqual(await heard(printPhrase(parsed.phrase)), ordered)
    assert.deepEqual(readPhrase(printPhrase(parsed.phrase)).phrase, parsed.phrase)
  }
  assert.deepEqual(await heard(printPhrase(phrase)), [...phrase.events, ...phrase.events.map(e => ({ ...e, tick: e.tick + 1920 }))])
})

test('capture selects a single placement and actual onsets in one pass', () => {
  const event = { trackId: 't', fileId: 'p', clipId: 'c', tick: 4000, durationTicks: 400, value: { note: 'c4', gain: 0.7 } }
  const range = { start: 3840, end: 4200, fileId: 'p', trackId: 't', clipId: 'c' }
  const captured = capture([event, { ...event, clipId: 'x' }, { ...event, trackId: 'z' }, { ...event, tick: 4200 }], range)
  const heardNotes = [{ tick: 160, duration: 200, midi: 60, sound: 'triangle', velocity: 0.7 }]
  assert.deepEqual(captured.events, heardNotes)
  const trace = performanceTrace()
  trace.queue(event, 1, 0)
  trace.queue(event, 2, 1)
  trace.queue(event, 3, 2)
  trace.advance(1.2, { t: 0 })
  trace.advance(2.1, { t: 1 })
  assert.deepEqual(trace.events(), [{ ...event, pass: 1 }])
})

test('visual backups, linked clips, independent copies and edits have one authority', async () => {
  const p = createProject('Verse')
  const song = upgradeStudio({ current: p.id, projects: [p] }, uid).projects[0]
  const pattern = song.patterns[0]
  delete pattern.source
  Object.assign(pattern, { kind: 'notes', phrase })
  const restored = restoreLive(exportProjectV2(song))
  assert.deepEqual(restored.patterns[0].phrase, phrase)
  assert.ok(!('source' in restored.patterns[0]))
  song.mode = 'arrange'
  song.clips = [0, 1920].map(start => newClip(uid(), pattern.id, pattern.homeTrackId, start, 1920))
  const history = historyFor(song)
  const change = { type: 'phrase', targetId: pattern.id, payload: { phrase: { ...phrase, events: phrase.events.slice(0, 1) } } }
  const next = history.dispatch({ projectId: song.id, revision: 0, edits: [change] })
  const score = await compileScore(scoreInput(next))
  assert.deepEqual(score.events({ start: 0, end: 3840 }).map(e => e.tick), [123, 2043])
  const copy = history.dispatch({ projectId: song.id, revision: 1, edits: makeIndependent(next, song.clips[0], uid(), uid()) })
  assert.deepEqual(copy.patterns[1].phrase, next.patterns[0].phrase)
  assert.notEqual(copy.clips[0].patternId, copy.clips[1].patternId)
  history.undo()
  assert.deepEqual(history.undo().patterns[0].phrase, phrase)
  for (const invalid of [{ tick: 1920 }, { duration: 0 }, { midi: 128 }, { velocity: Infinity },
    { sound: 'x"); run()' }, { secret: true }, { source: 's("bd")' }]) {
    const backup = exportProjectV2(song)
    Object.assign(backup.project.patterns[0].phrase.events[0], invalid)
    assert.throws(() => restoreLive(backup))
  }
})

test('bounded parser rejects ambiguous, indexed and unsupported constructs without evaluating source', async () => {
  for (const literal of [
    '$: note(`c4 g4`).velocity(0.5)', 'n("60 62").s("bass")', 'note("c3") /* keep */ .s("saw")',
    's("bd [hh hh]")', 's(\'bd sd\')', 'note("c3").clip(.5).slow(2)',
  ]) {
    const parsed = readPhrase(literal)
    assert.equal(parsed.ok, true, parsed.reason)
    assert.deepEqual(await heard(literal), await heard(printPhrase(parsed.phrase)))
  }
  for (const literal of ['note("c3~")', 's("_")', 'n("0").s("bd")', 's("bd").clip(.1)',
    's("bd:1")', 'stack(note(60),s("hh"))', 'note("128")', 's("bd").slow(65)', 's(`bd ${run()}`)',
    's("bd").gain(1e500)', 'note("a3").gain(1).gain(.8)', 's("[" + Math.random())']) {
    assert.equal(readPhrase(literal).ok, false, literal)
  }
  const dense = { length: 245760, events: Array.from({ length: 1024 }, (_, i) => ({
    tick: i * 240, duration: 240, sound: 's'.repeat(96), velocity: 0.1234567890123456,
  })) }
  assert.deepEqual(readPhrase(printPhrase(dense)).phrase, dense)
  assert.throws(() => printPhrase({ ...dense, events: dense.events.concat(dense.events[0]) }))
  assert.throws(() => printPhrase({ ...dense, metadata: { bytes: 10 } }))
})

test('trace keeps a bounded projection with no queued tail or raw source', () => {
  const trace = performanceTrace()
  const event = { fileId: 'p', trackId: 'track', durationTicks: 3, code: 'secret', value: { note: 60, private: 'secret' } }
  for (let tick = 0; tick < 8300; tick++) {
    trace.queue({ ...event, tick }, tick, 0)
    trace.advance(tick, {})
  }
  assert.equal(trace.events().length, 8192)
  assert.equal(trace.truncated, true)
  assert.equal(trace.events()[0].tick, 108)
  assert.ok(!JSON.stringify(trace.events()).includes('secret'))
})

test('mini weights and repeats require contiguous positive digits without leading zeros', async () => {
  for (const [suffix, ticks] of [['@ 2', [0, 1920, 2880]], ['@02', [0, 1280, 2560]],
    ['* 2', [0, 960, 1920]], ['*02', [0, 960, 1920]]]) {
    const code = 'note("60' + suffix + ' 63")'
    assert.deepEqual((await heard(code)).map(e => e.tick), ticks)
    assert.equal(readPhrase(code).ok, false, code)
  }
  for (const code of ['note("60@2 63")', 'note("60*2 63")', 's("bd [my_kit hh]*2")']) {
    const parsed = readPhrase(code)
    assert.equal(parsed.ok, true, parsed.reason)
    assert.deepEqual(parsed.phrase.events, await heard(code))
    assert.deepEqual(await heard(printPhrase(parsed.phrase)), await heard(code))
  }
})

test('leading underscores elongate preceding tokens and cannot be imported as drum names', async () => {
  const project = createProject('Drums')
  const song = upgradeStudio({ current: project.id, projects: [project] }, uid).projects[0]
  for (const [prefix, sound, expected] of [
    ['bd', '_sd', [['bd', 0], ['sd', 2560]]],
    ['bd', '__', [['bd', 0]]],
    ['~', '_pad', [['pad', 2560]]],
  ]) {
    const code = 's("' + prefix + ' ' + sound + '")'
    assert.deepEqual((await heard(code)).map(e => [e.sound, e.tick]), expected)
    assert.equal(readPhrase(code).ok, false, code)
    const backup = exportProjectV2(song)
    const pattern = backup.project.patterns[0]
    delete pattern.source
    pattern.kind = 'drums'
    pattern.phrase = { length: 3840, events: [{ tick: 1920, duration: 1920, sound, velocity: 1 }] }
    assert.throws(() => restoreLive(backup), /underscore/i)
    assert.throws(() => printPhrase(pattern.phrase), /underscore/i)
  }
})

test('capture selection applies the synth speed and bounded gain factors, rejecting unsupported controls', async () => {
  assert.deepEqual(await heard('note("c4").speed(2).postgain(.25)'), [
    { tick: 0, duration: 3840, midi: 72, sound: 'triangle', velocity: 0.25 },
  ])
  const trace = performanceTrace()
  const value = { note: 60, speed: -0.5, velocity: 3, gain: 0.5, amp: 0.5, postgain: 0.5, distortvol: 0.5 }
  trace.queue({ tick: 0, durationTicks: 480, value }, 0, 0)
  trace.advance(0, {})
  const range = { start: 0, end: 480 }
  assert.deepEqual(capture(trace.events(), range).events,
    [{ tick: 0, duration: 480, midi: 48, sound: 'triangle', velocity: 0.125 }])
  for (const control of ['penv', 'vib', 'tremolo', 'fmi', 'dry']) {
    assert.throws(() => capture([{ tick: 0, durationTicks: 480, value: { note: 60, [control]: 0.5 } }], range),
      new RegExp(control))
  }
})

test('captured visual hits reject explicit drum gates without rejecting gated notes', async () => {
  for (const op of ['clip', 'dur', 'duration']) {
    const code = 's("bd").' + op + '(.01)'
    await assert.rejects(heard(code), /drum gate/i)
  }
  assert.equal((await heard('note("c4").clip(.5)'))[0].duration, 1920)
})
