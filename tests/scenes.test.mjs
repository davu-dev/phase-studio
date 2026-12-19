import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProject, uid } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { exportProjectV2, restoreProjectV2, upgradeStudio, scoreInput } from '../src/studio/song.js'
import { playback, scheduleWindow } from '../src/studio/transport.js'
import { compileScore } from '../src/studio/score.js'
import { appendTick, scenePerformance, sectionScenes } from '../src/arrange/scenes.js'
import { nightTransit } from '../src/workspace/nightTransit.js'
import { newClip } from '../src/arrange/placements.js'

const project=createProject('Set')
const base=upgradeStudio({projects:[project],current:project.id},uid).projects[0]
const patternId=base.patterns[0].id
const trackId=base.tracks[0].id
const clip=newClip('original',patternId,trackId,960,3200)
const scene={id:'intro',name:'Intro',slots:[{trackId,clipId:clip.id}]}
const second={id:'verse',name:'Verse',slots:[{trackId,patternId}]}
const maps={tempoMap:[{tick:0,bpm:120},{tick:2880,bpm:60}],
  meterMap:[{tick:0,numerator:3,denominator:4},{tick:2880,numerator:5,denominator:8}]}
const folders=[{id:'folder',name:'Keys',collapsed:true}]
const edit=(type,payload)=>({type,targetId:base.id,payload})
const apply=(song,...edits)=>applyBatch(song,{projectId:song.id,revision:song.revision,edits})
const song=apply(base,
  {type:'code',targetId:patternId,payload:{source:'note("c4 e4 g4 b4")'}},
  edit('mode',{mode:'arrange'}),edit('add',{clip}),edit('conductor',maps),
  edit('folders',{folders,assignments:[{trackId,folderId:'folder'}]}),edit('scenes',{scenes:[scene,second]}))

test('backups remap folder, scene track, pattern and clip references and retain maps',()=>{
  const copy=restoreProjectV2(exportProjectV2(song),uid)
  assert.notEqual(copy.folders[0].id,'folder')
  assert.notEqual(copy.scenes[0].id,'intro')
  assert.equal(copy.tracks[0].folderId,copy.folders[0].id)
  assert.deepEqual(copy.scenes.map(s=>s.slots[0]),[
    {trackId:copy.tracks[0].id,clipId:copy.clips[0].id},
    {trackId:copy.tracks[0].id,patternId:copy.patterns[0].id}])
  assert.deepEqual(copy.tempoMap,maps.tempoMap)
  assert.deepEqual(copy.meterMap,maps.meterMap)
  const ungroup=apply(song,edit('folders',{folders:[]}))
  assert.deepEqual(ungroup.tracks,base.tracks)
  assert.equal(song.tracks[0].folderId,'folder')
  assert.throws(()=>apply(song,edit('folders',{folders,assignments:[{trackId,folderId:'unknown'}]})))
  assert.throws(()=>apply(song,edit('scenes',{scenes:[{...scene,slots:[...scene.slots,...second.slots]}]})))
  assert.throws(()=>apply(song,{type:'remove',targetId:clip.id}),/scene/)
  assert.equal(apply(song,edit('conductor',{tempoMap:[],meterMap:[]})).tempoMap,undefined)
})

test('queued switches use the first uncommitted bar, including meter changes and lookahead',async()=>{
  assert.equal(appendTick(song),5280)
  const perf=scenePerformance(song,'intro','bar',0)
  const score=await compileScore(scoreInput(perf.song))
  const plan=playback(perf.song,score.bpm,{from:0,recording:true})
  const read=(from,until)=>perf.windows(from,until).flatMap(w=>scheduleWindow(plan,w,score.events(w.range)))
  assert.deepEqual(read(0,1200).map(e=>e.start),[0,.5])
  perf.queue('verse')
  assert.equal(perf.status(500).at,2880)
  const events=read(1200,3200)
  assert.deepEqual(events.map(e=>[e.start,e.duration,e.value.note]),[[1,.5,'g4'],[1.5,1,'c4']])
  assert.equal(perf.status(2880).active,'verse')
  perf.queue('intro')
  read(3200,5500)
  const take=apply(song,...perf.capture(4500,uid))
  assert.deepEqual(take.clips.slice(1).map(c=>[c.start,c.length]),[[0,2880],[2880,2400]])
  assert.equal(take.clips[0].id,'original')
  assert.equal(song.clips.length,1)
  assert.equal(perf.status(5290).active,'intro')
})

test('beat launches restart WAV clips at their source frame and preserve local offsets',async()=>{
  const wav={id:'wav',frames:48000,sampleRate:48000}
  const source={id:clip.id,trackId,start:1200,offset:320,length:3840,assetId:wav.id}
  const perf=scenePerformance({...song,clips:[source],scenes:[scene],assets:[wav]},'intro','beat',2880)
  const score=await compileScore(scoreInput(perf.song))
  const plan=playback(perf.song,score.bpm,{from:2880,recording:true})
  const hits=perf.windows(0,960).flatMap(w=>scheduleWindow(plan,w,score.events(w.range)))
  assert.deepEqual(hits.map(e=>[e.start,e.sourceFrame,e.duration,e.launchStart]),
    [[0,320,.5,2880],[.5,320,.5,3360]])
  assert.deepEqual(perf.capture(3600,uid).map(e=>e.payload.clip.offset),[320,320])
})

test('multi-bar launches cross changes in time signature and keep a complete final loop',()=>{
  const perf=scenePerformance(song,'verse','2 bars',0)
  perf.windows(0,2900)
  perf.queue('intro')
  assert.equal(perf.status(2900).at,5280)
  perf.windows(2900,5550)
  const edits=perf.capture(5300,uid)
  assert.deepEqual(edits.map(e=>e.payload.clip.length),[5280,3200])
})

test('Night Transit sections launch notes and WAVs without locking the original clips', async () => {
  const { song } = await nightTransit()
  const sections = sectionScenes(song)
  assert.deepEqual(sections.map(s => [s.name, s.slots.length]), [
    ['Intro', 3], ['Verse', 5], ['Lift', 6], ['Outro', 5],
  ])
  const perf = scenePerformance({ ...song, scenes:sections }, sections[0].id, '4 bars', 0)
  const score = await compileScore(scoreInput(perf.song))
  const bar = 3840
  for (const [i, section] of sections.entries()) {
    perf.queue(section.id)
    const [window] = perf.windows(i * bar * 4, (i + 1) * bar * 4)
    assert.equal(perf.status(window.range.start).active, section.id)
    const audio = score.events(window.range).filter(e => e.sourceFrame != null)
    assert.equal(audio.length, i === 1 || i === 2 ? 2 : 1)
    assert.ok(audio.every(e => e.tick === window.range.start))
  }
  const edits = perf.capture(15 * bar, uid)
  assert.equal(edits.length, 19)
  const result = apply(song, ...edits)
  assert.equal(result.clips.length, song.clips.length + 19)
  assert.equal(song.scenes?.length ?? 0, 0)
  const first = sections[0].slots[0].clipId
  const removed = apply(song, { type:'remove', targetId:first })
  assert.ok(!removed.clips.some(c => c.id === first))
})

test('Section hints skip muted and frozen material, choose the newest overlap and defer to saved scenes', () => {
  const hit = { ...clip, start:0 }
  const into = { ...hit, id:'late', start:400 }
  const markers = [{ name:'Solo', id:'a', tick:480 }, { name:'INTRO', id:'b', tick:0 }]
  const data = { ...song, clips:[hit, into], markers }
  const [solo] = sectionScenes(data)
  assert.equal(sectionScenes(data).length, 1)
  assert.equal(solo.slots[0].clipId, into.id)
  assert.equal(sectionScenes({ ...data, clips:[hit, { ...into, muted:true }] })[0].slots[0].clipId, hit.id)
  assert.deepEqual(sectionScenes({ ...data, clips:[hit, { ...into, frozenPrint:true }] }), [])
})
