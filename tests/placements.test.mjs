import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uid, withStarter, upgradeStudio, exportProjectV2, restoreLive } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { arrangeParts, splitClip, moveClip, makeIndependent, addClip } from '../src/arrange/placements.js'
import { duplicateCode } from '../src/strudel/duplicate.js'
import { createRuntime } from '../src/strudel/evaluate.js'

const starter = () => upgradeStudio(withStarter(), uid).projects[0]
const edit = (song, ...edits) => applyBatch(song, { projectId: song.id, revision: song.revision, edits })

test('independent starter chords keep their own bindings, layer and note highlights', async t => {
  const live = starter()
  const song = edit(live, ...arrangeParts(live))
  const chords = song.patterns.find(p => p.name === 'chords.strudel')
  const clip = song.clips.find(c => c.patternId === chords.id)
  const copyId = uid()
  const detached = edit(song, ...makeIndependent(song, clip, copyId, uid()))
  const copy = detached.patterns.at(-1)
  assert.equal(copy.id, copyId)
  assert.equal(detached.patterns.find(p => p.id === chords.id).source, chords.source)
  const runtime = createRuntime()
  t.after(() => runtime.dispose())
  await runtime.evaluate(detached.patterns)
  const { events, owners } = await runtime.query({ start: 0, end: 1 })
  for (const pattern of [chords, copy]) {
    const notes = events.filter((_, i) => owners[i].fileId === pattern.id)
    assert.equal(notes.length, 16)
    const spans = notes[0][3]
    assert.ok(spans.every(span => span.fileId === pattern.id))
    assert.ok(spans.some(({ start, end }) => pattern.source.slice(start, end) === 'd3'))
  }
})

test('duplicate files preserve helpers, editable final expressions and distinct named layers', async t => {
  const runtime = createRuntime()
  t.after(() => runtime.dispose())
  const melody = 'const voice = shared("a4")\nvoice.gain(.4) // play this line'
  const beat = 'beat: s("bd")\n_hidden: s("sd")'
  const copy = duplicateCode(melody).replace('"a4"', '"c4"')
  await runtime.evaluate([
    { id: 'helpers', source: 'const shared = x => note(x).s("sine")' },
    { id: 'melody', source: melody },
    { id: 'beat', source: beat },
    { id: 'melody2', source: copy },
    { id: 'beat2', source: duplicateCode(beat).replace('"bd"', '"hh"') },
  ])
  const { events, owners } = await runtime.query({ start: 0, end: 1 })
  assert.equal(events.length, 4)
  assert.deepEqual(events.map(([, , value], i) => [owners[i].fileId, value.note ?? value.s]), [
    ['melody', 'a4'], ['beat', 'bd'], ['melody2', 'c4'], ['beat2', 'hh'],
  ])
  const span = events[2][3].find(location => location.fileId === 'melody2')
  assert.equal(copy.slice(span.start, span.end), 'c4')
})

test('duplication leaves anonymous layers, drafts and embedded label-like text alone', () => {
  for (const source of ['s("bd:1")', '$: note("c4") // beat: s("hh")', 'note("', '']) {
    assert.equal(duplicateCode(source), source)
  }
  const scoped = duplicateCode('var motif = note("c4")\nmotif')
  assert.equal(duplicateCode(scoped), scoped)
  assert.equal(duplicateCode('Slead: note("a4")\nS: s("bd")\nkick_: s("bd")'),
    'Slead$: note("a4")\n$S: s("bd")\nkick_: s("bd")')
})

test('splits preserve phase and independent copies isolate edits', () => {
  const live = starter()
  const song = edit(live, ...arrangeParts(live, 2))
  assert.equal(song.mode, 'arrange')
  assert.equal(song.clips.length, 5)
  const original = song.clips[0]
  const parts = splitClip(original, 3840, uid())
  assert.deepEqual(parts.map(c => c.length), [3840, 3840])
  assert.equal(parts[1].offset, 3840)
  const quiet = song.tracks[1].id
  const copy = { ...parts[1], id: uid() }
  const placed = edit(song, addClip(song, copy), moveClip(copy, quiet, 0),
    { type: 'mix', targetId: quiet, payload: { volume: 0.1 } })
  const linked = placed.clips.at(-1)
  assert.equal(linked.patternId, original.patternId)
  const detached = edit(placed, ...makeIndependent(placed, linked, uid(), uid()))
  const independent = detached.clips.at(-1)
  assert.notEqual(independent.patternId, original.patternId)
  assert.equal(independent.trackId, quiet)
  assert.equal(independent.offset, 3840)
  assert.equal(detached.patterns.at(-1).source, song.patterns[0].source)
  assert.equal(detached.patterns.at(-1).homeTrackId, detached.tracks.at(-1).id)
  const changed = edit(detached, { type: 'code', targetId: independent.patternId, payload: { source: 's("bd")' } })
  assert.equal(changed.patterns[0].source, song.patterns[0].source)
  assert.equal(changed.patterns.at(-1).source, 's("bd")')
  const songClock = { ...linked, clock: 'song', start: 3840 }
  assert.equal(splitClip(songClock, 4800, uid())[1].offset, linked.offset)
  for (const tick of [3840, 4800.5, 7680]) assert.throws(() => splitClip(songClock, tick, uid()))
})

test('backup remaps both layouts and rejects unsafe edits, clocks, ranges and destinations', () => {
  const live = starter()
  const song = edit(live, ...arrangeParts(live))
  assert.ok(song.clips.every(c => c.length === 15360 && c.clock === 'local' && c.offset === 0))
  assert.throws(() => edit(song, { type: 'remove', targetId: song.active }))
  song.loop = { start: 3840, end: 7680 }
  song.markers.push({ id: 'intro', name: 'Intro', tick: 0 })
  for (const mode of ['live', 'arrange']) {
    const copy = restoreLive(exportProjectV2({ ...song, mode }))
    assert.equal(copy.mode, mode)
    assert.deepEqual(copy.loop, song.loop)
    assert.equal(copy.markers[0].name, 'Intro')
    assert.notEqual(copy.markers[0].id, song.markers[0].id)
    assert.equal(copy.clips[0].patternId, copy.patterns[0].id)
    assert.equal(copy.clips[0].trackId, copy.tracks[0].id)
    assert.notEqual(copy.clips[0].id, song.clips[0].id)
    for (const change of [
      { start: -1 }, { length: 0 }, { offset: -1 }, { start: 2.5 }, { start: Number.MAX_SAFE_INTEGER },
      { offset: Number.MAX_SAFE_INTEGER }, { clock: 'alien' }, { muted: 1 }, { trackId: 'missing' },
      { patternId: 'missing' },
    ]) {
      const backup = exportProjectV2(copy)
      Object.assign(backup.project.clips[0], change)
      assert.throws(() => restoreLive(backup))
      assert.throws(() => edit(copy, { type: 'clip', targetId: copy.clips[0].id, payload: change }))
    }
  }
})

for (const group of ['clips', 'patterns', 'tracks']) {
  test('restored ' + group + ' retain nullable links while new copies use strict edit fields', () => {
    const live = starter()
    const backup = exportProjectV2(edit(live, ...arrangeParts(live)))
    const key = group === 'clips' ? 'assetId' : 'instrumentId'
    backup.project[group][0][key] = null
    const song = restoreLive(backup)
    const original = song.clips[0]
    const [left, right] = splitClip(original, 3840, uid())
    const duplicate = { ...original, id: uid(), start: original.length }
    const linked = edit(song, { type: 'clip', targetId: original.id, payload: { length: left.length } },
      addClip(song, right), addClip(song, duplicate))
    const independent = edit(linked, ...makeIndependent(linked, duplicate, uid(), uid()))
    assert.equal(independent.clips.at(-2).offset, 3840)
    assert.equal(independent.clips.at(-2).patternId, original.patternId)
    assert.equal(independent.clips.at(-1).patternId, independent.patterns.at(-1).id)
    assert.equal(independent.patterns.at(-1).source, song.patterns[0].source)
    assert.equal(independent.tracks.at(-1).volume, song.tracks[0].volume)
    assert.equal(key in independent[group].at(-1), false)
    assert.equal(exportProjectV2(independent).project[group][0][key], null)
    assert.equal(backup.project[group][0][key], null)
    const raw = group === 'clips'
      ? { clip: duplicate }
      : { pattern: { ...song.patterns[0], id: 'new', homeTrackId: 'home' },
          track: { ...song.tracks[0], id: 'home' } }
    assert.throws(() => edit(song, { type: 'add', targetId: song.id, payload: raw }), /Invalid edit payload/)
  })
}
