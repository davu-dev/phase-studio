import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digest, lock, markers, reference, song } from './compat/sampleFixtures.mjs'
import { compileScore } from '../src/studio/score.js'
import { sampleEntries, selectSample } from '../src/strudel/sampleRegistry.js'
import { planSample } from '../src/strudel/samplePlayback.js'
import { performanceTrace } from '../src/visual/capture.js'

const hit = { assetId:lock.markerSha256, rootHz:220, targetHz:220, frames:88200, sampleRate:44100 }
const plan = (value, clock, sample = hit) => planSample({ value, sample, duration:1 }, null, clock)
async function query(source, cps = .5) {
  const score = await compileScore(song(source, cps*240))
  return score.events({start:0,end:3840})
}

test('bank and chop change the actual source audio', async () => {
  assert.equal(digest(markers()), lock.markerSha256)
  const expected = reference.drums[3]
  const [entry] = sampleEntries({RolandTR909_bd: Array.from({length:4}, (_,i) =>
    expected.url.replace('01.wav', '0'+(i+1)+'.wav'))}, url => url)
  const [onset] = await query('s("bd*4").bank("RolandTR909")')
  const {s, bank} = onset.value
  const choice = selectSample(entry, s, bank, 0)
  const kick = plan(onset.value, {}, { ...hit, ...choice, assetId:lock.digests[choice.url] })
  assert.equal(kick.assetId, lock.digests[expected.url])
  assert.ok(kick.assetId)
  for (const cps of [.5,.75]) {
    const chopped = await query('s("breaks165").chop(4)',cps)
    const windows = chopped.map(e => plan(e.value).windows[0])
    const order = windows.map(({start}) => reference.windows[0].markerHz[start / 22050])
    assert.deepEqual(order, reference.windows[0].markerHz)
    assert.equal(new Set(order).size,4)
    for (const {event,offset,rate,loop,loopStart,loopEnd} of reference.windows) {
      const p = plan(event)
      assert.deepEqual([p.offset,p.rate,p.loop,p.loopStart,p.loopEnd],[offset,rate,loop,loopStart,loopEnd])
    }
  }
})

test('lowered values control aliases, tempo, nested windows and event gates once', async () => {
  for (const cps of [.5,.75]) {
    for (const [name,pattern] of Object.entries({
      splice:'s("x").splice(4,"3 1 0 2")', slice:'s("x").slice(4,"3 1 0 2")', striate:'s("x").striate(4)',
      scrub:'s("x").scrub("0.7:-2 0.1")', fit:'s("x").fit()', loopAt:'sound("x").loopat(2)',
      nested:'s("x").begin(.25).end(.75).chop(2).fit().rev()', loop:'s("x").loop(1).loopb(.25).loope(.75)',
    })) {
      const events = await query(pattern, cps)
      assert.deepEqual(events.map(e => [e.tick / 3840 / cps, {...e.value,duration:e.durationTicks/3840/cps}]),
        reference.cases.find(c => c.cps === cps && c.name === name).events)
    }
    for (const method of ['loopAtCps','loopatcps']) {
      const [e] = await query('s("x").'+method+'(2,.6)', cps)
      assert.equal(plan(e.value).rate,.6)
    }
  }
  const [e] = await query('sound("x:-1:0.4").dur(.3).legato(.5).stackCut(0).vel(.25).att(.1).dec(.2).sus(.7).rel(.3)')
  assert.equal(e.durationTicks,576)
  assert.deepEqual(e.value,{s:'x',n:-1,gain:.4,duration:.3,clip:.5,scut:0,velocity:.25,attack:.1,decay:.2,sustain:.7,release:.3})
  assert.equal(plan(e.value,{duration:.3}).gate,.3)
  assert.equal(plan({duration:.3}).gate,2)
  assert.equal(plan({release:0}).gate,1)
  assert.equal(plan({loop:0}).gate,1)
  assert.equal(plan({begin:.25,end:.5,clip:1}).gate,1)
  assert.equal(plan({begin:.25,end:.5}).gate,.5)
  assert.equal(plan({unit:'s',speed:-2}).rate,2)
  for (const v of [{speed:0},{begin:1.5},{begin:.8,end:.2}]) assert.equal(plan(v),undefined)
  for (const v of [{speed:NaN},{begin:-1},{end:Infinity}]) assert.throws(()=>plan(v),/sample/i)
})

test('trace preserves the selected variant, note and lowered controls without source URLs', () => {
  const trace = performanceTrace([{slug:'keys'}])
  const value = {s:'keys', bank:'kit', note:'c4', n:-1, begin:.1, end:.75, unit:'c', speed:-.5, cut:0}
  const sample = {...hit, selector:'keys', bank:'kit', index:3, url:'private', revision:'a'.repeat(64)}
  trace.queue({value,sample},0,0)
  trace.advance(1,{})
  const [played] = trace.events()
  assert.deepEqual(played.value,value)
  assert.equal(played.sample.index,3)
  assert.equal(played.sample.assetId,hit.assetId)
  assert.ok(!JSON.stringify(played).includes('private'))
})

test('registered numeric selectors, real variant counts, pitched ties and normalized bank names', async ()=>{
  const [entry] = sampleEntries({hh:['a','b','c','d']},url=>url)
  const selected = [-3.5,-1,0,3,4,5.51].map(n=>selectSample(entry,'hh','',n))
  assert.deepEqual(selected.map(h=>h.index),reference.chosen.map(h=>h.index))
  const [keys] = sampleEntries({keys:{a3:'one',a4:'two'}},url=>url)
  for (const {midi,url,playbackRate} of reference.roots) {
    const choice = selectSample(keys,'keys','',0,midi)
    assert.equal(choice.url,url)
    assert.ok(Math.abs(plan({}, {}, {...hit,...choice}).rate-playbackRate)<1e-8)
  }
  const [numeric] = await query('s(0)')
  const banked = {value:{s:'bd',bank:'RolandTR909'}}
  const map = new Map([['0',hit],['rolandtr909_bd',{...hit,assetId:'banked'}]])
  assert.equal(planSample(numeric,map).assetId,hit.assetId)
  assert.equal(planSample(banked,map).assetId,'banked')
})

test('reverse buffers charge once before allocation, retain source frames and reject over-budget preparation', async ()=>{
  const {preparePlayback} = await import('../src/sampler/voice.js')
  const source = {length:4, numberOfChannels:1, sampleRate:44100, getChannelData:()=>input}
  const input = Float32Array.of(1,2,3,4)
  const output = new Float32Array(4)
  let charges = 0, allocations = 0
  const ctx = {createBuffer:()=>{ allocations++; return {getChannelData:()=>output} }}
  const reverse = plan({speed:-1})
  assert.throws(()=>preparePlayback(ctx, source, hit, reverse, ()=>{ throw Error('budget') }),/budget/)
  assert.equal(allocations,0)
  for(let i=0;i<4;i++) preparePlayback(ctx,source,hit,reverse,()=>charges++)
  assert.equal(allocations,1)
  assert.equal(charges,1)
  assert.deepEqual([...output],[4,3,2,1])
  assert.deepEqual([...input],[1,2,3,4])
})

test('seek inspects only completed placements overlapping a held sample cut group', async ()=>{
  const score = await compileScore({
    mode:'arrange',bpm:120,patterns:[
      {id:'p',kind:'code',name:'x',source:'s("x").cut(0)'},
      // All layers share the same query. Only this earlier placement's
      // offset reaches the throwing second cycle.
      {id:'unrelated',kind:'code',name:'before',source:'s("<~ x>").withValue(()=>{throw Error("prior unrelated clip")})'},
    ], clips:[
      {id:'a',patternId:'p',trackId:'t',start:3840,length:3840,offset:0},
      {id:'b',patternId:'p',trackId:'u',start:4800,length:240,offset:0},
      {id:'c',patternId:'unrelated',trackId:'u',start:0,length:3840,offset:3840},
    ],
  },undefined,{registry:new Set(['x'])})
  const resumed = score.events({start:5280,end:5300},true)
  assert.deepEqual(resumed.map(e=>[e.clipId,e.elapsed,!!e.chokeOnly]),[['a',.75,false],['b',.25,true]])
  assert.throws(()=>score.events({start:0,end:10},true))
})
