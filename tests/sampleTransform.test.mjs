import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeWav } from '../src/platform/media.js'
import { applyEffect } from '../src/resample/effects.js'
import { newInstrument, renderedInstrument } from '../src/sampler/instrument.js'
import { prepareSample } from '../src/sampler/voice.js'
import { copyTrim, durationValues, sampleFile } from '../src/sampler/transform.js'

function sample(rate, channels) {
  return {
    sampleRate: rate, length: channels[0].length, numberOfChannels: channels.length,
    getChannelData: index => channels[index],
  }
}

function pitch(pcm, rate) {
  // Count positive-going crossings away from the attack and tail.
  const crossings = []
  for (let i = Math.floor(.1 * pcm.length); i < pcm.length * .9; i++)
    if (pcm[i] <= 0 && pcm[i + 1] > 0) crossings.push(i - pcm[i] / (pcm[i + 1] - pcm[i]))
  return (crossings.length - 1) * rate / (crossings.at(-1) - crossings[0])
}

test('pitch and time change independently in the saved stereo trim, leaving the source intact', async () => {
  const rate = 48000
  const mono = Float32Array.from({ length: 2 * rate }, (_, i) =>
    (i < rate / 2 || i >= rate * 1.5) ? 0 : .6 * Math.sin(440 * Math.PI * i / rate))
  const right = mono.map(v => -.5 * v)
  const source = sample(rate, [mono, right])
  const original = mono.slice()
  for (const [semitones, ratio] of [[0, 2], [-12, 1], [7, 1.5], [12, .5], [-4, .8]]) {
    const trim = copyTrim(source, { start: rate / 2, end: 1.5 * rate })
    assert.notEqual(trim.channels[0].buffer, source.getChannelData(0).buffer)
    const transformed = applyEffect(trim, { type: 'transform', semitones, ratio })
    const file = sampleFile('Evening bell', transformed, { semitones, ratio })
    assert.equal(file.type, 'audio/wav')
    assert.match(file.name, /^Evening bell.*\.wav$/)
    const wav = decodeWav(new Uint8Array(await file.arrayBuffer()))
    assert.equal(wav.frames, Math.round(rate * ratio))
    assert.equal(wav.channels, 2)
    assert.equal(wav.sampleRate, rate)
    const [a, b] = wav.channelData
    const hz = pitch(a, rate)
    assert.ok(Math.abs(hz - 220 * 2 ** (semitones / 12)) < 1, 'Measured ' + hz + ' Hz')
    assert.ok(a.every((value, i) => Math.abs(value * .5 + b[i]) < 1e-6))
    assert.deepEqual(mono, original)
  }
})

test('duration can be set in seconds, percentage or beats at the current tempo', () => {
  const values = { ratio: 1.5, percent: 150, seconds: 1.5, beats: 3, frames: 72000 }
  for (const unit of ['percent', 'seconds', 'beats']) {
    assert.deepEqual(durationValues(48000, 48000, 120, unit, values[unit]), values)
  }
  assert.equal(durationValues(48000, 48000, 97, 'beats', 2).frames, Math.round(48000 * 120 / 97))
})

test('the rendered voice reuses root, loop, reverse, normalization and scaled fades without baking them twice', () => {
  const data = Float32Array.from({ length: 4000 }, (_, i) => i / 5000)
  const original = newInstrument({ frames: 4000, sampleRate: 8000 }, 'Rise', 'rise', 220, 'i')
  Object.assign(original, {
    trimFrames: { start: 1000, end: 3000 }, loopFrames: { start: 1100, end: 1800 },
    reverse: true, normalize: true, fadeInFrames: 40, fadeOutFrames: 80,
  })
  const transformed = applyEffect(copyTrim(sample(8000, [data]), original.trimFrames),
    { type: 'transform', ratio: 2, semitones: 0 })
  const voice = renderedInstrument(original, { frames: 4000, sampleRate: 8000 }, 'Test', 'test', 'new')
  assert.equal(voice.rootHz, 220)
  assert.deepEqual(voice.trimFrames, { start: 0, end: 4000 })
  assert.deepEqual(voice.loopFrames, { start: 200, end: 1600 })
  assert.equal(voice.fadeInFrames, 80)
  assert.equal(voice.fadeOutFrames, 160)
  assert.ok(transformed.channels[0][0] > .19)
  const ctx = { createBuffer: (_, length, rate) => sample(rate, [new Float32Array(length)]) }
  const { audio, gain } = prepareSample(ctx, sample(8000, transformed.channels), voice)
  const pcm = audio.getChannelData(0)
  assert.equal(pcm[0], 0)
  assert.equal(pcm.at(-1), 0)
  assert.ok(pcm[200] > pcm[3500])
  assert.ok(Math.abs(Math.max(...pcm) * gain - 1) < 1e-6)
})

test('invalid control values and empty trims fail before allocation', () => {
  const audio = { channels: [new Float32Array(1024)], rate: 44100 }
  for (const [semitones, ratio] of [[-13, 1], [12.1, 1], [0, 4.1], [0, 0], [0, NaN]]) {
    assert.throws(() => applyEffect(audio, { type: 'transform', semitones, ratio }))
  }
  assert.throws(() => copyTrim(sample(44100, audio.channels), { start: 3, end: 3 }))
})
