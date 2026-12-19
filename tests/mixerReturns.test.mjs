import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createAudioProject,exportProject,restoreLive} from '../src/project.js'
import {applyBatch} from '../src/studio/edits.js'
import {peakProbe} from '../src/mix/strip.js'

test('shared return settings are bounded, independent and portable',()=>{
  const song=createAudioProject('Returns')
  const mix=payload=>applyBatch(song,{projectId:song.id,revision:0,
    edits:[{type:'outputMix',targetId:'master',payload}]})
  const settings={reverbReturn:{volume:.6,eqGain:-4,pan:.22},delayReturn:{muted:true,compression:.35}}
  const copy=restoreLive(exportProject(mix(settings)))
  assert.deepEqual(copy.master,{id:'master',...settings})
  assert.deepEqual(song.master,{id:'master'})
  for(const row of [null,[],{volume:-.1},{pan:Infinity},{volume:1.1},{muted:3},{outputId:'master'}])
    assert.throws(()=>mix({delayReturn:row}))
})

test('stereo peak probes preserve the combined reading for existing inspectors',()=>{
  let side=0
  const ctx={createChannelSplitter:()=>({connect(){}}),createAnalyser(){
    const peak=side++ ? .25 : -.75
    return {getFloatTimeDomainData:data=>data.fill(peak)}
  }}
  const read=peakProbe(ctx,{connect(){}})
  assert.equal(read(0),.75)
  assert.equal(read(1),.25)
  assert.equal(read(),.75)
})
