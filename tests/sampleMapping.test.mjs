import test from 'node:test'
import assert from 'node:assert/strict'
import { newInstrument } from '../src/sampler/instrument.js'
import { matchZone, mappedVoice } from '../src/sampler/mapping.js'
import { planSample } from '../src/strudel/samplePlayback.js'
import { liveFiles, scoreInput } from '../src/studio/song.js'
import { compileScore } from '../src/studio/score.js'
import { sampleContext, localSettings } from '../src/visual/sample.js'
import { capture, performanceTrace } from '../src/visual/capture.js'
import { printPhrase, readPhrase } from '../src/visual/code.js'
import { exportPlayed, exportScore } from '../src/visual/exportScore.js'

const main = { id:'base', sampleRate:48000, frames:4800 }
const soft = { id:'soft', sampleRate:44100, frames:44100 }
const hard = { id:'hard', sampleRate:48000, frames:480 }
const assets = [main, soft, hard]
function instrument() {
  return {
    ...newInstrument(main, 'Keys', 'keys', 440, 'instrument'),
    keymap: [
      { assetId:'soft', rootHz:220, low:57, high:62, minVelocity:1, maxVelocity:64 },
      { assetId:'hard', rootHz:440, low:57, high:62, minVelocity:64, maxVelocity:127 },
    ],
    assets: new Map(assets.map(a => [a.id, a])),
  }
}

test('mapping resolves inclusive keyboard and velocity ranges in order and leaves gain and speed independent', () => {
  const p = instrument()
  assert.equal(matchZone(p.keymap, 57, 1), p.keymap[0])
  assert.equal(matchZone(p.keymap, 62, 64), p.keymap[0])
  assert.equal(matchZone(p.keymap, 57, 65), p.keymap[1])
  assert.equal(matchZone(p.keymap, 57), p.keymap[1])
  assert.equal(matchZone(p.keymap, 63, 127), undefined)
  const select = value => mappedVoice(p, value)
  assert.equal(select({note:'a3', velocity:.5}).assetId, 'soft')
  assert.equal(select({freq:220, velocity:1}).assetId, 'hard')
  assert.equal(select({note:57, gain:.1, speed:-2}).assetId, 'hard')
  assert.equal(select({note:69}), p)
  assert.equal(select({n:57}), p)
  assert.equal(select({note:57}), select({note:'a3'}))
})

test('mapped voices start on the alternate WAV and honor its rate, root and loop bounds', () => {
  const p = instrument()
  p.mode = 'sustain'
  p.fadeOutFrames = 960
  p.trimFrames = p.loopFrames = { start: 420, end: 1900 }
  p.crossfadeFrames = 500
  const voice = mappedVoice(p, { note:57 })
  assert.deepEqual(voice.trimFrames, { start: 0, end: 480 })
  assert.deepEqual(voice.loopFrames, voice.trimFrames)
  assert.equal(voice.crossfadeFrames, 240)
  assert.equal(voice.fadeOutFrames, 480)
  const plan = planSample({ value: { note:57 }, sample:p }, null, { duration:.5, elapsed:.03 })
  assert.equal(plan.rate, .5)
  assert.equal(plan.loopStart, .005)
  assert.equal(plan.loopEnd, .01)
  assert.ok(plan.offset >= plan.loopStart && plan.offset < plan.loopEnd)
  assert.deepEqual(p.trimFrames, { start: 420, end: 1900 })
})

test('visual and coded arrangements seek to the matching velocity recording, including different WAV rates', async () => {
  const p = instrument()
  const events = [{ tick:0, duration:480, velocity:.4, midi:57, sound:'keys' }]
  for (const mode of ['live', 'arrange']) {
    for (const pattern of [
      { kind: 'code', source:'note("a3 ~ ~ ~").s("keys").velocity(.4)' },
      { kind: 'notes', phrase:{ length:3840, events } },
    ]) {
      const input = scoreInput({
        mode, bpm:120, assets, instruments:[p],
        patterns:[{ id:'p', homeTrackId:'t', name:'Demo', ...pattern }],
        clips:[{ id:'c', patternId:'p', trackId:'t', start:0, length:3840, offset:0 }],
      })
      assert.equal(input.assets.length, 3)
      assert.equal(input.instruments[0].assets, undefined)
      const score = await compileScore(input)
      const played = score.events({ start: 960, end:1920 }, true)
      assert.equal(played.length, 1)
      assert.equal(played[0].value.velocity, .4)
      assert.equal(played[0].elapsed, .5)
      assert.equal(played[0].durationTicks, 960)
    }
  }
})

test('captured notes recheck the mapped recording and reject a stale keymap', () => {
  const p = instrument()
  const identity = { selector:p.slug, assetId:'soft', settings:localSettings(p) }
  const input = { s:p.slug, note:57, velocity:.25 }
  const selected = sampleContext({ instruments:[p], assets }).selected
  assert.equal(selected(input, identity).assetId, 'soft')
  assert.throws(() => selected({ ...input, velocity:.8 }, identity), /changed/)
  p.keymap[0].rootHz = 330
  const changed = sampleContext({ instruments:[p], assets }).selected
  assert.throws(() => changed(input, identity), /settings changed/)
})

test('unmapped captures from earlier projects retain the same settings signature', () => {
  const p = newInstrument(main, 'Keys', 'keys', 440, 'instrument')
  const old = JSON.stringify([p.rootHz,p.fineCents,p.trimFrames,p.mode,p.reverse,p.normalize,
    p.fadeInFrames,p.fadeOutFrames,p.adsr,p.mode==='sustain' && [p.loopFrames,p.crossfadeFrames]])
  assert.equal(localSettings(p), old)
  assert.equal(localSettings({ ...p, keymap:[] }), old)
})

test('visual conversion, played capture and both exports keep gain independent of velocity layers', async () => {
  const p = instrument()
  const range = { start:0, end:3840, pass:0 }
  for (const [suffix, velocity, gain, id] of [
    ['.velocity(.4)', .4, .8, 'soft'],
    ['.gain(.25)', 1, .25, 'hard'],
    ['.velocity(.9).gain(.1)', .9, .1, 'hard'],
    ['.gain(.25).velocity(.2)', .2, .25, 'soft'],
    ['.gain(1.5).velocity(.4)', .4, 1.5, 'soft'],
  ]) {
    const source = 'note("a3").s("keys")' + suffix
    const pattern = { id:'p', homeTrackId:'t', name:'Demo', kind:'code', source }
    const song = { mode:'live', bpm:120, assets, instruments:[p], patches:[], patterns:[pattern], tracks:[{id:'t', volume:1}] }
    const parsed = readPhrase(source, [], song)
    assert.equal(parsed.ok, true, parsed.reason)
    const { phrase } = parsed
    assert.equal(phrase.events[0].velocity, velocity)
    assert.equal(phrase.events[0].sample.gain, gain)
    assert.deepEqual(readPhrase(printPhrase(phrase), [], song), parsed)
    const visual = { ...song, patterns:[{ ...pattern, kind:'notes', phrase }] }
    assert.deepEqual(readPhrase(liveFiles(visual)[0].code, [], song), parsed)
    const [event] = (await compileScore(scoreInput(song))).events(range)
    const samplePlan = planSample(event, new Map([[p.slug,p]]), {sampleRate:48000})
    assert.equal(samplePlan.assetId, id)
    const trace = performanceTrace([p])
    trace.queue({...event,samplePlan},0,0)
    trace.advance(1,{})
    const events = trace.events()
    assert.deepEqual(capture(events,range,[],song), phrase)
    for (const report of [await exportScore(song,range), await exportPlayed({events,bpm:120},range,song)]) {
      assert.deepEqual(report.omissions,[])
      const copy = { ...song, patterns:[{ ...pattern, source:report.code }] }
      const [hit] = (await compileScore(scoreInput(copy))).events(range)
      assert.equal(hit.value.velocity, velocity)
      assert.equal(hit.value.gain, gain)
      assert.equal(mappedVoice(p, hit.value).assetId, id)
    }
  }
})

test('a transposed pad stops at its pitched EOF on seek, independent of the parent keymap', async () => {
  const p = instrument()
  p.zones.push({ slug: 'keys_1', assetId:soft.id, trimFrames:{start:0, end:soft.frames},
    padFx:{semitones:12, gain:1, pan:0, lowpass:20000, reverse:false} })
  const song = {
    mode:'live', bpm:120, assets, instruments:[p],
    patterns:[{id:'p', homeTrackId:'t', name:'Demo', kind:'code', source:'s("keys_1 ~ ~ ~")'}],
  }
  for (const input of [song, scoreInput(song)]) {
    const score = await compileScore(input)
    assert.equal(score.events({start:480, end:960}, true).length, 1)
    assert.equal(score.events({start:961, end:1920}, true).length, 0)
  }
})
