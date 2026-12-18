import test from 'node:test'
import assert from 'node:assert/strict'
import { unison, motionPlan } from '../src/sound/oscillators.js'
import { waveSamples } from '../src/synthPatches.js'
import { capture, performanceTrace } from '../src/visual/capture.js'
import { exportPlayed } from '../src/visual/exportScore.js'

const osc = { table:'Basic', fine:3, level:.75, position:.5 }

test('legacy oscillator width retains its tuning, gain and preview pair', () => {
  assert.deepEqual(unison(osc, 0, {}), [{ level:.75, pan:0, detune:3 }])
  const pair = unison(osc, .5, {})
  assert.deepEqual(pair.map(v => v.detune), [3 - 3.2, 3 + 3.2])
  assert.deepEqual(pair.map(v => v.pan), [-.5, .5])
  assert.equal(pair[0].level, .75 * (.5 + .5 * .07))
  assert.deepEqual(unison(osc, 1, {detune:9}).map(v => v.detune), [-6, 12])
  assert.equal(unison(osc, 0, {}, true).length, 2)
})

test('explicit unison distributes cents independently of stereo width', () => {
  const stack = { ...osc, voices:7, spread:30 }
  assert.deepEqual(unison(stack, 0, {}).map(v => Math.round(v.detune)), [-27,-17,-7,3,13,23,33])
  const pair = unison({ ...osc, voices:2 }, 1, {})
  assert.deepEqual(pair.map(v => v.pan), [-1, 1])
  assert.deepEqual(pair.map(v => v.detune), [-9, 15])
  assert.deepEqual(unison({ ...osc, voices:1 }, 1, {}), unison(osc, 0, {}))
})

test('only reachable frames are scheduled, with a full scan available during live edits', () => {
  const o = { ...osc, table:'Custom', frames:Array(8), lfo:.04 }
  const patch = { lfoRate:3 }
  assert.equal(motionPlan(osc, patch, {}, .5), undefined)
  assert.equal(motionPlan({ ...o, frames:[[]] }, patch, {}, .5), undefined)
  const range = p => [p.first, p.last]
  assert.deepEqual(range(motionPlan(o, patch, {}, .5)), [3,4])
  assert.deepEqual(range(motionPlan(o, patch, {}, .5, true)), [0,7])
  assert.deepEqual(range(motionPlan({ ...o, env:-1 }, patch, {}, .5)), [0,4])
  const code = motionPlan({ ...o, position:0 }, patch, {wtsync:4, wtdepth:1}, .5)
  assert.deepEqual(range(code), [0,7])
  assert.equal(code.rate, 2)
  const shape = motionPlan({ ...o, motion:'skew', skew:-1, env:1, lfo:0 }, patch, {}, .5)
  assert.deepEqual(range(shape), [0,3])
})

test('integer-ratio sine FM follows its integrated phase and changing depth invalidates the wave', () => {
  const source = { ...osc, position:0, fm:.8, ratio:2 }
  const samples = waveSamples(source)
  for (let i = 0; i < samples.length; i++) {
    const phase = 2 * Math.PI * i / samples.length
    const expected = Math.sin(phase + .8 * (1 - Math.cos(phase * 2)))
    assert.ok(Math.abs(samples[i] - expected) < .001)
  }
  assert.notDeepEqual(samples, waveSamples({ ...source, fm:.6 }))
  assert.notDeepEqual(samples, waveSamples({ ...source, ratio:4 }))
  // A fractional ratio requires an independent modulator during playback.
  assert.deepEqual(waveSamples({ ...source, ratio:.5 }), waveSamples({ ...source, fm:0 }))
})

test('capture and played export flag per-event oscillator controls while keeping the underlying patch usable', async () => {
  const patches = [{ slug:'layer' }]
  const range = { start:0, end:3840, pass:0 }
  for (const key of ['wt', 'wtrate', 'wtdepth', 'wtsync', 'wtenv', 'detune', 'fmi', null]) {
    const log = performanceTrace(patches)
    const value = { s:'layer', note:57, ...(key && { [key]:key === 'wt' ? 0 : .5 }) }
    log.queue({ tick:0, durationTicks:960, value }, 0, 0)
    log.advance(1, {})
    const events = log.events()
    const report = await exportPlayed({ events, bpm:120, patches }, range)
    if (key) {
      const reason = /wavetable|detune|fmi/i
      assert.throws(() => capture(events, range, patches), reason)
      assert.match(report.omissions[0].reason, reason)
      assert.equal(report.count, 0)
    } else {
      assert.equal(capture(events, range, patches).events[0].sound, 'layer')
      assert.equal(report.count, 1)
    }
  }
})
