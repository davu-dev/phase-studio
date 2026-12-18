import { test } from 'node:test'
import assert from 'node:assert/strict'
import { voices, validateVoice } from '../src/strudel/instruments.js'
import { getAudioContext, withController } from '../src/strudel/dsp/audioContext.mjs'

test('pinned synth, percussion, additive, noise and ZZFX registry is explicit', () => {
  for (const name of ['sin','sqr','white','crackle','pink','blue','brown','pulse','user','supersaw','sbd','goabd','bus','z_triangle'])
    assert.ok(voices.has(name), name)
  for (const name of ['bytebeat','missing','constructor','gm_piano','__proto__']) assert.equal(voices.has(name), false)
})

test('scheduling context cannot cross a throw or a nested offline render', () => {
  const live = { audioContext: {} }, bounce = { audioContext: {} }
  withController(live, () => {
    assert.equal(getAudioContext(), live.audioContext)
    assert.throws(() => withController(bounce, () => {
      assert.equal(getAudioContext(), bounce.audioContext)
      throw Error('bad voice')
    }), /bad voice/)
    assert.equal(getAudioContext(), live.audioContext)
  })
  assert.throws(getAudioContext)
})

test('bound allocations and block unapproved code or impulse responses at the renderer boundary', () => {
  for (const value of [{ n: 1e8 }, { partials: 1e8 }, { roomsize: 1e8 }, { roomfade: 1e8 }, { ir: 'https://example.org' },
    { FX: [{ roomsize: 1e8 }] }, { source: 'custom code' }, { s: 'z_triangle', release: 1e10 }]) {
    assert.throws(() => validateVoice({ s: 'saw', ...value }, .25))
  }
  assert.doesNotThrow(() => validateVoice({ s: 'user', partials: [1,.5,.25], FX: [{ cutoff: 900 }] }, .1))
})
