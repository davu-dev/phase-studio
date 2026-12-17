import test from 'node:test'
import assert from 'node:assert/strict'
import {
  builtInSounds,
  factoryPatches,
  newPatch,
  patchSlug,
  supportsSound,
  validatePatch,
  waveSamples,
  waveTables,
} from '../src/synth.js'
import { drumBuffer, drumNames } from '../src/synthDrums.js'
import { colors, instruments } from '../src/synthVoices.js'

test('the score selector list matches every instrument rendered by the synth', () => {
  const rendered = builtInSounds.filter(key => !Object.hasOwn(drumNames, key) && !colors.includes(key))
  assert.deepEqual(new Set(instruments), new Set(rendered))
})

test('factory patches survive JSON export/import and resolve in Strudel selectors', () => {
  for (const patch of factoryPatches) {
    const copy = validatePatch(JSON.parse(JSON.stringify(patch)))
    assert.deepEqual(copy, patch)
    assert.notEqual(copy.oscA, patch.oscA)
    assert.ok(supportsSound(copy.slug, [patch]))
    assert.ok(!supportsSound(copy.slug))
  }
  assert.equal(new Set(builtInSounds).size, builtInSounds.length)
  assert.equal(patchSlug('  Café / 808 !  '), 'cafe_808')
  assert.ok(supportsSound('bd:3'))
  assert.ok(!supportsSound('constructor'))
  assert.notEqual(newPatch().id, newPatch().id)
})

test('bad imports are rejected or sanitized before reaching the audio graph', () => {
  for (const input of [undefined, [], null, {}, { name: 'oops', oscA: [] }]) {
    assert.throws(() => validatePatch(input), /Phase patch/)
  }
  const patch = newPatch('Test')
  const roundtrip = validatePatch({
    ...patch,
    slug: 'bad") //',
    cutoff: 1e9,
    delay: -1,
    volume: Infinity,
    lfoTarget: 'invalid',
    oscA: { ...patch.oscA, octave: 13, semitone: 2.6, fine: -500, table: 'constructor', enabled: false },
    filter: 'bad',
    extra: 42,
  })
  assert.equal(roundtrip.slug, 'test')
  assert.equal(roundtrip.cutoff, 20000)
  assert.equal(roundtrip.delay, 0)
  assert.equal(roundtrip.volume, patch.volume)
  assert.equal(roundtrip.lfoTarget, 'cutoff')
  assert.deepEqual(roundtrip.oscA, { ...patch.oscA, octave: 3, semitone: 3, fine: -100, enabled: false })
  assert.equal(roundtrip.filter, 'lowpass')
  assert.equal(roundtrip.extra, undefined)
})

test('waveforms morph between frames without DC offset or clipping', () => {
  for (const table of waveTables) {
    const frame = (position) => waveSamples({ table, position }, 512)
    const a = frame(0),
      b = frame(1 / 3),
      mid = frame(1 / 6)
    assert.notDeepEqual(a, b)
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs((a[i] + b[i]) / 2 - mid[i]) < 1e-5)
    for (const position of [0, 0.1, 0.35, 0.7, 1]) {
      const y = frame(position)
      assert.equal(y.length, 512)
      assert.ok(y.every((s) => Math.abs(s) <= 1))
      assert.ok(Math.abs(y.reduce((sum, s) => sum + s, 0)) < 1e-4)
    }
  }
})

test('percussion is repeatable across playback and export contexts', () => {
  const context = () => ({
    sampleRate: 44100,
    createBuffer(channels, length) {
      const samples = new Float32Array(length)
      return { getChannelData: () => samples }
    },
  })
  const live = context(),
    offline = context()
  for (const drum of new Set(Object.values(drumNames))) {
    const hit = drumBuffer(live, drum, 0, 'tr909')
    assert.equal(drumBuffer(live, drum, 0, 'tr909'), hit)
    const data = hit.getChannelData(0)
    assert.ok(data.every(Number.isFinite))
    assert.ok(data.some((v) => Math.abs(v) > 0.05))
    assert.deepEqual(drumBuffer(offline, drum, 0, 'tr909').getChannelData(0), data)
  }
  assert.notDeepEqual(
    drumBuffer(live, 'bd', 0, 'tr808').getChannelData(0),
    drumBuffer(live, 'bd', 0, 'tr909').getChannelData(0),
  )
})
