import { test } from 'node:test'
import assert from 'node:assert/strict'
import { musicalTags, setMusicalTag, playbackTags } from '../src/musicTags.js'

test('sample metadata uses explicit source tags, keeping unknown values and unrelated tags intact', () => {
  const asset = { tags:['piano','C4','beats','130bpm','F♯ minor'] }
  assert.deepEqual(musicalTags({}), { bpm:null, key:null })
  assert.deepEqual(musicalTags(asset), { bpm:130, key:'F# minor' })
  assert.deepEqual(setMusicalTag(asset, 'bpm', 94.5), ['piano','C4','beats','F♯ minor','94.5 BPM'])
  assert.deepEqual(setMusicalTag(asset, 'key', ''), ['piano','C4','beats','130bpm'])
  assert.equal(musicalTags(asset).bpm,130)
})
test('half-speed, octave and fractional transpositions preserve musical context', () => {
  const asset = { tags:['120 BPM','D minor'] }
  assert.equal(playbackTags(asset, .5), '60 BPM · D minor')
  assert.equal(playbackTags(asset, 2), '240 BPM · D minor')
  assert.equal(playbackTags(asset, 124/240), '62 BPM · D# minor -43¢')
  assert.equal(playbackTags({ tags:['Db major'] }, 2 ** (-1/12)), 'C major')
  assert.equal(playbackTags({ tags:['sample'] }, .5), '')
})
