import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uid, withStarter, upgradeStudio } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { historyFor } from '../src/studio/history.js'

const fixture = () => upgradeStudio(withStarter(), uid).projects[0]
const batch = (song, ...edits) => ({ projectId: song.id, revision: song.revision, edits })
const mix = (targetId, volume) => ({ type: 'mix', targetId, payload: { volume } })

test('one drag, one undo, no partial or stale edits', () => {
  const original = fixture()
  const id = original.tracks[0].id
  const history = historyFor(original)
  for (let i = 1; i <= 20; i++)
    history.dispatch({ ...batch(history.current, mix(id, i / 20)), gesture: 'drag' })
  history.endGesture()
  const song = history.current
  assert.equal(song.tracks[0].volume, 1)
  const partial = batch(song, mix(id, 0.1), mix('missing', 0.3))
  const stale = batch(original, mix(id, 0.2))
  assert.throws(() => applyBatch(song, partial), /target/i)
  assert.throws(() => applyBatch(song, stale), /revision/i)
  assert.throws(() => history.dispatch(partial), /target/i)
  assert.throws(() => history.dispatch({ ...partial, projectId: 'other' }), /project/i)
  assert.equal(history.current, song)
  assert.equal(song.tracks[0].volume, 1)
  assert.equal(history.undo().tracks[0].volume, original.tracks[0].volume)
  assert.equal(history.current.revision, 21)
  assert.equal(history.undo().revision, 21)
  assert.equal(history.redo().tracks[0].volume, 1)
  assert.equal(history.current.revision, 22)
  assert.throws(() => history.dispatch(partial), /revision/i)
})

test('commands apply together and one undo restores removed parts and selection', () => {
  const song = fixture()
  const history = historyFor(song)
  const pattern = { ...song.patterns[0], id: 'new', homeTrackId: 'channel', name: 'bass.strudel' }
  const track = { ...song.tracks[0], id: 'channel', name: pattern.name }
  const edited = history.dispatch(batch(song,
    { type: 'remove', targetId: song.active },
    { type: 'add', targetId: song.id, payload: { pattern, track } },
    { type: 'code', targetId: pattern.id, payload: { source: '// unsaved' } },
    { type: 'rename', targetId: song.id, payload: { name: 'After' } },
    { type: 'tempo', targetId: song.id, payload: { bpm: 110 } },
    { type: 'patch', targetId: song.sound, payload: { cutoff: 410 } },
  ))
  assert.equal(edited.name, 'After')
  assert.equal(edited.bpm, 110)
  assert.equal(edited.revision, 1)
  assert.equal(edited.patches[0].cutoff, 410)
  assert.equal(edited.patterns.at(-1).source, '// unsaved')
  assert.ok(!edited.open.includes(song.active))
  assert.ok(!edited.tracks.some(t => t.id === song.tracks[0].id))
  assert.deepEqual(history.undo(), { ...song, revision: 2 })
  assert.deepEqual(history.redo(), { ...edited, revision: 3 })
})

test('reject malformed commands without altering the song, sound or redo', () => {
  const song = fixture()
  const history = historyFor(song)
  history.dispatch(batch(song, mix(song.tracks[0].id, 0.2)))
  const before = history.undo()
  for (const [type, targetId, payload] of [
    ['tempo', song.id, { bpm: NaN }],
    ['rename', song.active, { name: '../bad' }],
    ['code', song.active, { source: 1 }],
    ['patch', song.sound, { cutoff: 21000 }],
    ['patch', song.sound, { oscA: { enabled: false, unknown: 1 } }],
    ['patch', song.sound, { slug: 'bad' }],
    ['mix', song.tracks[0].id, { volume: 1.1 }],
    ['mix', song.tracks[0].id, { outputId: 'master' }],
    ['mix', song.active, { volume: 0.5 }],
    ['script', song.id, {}],
  ]) {
    assert.throws(() => history.dispatch(batch(before, mix(song.tracks[0].id, 0.1), {type, targetId, payload})))
    assert.deepEqual(history.current, { ...song, revision: 2 })
  }
  assert.equal(history.redo().tracks[0].volume, 0.2)
})

test('retain 100 entries independently and do not undo unrelated tab changes', () => {
  const song = fixture()
  const history = historyFor(song), other = historyFor(fixture())
  for (let i = 1; i <= 102; i++) {
    history.dispatch({ ...batch(history.current, mix(song.tracks[0].id, i / 200)), gesture: 'drag' })
    history.endGesture()
  }
  history.select({ active: song.open[1] })
  assert.equal(history.current.revision, 102)
  assert.equal(other.undo().revision, 0)
  for (let i = 0; i < 101; i++) history.undo()
  assert.equal(history.current.tracks[0].volume, 0.01)
  assert.equal(history.current.active, song.open[1])
  assert.equal(history.current.revision, 202)
  history.dispatch(batch(history.current, mix(song.tracks[0].id, 0.8)))
  assert.equal(history.redo().tracks[0].volume, 0.8)
})

test('100 fader edits share untouched large patterns and preserve old track values', () => {
  const song = fixture()
  song.patterns[0].source = '// unchanged\n'.repeat(50000)
  const id = song.tracks[0].id
  const history = historyFor(song)
  for (let i = 0; i < 100; i++) {
    const current = history.dispatch(batch(history.current, mix(id, i / 100)))
    assert.ok(current.patterns[0] === song.patterns[0], 'retained another copy of unchanged code')
    assert.equal(current.tracks[1], song.tracks[1])
    assert.equal(current.patches[0], song.patches[0])
  }
  history.select({ active: song.open[1] })
  assert.ok(history.current.patterns[0] === song.patterns[0])
  for (let i = 98; i >= 0; i--) {
    const previous = history.undo()
    assert.equal(previous.tracks[0].volume, i / 100)
    assert.ok(previous.patterns[0] === song.patterns[0])
  }
  assert.equal(history.undo().tracks[0].volume, 0.85)
})

test('an invalid command cannot hide behind a valid overwrite or disturb either history stack', () => {
  const song = fixture()
  const history = historyFor(song)
  const id = song.tracks[0].id
  history.dispatch(batch(song, mix(id, 0.1)))
  history.dispatch(batch(history.current, mix(id, 0.2)))
  const before = history.undo()
  for (const [type, targetId, invalid, valid] of [
    ['mix', id, { volume: 1.1 }, { volume: 0.5 }],
    ['patch', song.sound, { cutoff: -1 }, { cutoff: 200 }],
    ['patch', song.sound, { oscA: { fine: 101 } }, { oscA: { fine: 25 } }],
    ['tempo', song.id, { bpm: 0 }, { bpm: 120 }],
    ['rename', song.active, { name: '../' }, { name: 'Lead' }],
    ['code', song.active, { source: null }, { source: 's("bd")' }],
  ]) {
    const pair = [invalid, valid].map(payload => ({ type, targetId, payload }))
    assert.throws(() => history.dispatch(batch(before, ...pair)), /invalid|name/i)
    assert.equal(history.current, before)
    assert.equal(history.current.revision, 3)
    assert.equal(history.current.tracks[0].volume, 0.1)
    assert.deepEqual(history.current.patches, song.patches)
  }
  assert.equal(history.redo().tracks[0].volume, 0.2)
  assert.equal(history.undo().tracks[0].volume, 0.1)
  assert.equal(history.undo().tracks[0].volume, 0.85)
})

test('a batch can replace the last Live part without publishing an empty song', () => {
  const song = fixture()
  const pattern = { ...song.patterns[0], id: 'fresh', homeTrackId: 'fresh-track' }
  const track = { ...song.tracks[0], id: 'fresh-track' }
  const next = applyBatch(song, batch(song,
    ...song.patterns.map(p => ({ type: 'remove', targetId: p.id })),
    { type: 'add', targetId: song.id, payload: { pattern, track } },
  ))
  assert.deepEqual(next.patterns, [pattern])
  assert.deepEqual(next.tracks, [track])
  assert.equal(song.patterns.length, 5)
})
