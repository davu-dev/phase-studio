import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatsIn } from '../src/studio/metronome.js'
import { playback } from '../src/studio/transport.js'

test('monitor beats follow meter, tempo, seeks and partial loop wraps with no double clicks', () => {
  const song = {
    mode:'arrange', clips:[{start:0,length:5760}],
    meterMap:[{tick:0,numerator:3,denominator:4},{tick:2880,numerator:5,denominator:8}],
    tempoMap:[{tick:0,bpm:120},{tick:2880,bpm:60}],
  }
  const plan=playback(song,120,{from:480})
  const beats=beatsIn(plan,0,2.25)
  assert.deepEqual(beats.map(b=>b.at),[.25,.75,1.25,1.75])
  assert.deepEqual(beats.map(b=>b.accent),[false,false,true,false])
  assert.deepEqual([...beatsIn(plan,0,1.25),...beatsIn(plan,1.25,2.25)],beats)
  const loop=playback(song,120,{loop:{start:480,end:1920}})
  assert.deepEqual(beatsIn(loop,0,2.1).map(b=>b.at),[.25,1,1.75])
})

test('Live metronome uses the performance tempo after a clock change', () => {
  const plan={dynamic:true,offset:1,tempoHistory:[
    {cycle:0,seconds:0,cps:.5}, {cycle:1,seconds:2,cps:.25},
  ]}
  assert.deepEqual(beatsIn(plan,0,2.1),[
    {at:0,accent:false},{at:.5,accent:false},{at:1,accent:true},{at:2,accent:false},
  ])
})
