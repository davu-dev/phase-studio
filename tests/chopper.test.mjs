import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectTransients, cutZones, moveMarker, splitPad, removePad, keepSteps, patternCode } from '../src/sampler/chopper.js'

const instrument = { slug: 'vox', assetId: 'source', zones: [], trimFrames: { start: 300, end: 9300 } }
const rate = 48000

test('transients follow both channels, respect trim and sensitivity and ignore silence', () => {
  const left = new Float32Array(rate)
  const right = new Float32Array(rate)
  const trim = { start: 5000, end: 44000 }
  assert.deepEqual(detectTransients([left], rate, trim), [])
  left[3000] = left[47000] = 1
  left[10000] = 1
  right[24000] = -1
  right[32000] = .08
  assert.deepEqual(detectTransients([left, right], rate, trim, 10), [10000, 24000])
  assert.deepEqual(detectTransients([left, right], rate, trim, 95), [10000, 24000, 32000])
})

test('single sustained tones do not create more slices, dense hits are capped at 16 pads', () => {
  const tone = Float32Array.from({ length: rate }, (_, i) => Math.sin(i * 2 * Math.PI * 220 / rate))
  const trim = { start: 0, end: rate }
  assert.deepEqual(detectTransients([tone], rate, trim, 70), [])
  const hits = new Float32Array(rate)
  for (let i = 2000; i < rate; i += 2400) hits[i] = 1
  const markers = detectTransients([hits], rate, trim, 100)
  assert.equal(markers.length, 15)
  assert.deepEqual(markers, [...markers].sort((a, b) => a - b))
})

test('editing pads preserves selectors, effects, boundaries and unaffected step references', () => {
  const pads = cutZones(instrument, [3300, 6300], [])
  pads[1].padFx = { gain: .4, pan: .7, lowpass: 2000, reverse: true, semitones: 3 }
  const split = splitPad(instrument, pads, 0, 1200, [{ slug: 'vox_4' }])
  assert.deepEqual(split.map(p => p.slug), ['vox_1', 'vox_4_2', 'vox_2', 'vox_3'])
  assert.deepEqual(split[2], pads[1])
  const moved = moveMarker(split, 2, 10000)
  assert.equal(moved[2].trimFrames.start, 6299)
  assert.equal(moved[1].trimFrames.end, 6299)
  assert.deepEqual(moved[2].padFx, pads[1].padFx)
  const merged = removePad(moved, 1)
  assert.deepEqual(keepSteps(['vox_1', 'vox_4_2', null, 'vox_2'], merged), ['vox_1', null, null, 'vox_2'])
  assert.equal(merged[0].trimFrames.end, 6299)
  assert.equal(removePad(merged, 0)[0].trimFrames.start, 300)
  assert.equal(pads[1].trimFrames.start, 3300)
  const redetected = cutZones({ ...instrument, zones: pads }, [2800, 4000], [])
  assert.deepEqual(redetected[1].padFx, pads[1].padFx)
  assert.throws(() => cutZones(instrument, [500, 500], []))
})

test('Strudel code keeps rests as steps and never interpolates arbitrary text', () => {
  assert.equal(patternCode(['vox_1', null, 'vox_3', 'vox_1']), 's("vox_1 ~ vox_3 vox_1").cut(1)')
  assert.throws(() => patternCode(['a"', null, 'b', null]))
})
