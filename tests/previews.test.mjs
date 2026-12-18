import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { upgradeStudio, withStarter, uid } from '../src/project.js'
import { arrangeParts } from '../src/arrange/placements.js'
import { applyBatch } from '../src/studio/edits.js'
import { readablePhrases, previewKey, performanceMarks, staticMarks } from '../src/arrange/previews.js'
import { performanceTrace } from '../src/visual/capture.js'
import { outputTime } from '../src/platform/outputTime.js'
import { pitch } from '../src/visual/code.js'

const original=upgradeStudio(withStarter(),uid).projects[0]
const song=applyBatch(original,{projectId:original.id,revision:0,edits:arrangeParts(original)})
test('Language maps all five clips and all four bars from actual performance events', async()=>{
  const score=await compileScore(scoreInput(song))
  const events=score.events({start:0,end:15360},false)
  const trace=performanceTrace(song.patches)
  for(const e of events) trace.queue(e,e.tick,0)
  trace.advance(15360,{})
  const marks=performanceMarks(song.clips,{mode:'arrange',events:trace.events(),pass:0})
  assert.equal(marks.size,5)
  assert.equal([...marks.values()].flat().length,217)
  for(const c of song.clips) {
    const expected=events.filter(e=>e.clipId===c.id)
    assert.deepEqual(marks.get(c.id).map(m=>[m.tick,m.midi,m.sound]),
      expected.map(e=>[e.tick-c.start,e.value.note==null?undefined:pitch(e.value.note),e.value.s??e.value.sound??'hit']))
  }
})
test('static previews honor offsets and clock modes, preserve code, and never execute it',()=>{
  const pattern={...song.patterns[0],source:'s("bd ~ hh ~")'}
  const doc={...song,patterns:[pattern,{...song.patterns[1],source:'globalThis.phasePreviewRan=true; s("hh")'}]}
  const phrases=readablePhrases(doc)
  assert.equal(globalThis.phasePreviewRan,undefined)
  assert.equal(phrases.size,1)
  const p=phrases.get(pattern.id)
  const clip={...song.clips[0],start:960,offset:960,length:3840}
  for(const [clock,expected] of [['local',[[960,'hh'],[2880,'bd']]],['song',[[0,'hh'],[1920,'bd']]]])
    assert.deepEqual(staticMarks({...clip,clock},p).map(m=>[m.tick,m.sound]),expected)
  const key=previewKey(doc)
  pattern.source+=' '
  assert.notEqual(previewKey(doc),key)
  assert.deepEqual(performanceMarks([clip],{mode:'arrange',pass:1,
    events:[0,1].map(pass=>({clipId:clip.id,pass,tick:1000+pass,durationTicks:20,value:{s:'bd'}}))}).get(clip.id).map(m=>m.tick),[41])
})
test('output clock projects fresh device timestamps and rejects missing, stale and suspended readings',()=>{
  const ctx={state:'running',currentTime:8,outputLatency:.2}
  assert.equal(outputTime(ctx,2000),7.8)
  ctx.getOutputTimestamp=()=>({contextTime:7.7,performanceTime:1900})
  assert.equal(outputTime(ctx,2000),7.8)
  ctx.getOutputTimestamp=()=>({contextTime:7.2,performanceTime:1000})
  assert.equal(outputTime(ctx,2000),7.8)
  ctx.getOutputTimestamp=()=>{throw Error('device removed')}
  assert.equal(outputTime(ctx,2000),7.8)
  ctx.state='suspended'
  assert.equal(outputTime(ctx),8)
})
