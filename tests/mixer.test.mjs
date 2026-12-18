import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uid, withStarter, upgradeStudio, exportProject, restoreLive } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'

const fixture = () => upgradeStudio(withStarter(), uid).projects[0]
const edit = (song, ...edits) => applyBatch(song, { projectId: song.id, revision: song.revision, edits })
const mix = (track, payload) => ({ type: 'mix', targetId: track.id, payload })

test('shared sends and key references survive backup, ID remap and source deletion', () => {
  const song = fixture()
  const [key, pad] = song.tracks
  const settings = { reverbSend: .3, delaySend: .2, duckDepth: .8, duckFrom: key.id, busFrom: key.id }
  const mixed = edit(song, mix(pad, settings))
  assert.deepEqual(mixed.tracks[1], { ...pad, ...settings })
  const copy = restoreLive(exportProject(mixed))
  assert.notEqual(copy.tracks[0].id, key.id)
  assert.equal(copy.tracks[1].duckFrom, copy.tracks[0].id)
  assert.equal(copy.tracks[1].busFrom, copy.tracks[0].id)
  assert.equal(copy.tracks[1].delaySend, .2)
  const removed = edit(mixed, { type: 'remove', targetId: song.patterns[0].id })
  assert.equal(removed.tracks[0].duckFrom, null)
  assert.equal(removed.tracks[0].busFrom, null)
  assert.equal(removed.tracks[0].reverbSend, .3)
  assert.ok(!song.tracks.some(t => 'duckFrom' in t || 'reverbSend' in t || 'busFrom' in t))
})

test('reject invalid send levels, dangling keys, self-ducking and bus feedback', () => {
  const song = fixture()
  const [a,b] = song.tracks
  for (const payload of [{reverbSend:1.01}, {delaySend:-1}, {duckDepth:NaN}, {duckFrom:a.id},
    {duckFrom:'missing'}, {busFrom:song.patterns[0].id}, {busFrom:a.id}]) {
    assert.throws(() => edit(song, mix(a,payload)))
  }
  assert.throws(() => edit(song, mix(a,{busFrom:b.id}), mix(b,{busFrom:a.id})), /cycle/i)
})
