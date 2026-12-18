import assert from 'node:assert/strict'
import test from 'node:test'
import { readPhrase } from '../src/visual/code.js'
import { performanceTrace, capture } from '../src/visual/capture.js'
import { exportPlayed } from '../src/visual/exportScore.js'
import { planSample } from '../src/strudel/samplePlayback.js'
import { sampleVoice } from '../src/sampler/voice.js'
import { commitHistory, replayPrefix, seedHeld } from '../src/strudel/history.js'

const range = { start:0, end:3840, pass:0 }
const sample = { selector:'keys', bank:'', index:0, rootHz:440, targetHz:440, assetId:'a', revision:'r' }
function trace(settings, controls) {
  const log = performanceTrace()
  const value = { s:'keys', note:69, ...controls }
  log.queue({ tick:0, durationTicks:960, sample:{ ...sample, ...settings }, value }, 0, 0)
  log.advance(1,{})
  return log.events()
}

test('visual conversion keeps the original code when SF2 velocity or wavetable motion would be lost', async () => {
  const entry = { layered:true }
  const context = { registry:new Map([['keys',entry]]), local:new Map() }
  const read = suffix => readPhrase('note(69).s("keys")'+suffix,[],null,context)
  assert.match(read('.velocity(0.2)').reason,/SF2.*velocity/i)
  const folder = { name:'keys', map:{ _soundfont:{ layered:true } } }
  const unpinned = { samplePacks:{ folders:[folder] } }
  assert.match(readPhrase('note(69).s("keys").velocity(.2)',[],unpinned).reason,/SF2.*velocity/i)
  assert.equal(read('.gain(0.2)').ok,true)
  entry.layered = false
  assert.equal(read('.velocity(0.2)').ok,true)
  assert.equal(capture(trace({}, { velocity:0.5 }),range).events[0].velocity,0.4)
  assert.match(read('.wt(0).wtrate(1)').reason,/wavetable/i)
  for (const [events, reason] of [
    [trace({ layerVelocity:25 },{ velocity:0.2 }), /SF2.*velocity/i],
    [trace({ wavetable:true, cycles:['a','b'] },{ wt:0, wtrate:1 }), /wavetable/i],
    [trace({ wavetable:true, cycles:['a','b'] },{ wt:0.25 }), /wavetable/i],
    [trace({ wavetable:true, scan:{} },{}), /wavetable/i],
  ]) {
    assert.throws(()=>capture(events,range),reason)
    const report = await exportPlayed({ events, bpm:120 },range)
    assert.equal(report.count,0)
    assert.match(report.omissions[0].reason, reason)
  }
})

test('a layered choke updates the held note and every layer, including a resumed partial fade', () => {
  const ctx = {
    createGain:()=>({ connect(){}, gain:{ setValueAtTime(){}, linearRampToValueAtTime(){} } }),
    createBufferSource:()=>({ connect(){}, start(){}, stop(){}, addEventListener(){}, playbackRate:{} }),
  }
  const groups = new Map(), buffers = new Map([['a',{}],['b',{}]])
  function play(start, chokeElapsed) {
    const hit = { ...sample, frames:8000, sampleRate:8000, soundfont:{ start:0, end:1 } }
    hit.layers = [{...hit},{...hit,assetId:'b'}]
    const plan = planSample({ sample:hit, value:{ cut:1 }, duration:4 })
    plan.chokeElapsed = chokeElapsed
    sampleVoice(ctx,{},hit,{ plan, start, buffers, groups })
    return plan
  }
  const first = play(0)
  const session = {plan:{offset:0}, until:.2}
  commitHistory(session, [{played:true, start:0, seconds:0, samplePlan:first}])
  play(0.5)
  const checkpoint = {history:session.history, committed:.7, seconds:.6, tempo:[{cycle:0,seconds:0,cps:.5}]}
  assert.deepEqual(replayPrefix(checkpoint).read(.7,.6), [])
  assert.equal(first.remaining,0.51)
  assert.equal(first.length,0.51)
  assert.deepEqual(first.layers.map(p=>p.remaining),[0.51,0.51])
  const played = { events:[] }
  seedHeld(played,{ origin:0, events:[{ played:true, start:0, samplePlan:first }] },0.6)
  assert.equal(played.events.length,0)
  const partial = play(1,0.004)
  assert.ok(Math.abs(partial.remaining - 0.006) < 1e-8)
})
