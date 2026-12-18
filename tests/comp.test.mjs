import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLive, copySong, createAudioProject, uid } from '../src/project.js'
import { addClip, clipEdit, splitClip } from '../src/arrange/placements.js'
import { comp, compEdits, takeEdits } from '../src/record/comp.js'
import { newRegion, regionAt } from '../src/sampler/regions.js'
import { applyBatch } from '../src/studio/edits.js'

const track = { id: 'voice', name: 'Vocals', color: '#ace', muted: false, solo: false, volume: 1, pan: 0, outputId: 'master' }
const bpm = 120
function capture(id, start = 0, frames = 96000, offsetFrames = 0) {
  const asset = { id: id.repeat(64), name: id + '.wav', format: 'wav', frames, sampleRate: 48000, channels: 1 }
  return { id, asset, start, trackId: track.id, sampleRate: asset.sampleRate, frames, offsetFrames, bpm, bytes: new Uint8Array(3) }
}
const fresh = () => ({ ...createAudioProject('Vocals'), bpm, tracks: [track] })
function edit(song, edits) {
  return checkLive(applyBatch(song, { projectId: song.id, revision: song.revision, edits }))
}
function record(song, take, overdub = false) {
  const { edits } = takeEdits(song, take, { overdub })
  return edit(song, [{ type: 'add', targetId: song.id, payload: { asset: take.asset } }, ...edits])
}
function audible(song) {
  return song.clips.toSorted((a, b) => a.start - b.start).map(c => [c.takeId, c.start, c.length, c.offset])
}

test('positive latency trims from unshifted WAV, negative latency delays the placement', () => {
  const source = capture('a', 3840, 96120, 120)
  source.tempoMap = [{ seconds: 0, cycle: 0, cps: .5 }, { seconds: 1, cycle: .5, cps: 1 }]
  const first = record(fresh(), source)
  assert.deepEqual(audible(first), [['a', 3840, 3840, 120]])
  assert.equal(first.assets[0].frames, 96120)
  assert.equal(first.takes[0].frames, 96000)
  assert.equal('bytes' in first.takes[0], false)
  assert.deepEqual(first.takes[0].tempoMap, source.tempoMap)
  const second = record(fresh(), capture('b', 3840, 96000, -2400))
  assert.deepEqual(audible(second), [['b', 3936, 3840, 0]])
  assert.throws(() => record(fresh(), capture('b', 0, 80, 100)), /offset/i)
})

test('punch in and comp without losing takes, replacing only the recorded range', () => {
  const first = record(fresh(), capture('a'))
  const second = record(first, capture('b', 960, 48000))
  assert.deepEqual(audible(second), [['a', 0, 960, 0], ['b', 960, 1920, 0], ['a', 2880, 960, 72000]])
  const { edits, clip } = compEdits(second, 'a', { start: 1200, end: 1680 }, bpm)
  const mixed = edit(second, edits)
  assert.deepEqual(audible(mixed), [
    ['a', 0, 960, 0], ['b', 960, 240, 0], ['a', 1200, 480, 30000],
    ['b', 1680, 1200, 18000], ['a', 2880, 960, 72000],
  ])
  assert.equal(mixed.clips.find(c => c.id === clip.id).takeId, 'a')
  assert.deepEqual(first.takes, [second.takes[0]])
  assert.equal(mixed.takes.length, 2)
  const copy = checkLive(copySong(mixed, uid))
  for (const item of copy.clips) {
    const take = copy.takes.find(t => t.id === item.takeId)
    assert.equal(take.trackId, item.trackId)
    assert.equal(take.assetId, item.assetId)
  }
})

test('overdub layers recordings and ordinary placements of the same source stay independent', () => {
  const first = record(fresh(), capture('a'))
  const added = edit(first, [addClip(first, newRegion(uid(), first.assets[0], track.id, 0, bpm))])
  const layered = record(added, capture('b'), true)
  assert.equal(layered.clips.length, 3)
  const replaced = record(layered, capture('c'))
  assert.equal(replaced.takes.length, 3)
  assert.deepEqual(replaced.clips.map(c => c.takeId), [undefined, 'c'])
  const removed = edit(replaced, [{ type: 'remove', targetId: 'b'.repeat(64) }])
  assert.equal(removed.takes.length, 2)
  assert.throws(() => edit(replaced, [{ type: 'remove', targetId: 'c'.repeat(64) }]))
})

test('fractional splice positions survive repeated cuts, invalid ranges fail before applying edits', () => {
  const a = capture('a')
  a.sampleRate = a.asset.sampleRate = 44100
  const song = record(fresh(), a)
  const [part] = comp(song.takes, [{ takeId: a.id, start: 1, end: 960 }])
  const [, right] = splitClip(part, 32, uid(), a.asset, bpm)
  assert.equal(regionAt(right, a.asset, 32, bpm).sourceFrame, 735)
  assert.throws(() => comp(song.takes, [{ takeId: a.id, start: 960, end: 10000 }], bpm), /take/i)
  assert.throws(() => comp(song.takes, [{ takeId: a.id, start: 12, end: 12 }], bpm))
  assert.throws(() => comp(song.takes, [{ takeId: a.id, start: 0, end: 24 }, { takeId: a.id, start: 12, end: 48 }], bpm))
  assert.throws(() => edit(song, [clipEdit(song.clips[0], { takeId: 'missing' })]))
})

test('deleting the recording track retains a moved clip as an independent, portable WAV placement', () => {
  const song = record(fresh(), capture('a'))
  const moved = edit(song, [
    { type: 'add', targetId: song.id, payload: { track: { ...track, id: 'new' } } },
    clipEdit(song.clips[0], { trackId: 'new' }),
    { type: 'remove', targetId: track.id },
  ])
  assert.equal(moved.takes.length, 0)
  assert.equal('takeId' in moved.clips[0], false)
  assert.equal(moved.clips[0].trackId, 'new')
  const restored = checkLive(copySong(moved, uid))
  assert.equal(restored.clips[0].assetId, song.assets[0].id)
  assert.equal(restored.clips[0].trackId, restored.tracks[0].id)
})

test('invalid tempo metadata and dangling or mismatched take links cannot be restored', () => {
  const first = record(fresh(), capture('a'))
  const next = record(first, capture('b'))
  const bad = [{ seconds: 0, cycle: 0, cps: .5 }, { seconds: -1, cycle: .5, cps: 1 }]
  assert.throws(() => record(fresh(), { ...capture('c'), tempoMap: bad }), /tempo/i)
  for (const takeId of ['missing', 'a'])
    assert.throws(() => copySong({ ...next, clips: [{ ...next.clips[0], takeId }] }, uid))
  const empty = edit(next, [{ type: 'remove', targetId: next.clips[0].id }, { type: 'remove', targetId: track.id }])
  assert.equal(empty.takes.length, 0)
  assert.equal(empty.assets.length, 2)
})
