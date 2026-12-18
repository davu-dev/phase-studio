import test from 'node:test'
import assert from 'node:assert/strict'
import { waveSamples, periodicWave } from '../src/synthPatches.js'
import { estimateCycle, extractCycle, harmonics, normalize, setHarmonic } from '../src/sound/waves.js'

const tau = 2 * Math.PI
const frame = fn => Array.from({ length: 256 }, (_, i) => fn(i * tau / 256))
const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, a + ' ≠ ' + b)
const recording = (rate, ...data) => ({
  sampleRate: rate, length: data[0].length, numberOfChannels: data.length, getChannelData: i => data[i],
})
const ctx = () => ({
  createPeriodicWave(real, imag, options) { return { real, imag, options } },
})

test('custom frames retain cosine and sine phase while removing DC and the Nyquist component', () => {
  const samples = frame(t => .1 + .35 * Math.cos(t) - .3 * Math.sin(17 * t) + .1 * Math.cos(128 * t))
  const o = { table: 'Custom', frames: [samples] }
  const { real, imag, options } = periodicWave(ctx(), o)
  assert.deepEqual(options, { disableNormalization: true })
  assert.equal(real.length, 128)
  assert.equal(imag.length, 128)
  assert.equal(real[0], 0)
  assert.equal(imag[0], 0)
  close(real[1], .35)
  close(imag[17], -.3)
  const before = samples.slice()
  const result = waveSamples(o)
  frame(t => .35 * Math.cos(t) - .3 * Math.sin(17 * t)).forEach((y, i) => close(y, result[i]))
  assert.deepEqual(samples, before)
})

test('one through eight frames morph between adjacent processed spectra at exactly the playback weights', () => {
  const frames = Array.from({ length: 8 }, (_, k) => frame(t => .8 * Math.cos((k + 1) * t)))
  const context = ctx()
  for (let n = 1; n <= frames.length; n++) {
    const o = { table: 'Custom', frames: frames.slice(0, n), bend: -.4, skew: .8, fold: .25, sync: 1.34 }
    const at = position => periodicWave(context, { ...o, position })
    if (n === 1) assert.equal(at(0), at(1))
    for (let i = 1; i < n; i++) {
      const a = at((i - 1) / (n - 1)), b = at(i / (n - 1)), mix = at((i - .25) / (n - 1))
      assert.notDeepEqual(a.imag, b.imag)
      for (const part of ['real', 'imag'])
        a[part].forEach((v, k) => close(mix[part][k], .25 * v + .75 * b[part][k]))
    }
  }
})

test('edits change a single harmonic, preserve arbitrary phase and keep overloaded frames bounded', () => {
  const before = frame(t => .2 * Math.sin(t) + .3 * Math.cos(4 * t + .9))
  const edited = setHarmonic(before, 4, .65)
  frame(t => .2 * Math.sin(t) + .65 * Math.cos(4 * t + .9)).forEach((y, i) => close(y, edited[i]))
  close(harmonics(before)[3], .3)
  close(harmonics(edited)[3], .65)
  close(harmonics(edited)[0], .2)
  close(harmonics(setHarmonic(edited, 4, 0))[3], 0)
  close(harmonics(setHarmonic(edited, 11, .1))[10], .1)
  const hot = setHarmonic(edited, 1, 1)
  assert.ok(hot.every(y => Math.abs(y) <= 1))
  close(harmonics(hot)[3] / harmonics(hot)[0], .65)
  assert.throws(() => setHarmonic(before, 0, 1), /harmonic/)
  assert.throws(() => setHarmonic(before, 128, 1), /harmonic/)
  assert.throws(() => setHarmonic(before, 2, NaN), /amplitude/)
})

test('cycle detection respects trim bounds, pitch and stereo polarity', () => {
  const rate = 48000, start = 401, end = 19400
  const channel = Float32Array.from({ length: rate }, (_, i) =>
    i >= start && i < end ? .3 + .2 * Math.sin(tau * 220 * i / rate) : Math.sin(tau * 440 * i / rate))
  const buffer = recording(rate, channel, channel.map(v => -v))
  const cycle = estimateCycle(buffer, start, end)
  close(cycle.hz, 220, .4)
  assert.equal(cycle.end - cycle.start, 218)
  assert.ok(cycle.start >= start && cycle.end <= end)
  const result = extractCycle(buffer, start, end)
  assert.deepEqual(result, extractCycle(buffer, cycle.start, cycle.end, false))
  assert.equal(result.length, 256)
  assert.ok(result.every(v => Math.abs(v) <= 1))
  close(result.reduce((sum, v) => sum + v, 0), 0)
  close(harmonics(result)[0], 1, .005)
  const silent = recording(rate, new Float32Array(4000))
  assert.equal(estimateCycle(silent), null)
  assert.throws(() => extractCycle(silent), /audible/)
  assert.throws(() => extractCycle(buffer, 0, 1), /two samples/)
})

test('manual cycle extraction wraps the chosen region and suppresses aliased partials when shrinking', () => {
  const source = new Float32Array(1100).fill(-1)
  for (let i = 0; i < 1024; i++) {
    const t = tau * i / 1024
    source[i + 35] = .4 * Math.cos(3 * t) + .4 * Math.sin(240 * t)
  }
  const samples = extractCycle(recording(44100, new Float32Array(source.length), source), 35, 1059, false)
  frame(t => Math.cos(3 * t)).forEach((v, i) => close(samples[i], v, .001))
  assert.deepEqual(normalize(new Float32Array(256).fill(.25)), Array(256).fill(0))
})

test('virtual hard sync resets every base cycle and wave shaping leaves a bounded, DC-free signal', () => {
  const base = { table: 'Basic', position: 0 }
  const original = waveSamples(base)
  frame(Math.sin).forEach((v, i) => close(original[i], v))
  for (const sync of [1, 2, 5, 8]) {
    const actual = waveSamples({ ...base, sync })
    frame(t => Math.sin(sync * t)).forEach((v, i) => close(actual[i], v))
  }
  const fractional = waveSamples({ ...base, sync: 1.5 })
  close(fractional[128], -1, .001)
  close(fractional[32], fractional[224], .001)
  for (const edit of [
    { bend: -1 }, { skew: .6 }, { fold: .9 },
    { sync: 7.6, skew: 1, bend: 1, fold: 1 }, { sync: 2 - 1e-10, bend: 1 },
  ]) {
    const actual = waveSamples({ ...base, ...edit })
    assert.notDeepEqual(actual, original)
    assert.ok(actual.every(v => Math.abs(v) <= 1))
    close(actual.reduce((sum, v) => sum + v, 0), 0, 1e-5)
  }
})

test('web audio caches are per-context, bounded and sensitive to individual sample edits', () => {
  const context = ctx()
  const o = { table: 'Custom', frames: [frame(Math.sin)] }
  const first = periodicWave(context, o)
  assert.equal(first, periodicWave(context, structuredClone(o)))
  assert.notEqual(first, periodicWave(ctx(), o))
  assert.notEqual(first, periodicWave(context, { ...o, bend: .25 }))
  o.frames[0][128] = .5
  const second = periodicWave(context, o)
  assert.notDeepEqual(first, second)
  for (let i = 0; i < 96; i++) periodicWave(context, { table: 'Hollow', position: i / 100 })
  assert.notEqual(second, periodicWave(context, o))
})
