import test from 'node:test'
import assert from 'node:assert/strict'
import { createStrudelSet, newFile } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { scoreInput } from '../src/studio/song.js'
import { newInstrument } from '../src/sampler/instrument.js'
import { mappedVoice } from '../src/sampler/mapping.js'
import { preparePlayback } from '../src/sampler/voice.js'
import { planSample } from '../src/strudel/samplePlayback.js'
import { localSettings } from '../src/visual/sample.js'

const rate = 16000, frames = rate / 2
const asset = { id:'a'.repeat(64), name:'Tone.wav', frames, channels:1, sampleRate:rate, format:'wav' }
const instrument = () => newInstrument(asset, 'Test Tone', 'test_tone', 220, 'tone')
const plan = (sample, note, value = {}, clock = {}) =>
  planSample({ sample, value:{ note, ...value } }, null, { sampleRate:rate, ...clock })
const ctx = {
  createBuffer(numberOfChannels, length, sampleRate) {
    const channels = Array.from({ length:numberOfChannels }, () => new Float32Array(length))
    return { numberOfChannels, length, sampleRate, getChannelData: c => channels[c] }
  },
}

test('Classic transposes the sample clock but Keep Duration does not', () => {
  const p = instrument()
  assert.equal(plan(p,'a4').length, .25)
  assert.equal(plan(p,'a2').length, 1)
  const fixed = { ...p, keepDuration:true }
  assert.equal(plan(fixed,'a4').length, .5)
  assert.equal(plan(fixed,'a2').length, .5)
  assert.equal(plan(fixed,'a4').pitchRatio, 2)
  assert.equal(plan(fixed,'a2').pitchRatio, .5)
  assert.equal(plan(fixed,'a4', { speed:2 }).length, .25)
  assert.equal(plan(fixed,'a4', {}, { elapsed:.2 }).offset, .2)
  assert.equal(plan(fixed).length, .5)
})

test('the prepared pitch changes an octave, keeps every frame, and reuses the same buffer', () => {
  const p = { ...instrument(), keepDuration:true, fadeOutFrames:0 }
  const source = ctx.createBuffer(1, frames, rate)
  const input = source.getChannelData(0)
  for (let i=0; i<frames; i++) input[i] = Math.sin(2*Math.PI*220*i/rate)
  const up = plan(p,'a4'), down = plan(p,'a2')
  for (const [expected, playback] of [[440, up],[110, down]]) {
    const { audio } = preparePlayback(ctx, source, p, playback)
    assert.equal(audio.length, frames)
    assert.equal(audio, preparePlayback(ctx, source, p, playback).audio)
    const pcm = audio.getChannelData(0)
    let crosses = 0
    for (let i=2001; i<6001; i++) if(pcm[i-1] <= 0 && pcm[i] > 0) crosses++
    assert.ok(Math.abs(crosses * 4 - expected) <= 8, 'crossings indicate ' + crosses * 4 + ' Hz')
  }
})

test('the toggle crosses the project edit and score boundaries without changing Classic capture signatures', () => {
  const song = createStrudelSet('Tone Test', [newFile('Demo.strudel','note("a4").s("test_tone")')])
  const p = { ...instrument(), assetId:asset.id }
  song.assets = [asset]
  song.instruments = [p]
  const edit = keepDuration => ({ projectId:song.id, revision:song.revision,
    edits:[{ type:'instrument',targetId:p.id,payload:{keepDuration} }] })
  const updated = applyBatch(song, edit(true))
  assert.equal(updated.instruments[0].keepDuration, true)
  assert.equal(scoreInput(updated).instruments[0].keepDuration, true)
  assert.notEqual(localSettings(p), localSettings(updated.instruments[0]))
  assert.equal(localSettings(p), localSettings({ ...p, keepDuration:false }))
  assert.throws(() => applyBatch(song, edit('yes')), /sampler settings/i)
})

test('Keep Duration uses the matched recording and its tuning before preparing pitch', () => {
  const alternate = { ...asset, id:'other', frames:rate }
  const sample = { ...instrument(), keepDuration:true,
    assets:new Map([[alternate.id,alternate]]),
    keymap:[{ low:65,high:75,minVelocity:1,maxVelocity:127,rootHz:220,assetId:alternate.id }],
  }
  assert.equal(mappedVoice(sample, { note:'a4' }).assetId, alternate.id)
  const hit = plan(sample, 'a4')
  assert.equal(hit.assetId, alternate.id)
  assert.equal(hit.length, 1)
  assert.equal(hit.pitchRatio, 2)
})
