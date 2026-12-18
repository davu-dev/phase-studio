import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEffect, spectrogram } from '../src/resample/effects.js'

const tau = 2 * Math.PI
const tone = (hz, t) => Math.sin(tau * hz * t)
const audio = (fn, rate = 48000, duration = 1) => ({
  rate, channels: [Float32Array.from({ length: rate * duration }, (_, i) => fn(i / rate))],
})
const process = (a, edit) => applyEffect(a, edit).channels[0]
function amplitude(pcm, rate, hz, from = .1, to = .9) {
  let sine = 0, cosine = 0
  for (let i = Math.round(rate * from); i < Math.round(rate * to); i++) {
    sine += pcm[i] * Math.sin(tau * hz * i / rate)
    cosine += pcm[i] * Math.cos(tau * hz * i / rate)
  }
  return 2 * Math.hypot(sine, cosine) / (rate * (to - from))
}
function frequency(pcm, rate, from, to) {
  const crossings = []
  for (let i = Math.round(rate * from); i < Math.round(rate * to); i++)
    if (pcm[i] <= 0 && pcm[i + 1] > 0) crossings.push(i - pcm[i] / (pcm[i + 1] - pcm[i]))
  return (crossings.length - 1) * rate / (crossings.at(-1) - crossings[0])
}
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) < tolerance,
  'Measured ' + actual + ', expected ' + expected + ' ± ' + tolerance)

test('pitch follows an envelope independently of time and preserves stereo phase', () => {
  for (const rate of [8000, 44100, 48000]) {
    const source = audio(t => .7 * tone(330, t), rate)
    source.channels.push(source.channels[0].map(v => -.5 * v))
    const original = source.channels[0].slice()
    const { channels: [left, right] } = applyEffect(source, { type: 'pitch', points: [
      { x: .38, y: 12 }, { x: .62, y: -12 },
    ] })
    assert.deepEqual(source.channels[0], original)
    assert.equal(left.length, rate)
    near(frequency(left, rate, .05, .35), 660, 2)
    near(frequency(left, rate, .65, .95), 165, 1)
    assert.ok(left.every((v, i) => Math.abs(v * .5 + right[i]) < 1e-6))
    assert.ok(amplitude(left, rate, 660, .05, .35) > .58)
    assert.ok(amplitude(left, rate, 165, .65, .95) > .58)
  }
})

test('pitch shifting suppresses over-Nyquist aliases', () => {
  const source = audio(t => .5 * tone(16000, t))
  const shifted = process(source, { type: 'pitch', points: [{ x: .5, y: 12 }] })
  assert.ok(amplitude(shifted, source.rate, 16000) < .01)
})

test('warp changes duration while retaining pitch and anchors an isolated transient', () => {
  const source = audio(t => tone(300, t))
  for (const duration of [.5, 1.5, 2]) {
    const pcm = process(source, { type: 'warp', duration, points: [] })
    assert.equal(pcm.length, duration * source.rate)
    near(frequency(pcm, source.rate, .05, duration - .05), 300, 1)
    assert.ok(amplitude(pcm, source.rate, 300, .05, duration - .05) > .9)
  }
  const impulse = audio(() => 0)
  impulse.channels[0][12000] = 1
  const moved = process(impulse, { type: 'warp', points: [{ x: .25, y: .6 }] })
  near(moved[28800], 1, .0001)
  assert.equal(moved.filter(v => Math.abs(v) > .01).length, 1)
})

test('unmarked attacks do not disappear in compression or repeat during extension', () => {
  const drums = audio(() => 0)
  for (const at of [9189, 16234, 30201]) drums.channels[0][at] = .75
  for (const duration of [.25, .75, 1.25, 2, 4]) {
    const moved = process(drums, { type: 'warp', duration })
    for (const at of [9189, 16234, 30201]) near(moved[Math.round(at * duration)], .75, .0001)
    assert.equal(moved.filter(v => Math.abs(v) > .01).length, 3)
  }
})

test('spectral gain targets only the requested band, with the same gain in both channels', () => {
  const a = audio(t => .2 * tone(375, t) + .2 * tone(3000, t))
  a.channels.push(a.channels[0].map(v => -v))
  const filtered = applyEffect(a, { type: 'spectrum', low: 280, high: 550, db: -24 })
  near(amplitude(filtered.channels[0], a.rate, 375), .2 * 10 ** (-24 / 20), .001)
  near(amplitude(filtered.channels[0], a.rate, 3000), .2, .001)
  assert.ok(filtered.channels[0].every((v, i) => Math.abs(v + filtered.channels[1][i]) < 1e-6))
  const boosted = process(a, { type: 'spectrum', low: 2900, high: 3100, db: 6 })
  near(amplitude(boosted, a.rate, 3000), .2 * 10 ** (6 / 20), .001)
})

test('spectrogram displays time left to right and frequency low to high even in anti-phase', () => {
  const a = audio(t => tone(t < .5 ? 500 : 3000, t), 8000)
  a.channels.push(a.channels[0].map(v => -v))
  const image = spectrogram(a, 40, 161)
  assert.equal(image.length, 6440)
  assert.ok(image.every(v => v >= 0 && v <= 1))
  for (const [x, row] of [[10, 20], [30, 120]]) {
    const column = image.filter((_, i) => i % 40 === x)
    near(column.indexOf(Math.max(...column)), row, 2)
  }
  assert.ok(spectrogram(audio(() => 0), 5, 13).every(v => v === 0))
})

test('gain, fades, reverse, de-click, filters and saturation create independent selections', () => {
  const source = audio(() => .25, 8000)
  const pcm = source.channels[0]
  const gain = process(source, { type: 'gain', points: [{ x: .25, y: -12 }, { x: .75, y: 12 }] })
  near(gain[0], .25 * 10 ** (-12 / 20), 1e-6)
  near(gain.at(-1), .25 * 10 ** (12 / 20), 1e-6)
  near(gain[4000], .25, .0001)
  assert.equal(process(source, { type: 'fadeIn' })[0], 0)
  assert.equal(process(source, { type: 'fadeOut' }).at(-1), 0)
  pcm[17] = .98
  assert.equal(process(source, { type: 'reverse' }).at(-18), pcm[17])
  near(process(source, { type: 'declick' })[17], .25, .01)
  assert.ok(process(source, { type: 'saturate', drive: 12 })[0] > .5)
  assert.ok(pcm[17] > .97 && pcm[0] === .25)
  const mix = audio(t => .4 * tone(100, t) + .4 * tone(5000, t))
  for (const [mode, hz, reject] of [['lowpass', 100, 5000], ['highpass', 5000, 100]]) {
    const filtered = process(mix, { type: 'filter', mode, hz: 800 })
    near(amplitude(filtered, mix.rate, hz), .4, .005)
    assert.ok(amplitude(filtered, mix.rate, reject) < .02)
  }
})

test('empty envelopes preserve PCM, invalid markers and excessive durations fail before allocation', () => {
  const a = audio(t => tone(123, t))
  for (const type of ['pitch', 'warp', 'gain']) {
    const out = process(a, { type, points: [] })
    assert.notEqual(a.channels[0], out)
    assert.deepEqual(out, a.channels[0])
  }
  assert.throws(() => process(a, { type: 'warp', points: [{ x: .25, y: .8 }, { x: .5, y: .6 }] }))
  assert.throws(() => process(a, { type: 'warp', duration: 100 }))
  assert.throws(() => process(a, { type: 'pitch', points: [{ x: NaN, y: 0 }] }))
})
