import test from 'node:test'
import assert from 'node:assert/strict'
import { changeRegion, copyRegion, splitRegion, movePart, joinParts, stripSilence, asWave, parts, steps } from '../src/resample/edit.js'
import { decodeWav, ingestWav } from '../src/platform/media.js'
import { packSong, unpackSong } from '../src/studio/bundle.js'
import { createAudioProject } from '../src/project.js'
import { checkWavAsset } from '../src/studio/references.js'

const clip = (...data) => ({ channels:data.map(values => Float32Array.from(values)), rate:8000 })
const stereo = () => ({ audio:clip([1,2,3,4,5,6], [6,5,4,3,2,1]), splits:[], range:{ start:2, end:4 } })
const read = doc => doc.audio.channels.map(ch => [...ch])

test('a stereo cut, paste and insert preserve frame order and leave the source untouched', () => {
  const doc = stereo()
  const copy = copyRegion(doc)
  const cut = changeRegion(doc, null)
  assert.deepEqual(read(cut), [[1,2,5,6],[6,5,2,1]])
  const pasted = changeRegion(cut, copy, true)
  assert.deepEqual(read(pasted), read(doc))
  assert.deepEqual(pasted.range, doc.range)
  const last = { ...doc, range:{ start:4, end:6 } }
  assert.deepEqual(read(changeRegion(changeRegion(last, null), copyRegion(last), true)), read(doc))
  const changed = changeRegion(doc, clip([7],[9]))
  assert.deepEqual(read(changed), [[1,2,7,5,6],[6,5,9,2,1]])
  assert.deepEqual(read(doc)[0], [1,2,3,4,5,6])
  assert.throws(() => changeRegion(doc, clip([3])), /channels/)
  assert.throws(() => changeRegion({ ...doc, range:{start:0,end:6} }, null), /one frame/)
})

test('24-bit and float edits preserve precision including an odd final PCM byte', async () => {
  for (const bits of [24,32]) {
    const data = { ...clip([-1, -1/8388608, 1/8388608, .5, 8388607/8388608]), bits }
    if (bits === 32) data.channels[0][1] = 1.000001
    const doc = { audio:data, splits:[], range:{ start:3,end:4 } }
    const output = changeRegion(doc, clip([.25]))
    const wave = asWave(output.audio)
    await ingestWav(wave, 'Precise.wav')
    const restored = decodeWav(wave)
    assert.equal(restored.bits,bits)
    assert.deepEqual(restored.channelData, output.audio.channels)
  }
})

test('split boundaries, rearrangement and an overlapping crossfade stay synchronized across channels', () => {
  const doc = splitRegion(stereo())
  assert.deepEqual(doc.splits,[2,4])
  assert.deepEqual(parts(doc), [{ start:0,end:2 },{ start:2,end:4 },{ start:4,end:6 }])
  const earlier = movePart(doc, -1)
  assert.deepEqual(read(earlier), [[3,4,1,2,5,6],[4,3,6,5,2,1]])
  assert.deepEqual(read(movePart(earlier, 1)),read(doc))
  const faded = joinParts(doc, 1)
  assert.deepEqual(read(faded),[[1,2.5,4,5,6],[6,4.5,3,2,1]])
  assert.deepEqual(faded.splits,[3])
  assert.throws(() => joinParts(doc, 100), /shorter/)
  const longer = changeRegion(doc, clip([4,5,6],[1,2,3]))
  assert.deepEqual(longer.splits, [2,5])
})

test('silence removal keeps a quiet break and either active stereo channel', () => {
  const data = clip([0,0,0,1,0,0,0,0,0,0,1], [0,0,0,0,0,1,0,0,0,0,0])
  assert.deepEqual(stripSilence(data, -40, 3).channels.map(c=>[...c]), [[1,0,0,1],[0,0,1,0]])
  assert.throws(() => stripSilence(clip([0,0,0]), -50, 2), /silence/i)
})

test('local undo keeps the edit selection and redo clears when a new branch starts', () => {
  const first = stereo()
  const second = splitRegion(first)
  let state = steps({ current:first, past:[], future:[] }, second)
  state = steps(state, 'undo')
  assert.deepEqual(state.current,first)
  assert.deepEqual(steps(state,'redo').current,second)
  assert.equal(steps(state,changeRegion(first,null)).future.length,0)
})

test('an edited WAV keeps untouched PCM exact and the source survives a project backup', async () => {
  const audio = clip([-.5, 0, .75, 32767/32768], [-1, .125, 0, .25])
  const base = await ingestWav(asWave(audio), 'Original.wav')
  const decoded = decodeWav(base.bytes)
  assert.deepEqual(decoded.channelData,audio.channels)
  const edit = await ingestWav(asWave({ ...audio, channels:audio.channels.map(c=>c.slice(1)) }), 'Part.wav')
  edit.asset.derivedFrom = base.asset.id
  assert.throws(() => checkWavAsset({...edit.asset, derivedFrom:'bogus'}))
  assert.throws(() => checkWavAsset({...edit.asset, derivedFrom:edit.asset.id}))
  const song = createAudioProject('Revisions')
  song.assets.push(base.asset, edit.asset)
  const zip = await packSong(song, id => id === base.asset.id ? base.bytes : edit.bytes)
  const {song:restored} = await unpackSong([new File([zip],'Revisions.phase.zip')])
  assert.equal(restored.assets[1].derivedFrom, restored.assets[0].id)
})
