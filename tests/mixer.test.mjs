import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uid, withStarter, upgradeStudio, exportProject, restoreLive } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'

const fixture = () => upgradeStudio(withStarter(), uid).projects[0]
const edit = (song, ...edits) => applyBatch(song, { projectId: song.id, revision: song.revision, edits })
const mix = (track, payload) => ({ type: 'mix', targetId: track.id, payload })

test('shared sends and key references survive backup, ID remap and source deletion', () => {
  const song = fixture()
  const [key, pad] = song.tracks
  const settings = { reverbSend: .3, delaySend: .2, duckDepth: .8, duckFrom: key.id, busFrom: key.id }
  const mixed = edit(song, mix(pad, settings))
  assert.deepEqual(mixed.tracks[1], { ...pad, ...settings })
  const copy = restoreLive(exportProject(mixed))
  assert.notEqual(copy.tracks[0].id, key.id)
  assert.equal(copy.tracks[1].duckFrom, copy.tracks[0].id)
  assert.equal(copy.tracks[1].busFrom, copy.tracks[0].id)
  assert.equal(copy.tracks[1].delaySend, .2)
  const removed = edit(mixed, { type: 'remove', targetId: song.patterns[0].id })
  assert.equal(removed.tracks[0].duckFrom, null)
  assert.equal(removed.tracks[0].busFrom, null)
  assert.equal(removed.tracks[0].reverbSend, .3)
  assert.ok(!song.tracks.some(t => 'duckFrom' in t || 'reverbSend' in t || 'busFrom' in t))
})

test('reject invalid send levels, dangling keys, self-ducking and bus feedback', () => {
  const song = fixture()
  const [a,b] = song.tracks
  for (const payload of [{reverbSend:1.01}, {delaySend:-1}, {duckDepth:NaN}, {duckFrom:a.id},
    {duckFrom:'missing'}, {busFrom:song.patterns[0].id}, {busFrom:a.id}]) {
    assert.throws(() => edit(song, mix(a,payload)))
  }
  assert.throws(() => edit(song, mix(a,{busFrom:b.id}), mix(b,{busFrom:a.id})), /cycle/i)
})

test('FX lanes update atomically, follow song ticks across wrap and survive a project backup', async () => {
  const { fxReader } = await import('../src/mix/automation.js')
  const song = fixture()
  const track = song.tracks[0]
  const points = [{ tick:0, value:200, curve:'hold' },{ tick:960, value:900, curve:'linear' }]
  const change = (points, parameter='cutoff') => ({ type:'strudelFx',targetId:track.id,payload:{id:uid(),parameter,points} })
  const mixed = edit(song,change(points))
  assert.equal(song.lanes.length,0)
  const copy = restoreLive(exportProject(mixed))
  const read = fxReader(copy.lanes)
  const value = {cutoff:1800,room:.2}
  const sample = tick => read(copy.tracks[0].id,tick,value).cutoff
  assert.deepEqual([0, 480, 960, 1440, 0].map(sample),[200,550,900,900,200])
  assert.equal(value.cutoff,1800)
  assert.equal(read(copy.tracks[1].id,0,value),value)
  for (const bad of [[points[1]],points.slice().reverse(),[{...points[0],value:30000}], [{...points[0],curve:'bezier'}]])
    assert.throws(()=>edit(song,change(bad)))
  assert.throws(()=>edit(song,change(points,'room')))
  assert.throws(()=>edit(song,change(points,'velocity')))
  assert.equal(edit(mixed,change(points.slice(0,1))).lanes.length,1)
  assert.deepEqual(edit(mixed,change([])).lanes,[])
})

test('shared orbit changes affect matching files, including a later same-time voice, and stay local to the mix', async () => {
  const { orbitGroup } = await import('../src/mix/orbits.js')
  const group = orbitGroup()
  const hits = []
  const member = name => ({duck:(...args)=>hits.push([name,...args]), disconnect(){}})
  const a = member('a'), b = member('b')
  group.join(0, a)
  group.duck(0,1,0,.3,.9)
  group.join(1,member('other'))
  group.join(0,b)
  group.leave(a)
  group.duck('0',2,0,.2,.5)
  orbitGroup().duck(0,2,0,.1,.1)
  assert.deepEqual(hits,[['a',1,0,.3,.9], ['b',1,0,.3,.9], ['b',2,0,.2,.5]])
})

test('group routing, channel processing and master settings survive ID remapping and ungroup cleanly',()=>{
  const song=fixture()
  const track=song.tracks[0]
  const routed=edit(song,{type:'createGroup',targetId:song.id,payload:{name:'Keys',id:'keys'}},
    {type:'route',targetId:track.id,payload:{outputId:'keys'}},
    {type:'outputMix',targetId:'keys',payload:{volume:.6}},
    {type:'outputMix',targetId:'master',payload:{trim:-3}},
    mix(track,{pan:.5,width:1.2,compression:.8,eqHz:1200,eqGain:-3,duckMode:'trigger',vocal:true,deEss:.7}))
  const copy=restoreLive(exportProject(routed))
  assert.equal(copy.tracks[0].outputId,copy.buses[0].id)
  assert.equal(copy.tracks[0].pan,.5)
  assert.equal(copy.master.trim,-3)
  assert.equal(copy.buses[0].volume,.6)
  assert.equal(edit(copy,{type:'removeGroup',targetId:copy.buses[0].id}).tracks[0].outputId,'master')
  for(const settings of [{deEss:2},{trim:25},{pan:1.2},{duckMode:'unsupported'},{eqGain:-19}])
    assert.throws(()=>edit(song,mix(track,settings)))
})

test('continuous mixer automation splits seeks and wraps and follows changing Live tempo',async()=>{
  const {automationWindows,scheduleLane}=await import('../src/mix/strip.js')
  const {playback}=await import('../src/studio/transport.js')
  const plan=playback({mode:'arrange',clips:[{start:0,length:3840}]},120,{from:1440,loop:{start:960,end:1920}})
  const windows=automationWindows(plan,0,960)
  assert.deepEqual(windows.map(w=>[w.start,w.end]),[[1440,1920],[960,1440]])
  const result=[],log=(value,time)=>result.push([value,time])
  scheduleLane({setValueAtTime:log,linearRampToValueAtTime:log},[{tick:0,value:0,curve:'hold'},{tick:1920,value:1,curve:'linear'}],windows,1)
  assert.deepEqual(result,[[.75,1],[1,1.25],[.5,1.25],[.75,1.5]])
  const live=automationWindows({dynamic:true,offset:1,tempoHistory:[{cycle:0,seconds:0,cps:.5},{cycle:1,seconds:2,cps:1}]},0,2)
  assert.deepEqual(live.map(w=>[w.start,w.end]),[[1920,3840],[3840,7680]])
})
