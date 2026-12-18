import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkConductor, gridFor } from '../src/studio/conductor.js'
import { playback, renderPlan, handoff, scheduleWindow } from '../src/studio/transport.js'
import { automationWindows } from '../src/mix/strip.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { exportScore } from '../src/visual/exportScore.js'

const song = {
  mode:'arrange', bpm:140,
  tempoMap:[{tick:0,bpm:120},{tick:960,bpm:60},{tick:2880,bpm:240}],
  meterMap:[{tick:0,numerator:3,denominator:4},{tick:2880,numerator:5,denominator:8}],
  patterns:[{id:'source',name:'Bass',homeTrackId:'t',kind:'code',source:'setcpm(20)\nnote("c2 d2 e2 f2")'}],
  clips:[{id:'c',patternId:'source',trackId:'t',start:0,offset:0,length:7680,clock:'local'}],
  tracks:[], patches:[], instruments:[], assets:[],
}

test('tempo segments and pickup bars invert exactly and invalid points are rejected',()=>{
  checkConductor(song)
  const grid = gridFor(song)
  for (const tick of [0,15,959,960,961,2345,2880,5280,9200,20000]) {
    const {bar,beat,subtick} = grid.position(tick)
    assert.equal(grid.tick(bar,beat,subtick),tick)
    assert.equal(grid.ticks(grid.seconds(tick)),tick)
  }
  assert.equal(grid.nextBeat(2890),3360)
  assert.equal(grid.nextBar(2890),5280)
  assert.equal(grid.advance(480,2.5),3840)
  const pickup = gridFor({...song,meterMap:[song.meterMap[0],{...song.meterMap[1],tick:1100}]})
  assert.equal(pickup.nextBeat(1099),1100)
  assert.equal(pickup.tick(2),1100)
  for (const bad of [
    {tempoMap:[{tick:3,bpm:110}]},{tempoMap:[{tick:0,bpm:320.1}]},
    {tempoMap:[...song.tempoMap,{tick:2880,bpm:40}]},
    {meterMap:[{tick:0,numerator:4,denominator:3}]},
    {meterMap:[{tick:0,numerator:1.5,denominator:8}]},
  ]) assert.throws(()=>checkConductor(bad))
})

test('Arrange integrates onsets, gates and seeks while Live retains its own clock',async()=>{
  const input = scoreInput(song)
  const score = await compileScore(input)
  assert.equal(score.bpm,120)
  const plan = renderPlan(song,score.bpm,{start:0,end:3840})
  assert.equal(plan.frames,Math.round(2.75*44100))
  const [window] = plan.windows(0,3840)
  const events = scheduleWindow(plan,window,score.events(window.range))
  assert.deepEqual(events.map(e=>e.start),[0,.5,1.5,2.5])
  assert.deepEqual(events.map(e=>e.duration),[.5,1,1,.25])
  assert.deepEqual(events.map(e=>e.cps),[.5,.25,.25,1])
  const held = await compileScore({...input,patterns:[{...input.patterns[0],source:'note("c3")'}]})
  const [note] = held.events({start:1920,end:2000},true)
  assert.equal(note.elapsed,1.5)
  const [cs] = scheduleWindow(plan,window,[{...note,csound:{},gate:2}])
  assert.equal(cs.gate * cs.cps - cs.elapsed,1.25)
  assert.equal(renderPlan(song,score.bpm,{start:1920,end:3840}).seconds,1.25)
  const live = scoreInput({...song,mode:'live'})
  assert.equal(live.tempoMap,undefined)
  assert.equal((await compileScore(live)).bpm,80)
  await assert.rejects(exportScore(song,{start:0,end:2000}),/single-tempo/)
})

test('loop passes, replacement boundaries and automation share elapsed output time',()=>{
  const plan = playback(song,140,{from:1920,loop:{start:480,end:3840}})
  for (const tick of [0,800,1920,1921,3200,5280,12480,4000000])
    assert.equal(plan.ticksAt(plan.secondsAt(tick)),tick)
  assert.equal(plan.secondsAt(1920),1.25)
  assert.equal(plan.secondsAt(5280),3.75)
  assert.equal(plan.tickAt(5280),480)
  const spans = automationWindows(plan,0,5280)
  assert.deepEqual(spans.map(s=>[s.start,s.end,s.seconds(s.end)]),
    [[1920,2880,1],[2880,3840,1.25],[480,960,1.5],[960,2880,3.5],[2880,3840,3.75]])
  assert.deepEqual(handoff({plan,origin:10,until:4000},1.27,.2),{from:960,time:11.5})
  const [window] = plan.windows(1920,5280)
  const [event] = scheduleWindow(plan,window,[{tick:480,clipId:'c',durationTicks:4096}])
  assert.equal(event.start,1.25)
  assert.equal(event.duration,2.5)
  assert.equal(event.gateLimit,2.5)
})
