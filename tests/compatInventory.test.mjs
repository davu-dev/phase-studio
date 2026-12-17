import test, { after } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest } from './compat/sampleFixtures.mjs'
import assert from 'node:assert/strict'
import { inventory, loadSuite } from './compat/reference.mjs'
import { gate, proof, deviceResults } from './compat/report.mjs'
import { compareCase } from './compat/compare.mjs'

const directory = mkdtempSync(join(tmpdir(),'phase-proof-'))
after(()=>rmSync(directory,{recursive:true,force:true}))
const chrome = {project:'chromium',os:'Android',browser:'Chrome'}
const firefox = {project:'firefox',os:'Windows',browser:'Firefox'}
function capture(c,host=chrome,extra={}) {
  const run = proof(c,{...host,browser:host.browser+' 120.0',revision:'now',reference:'pin',
    physical:true,permission:'granted',device:c.device},[144,60,80],[144,60,80])
  const {expected,...packet} = {...run,...extra}
  const data = JSON.stringify(packet)
  const artifactSha256 = digest(data)
  const path = join(directory,artifactSha256+'.json')
  writeFileSync(path,data)
  return {...packet,expected,path,artifactSha256}
}

test('receiver artifact must exist and agree with its attributed observation', () => {
  const c = {id:'out',fixture:'note',device:'midi',environments:[chrome]}
  const run = capture(c)
  const check = r=>gate([c],[c],{revision:'now',results:[r]}).ready
  assert.equal(check(run),true)
  assert.equal(check({...run,path:run.path+'.missing'}),false)
  const other = capture(c,chrome,{actual:[1]})
  assert.equal(check({...run,path:other.path,artifactSha256:other.artifactSha256}),false)
  writeFileSync(run.path,'{}')
  assert.equal(check(run),false)
})

test('named sessions require matching OS, browser and project, conditional cases require one capable host', () => {
  const {cases} = loadSuite()
  const android = cases.find(c=>c.id==='workflow:session:Android Chrome')
  const check = (c,...results)=>gate([c],[c],{revision:'now',results})
  assert.equal(check(android,capture(android)).ready,true)
  for (const wrong of [firefox,{...chrome,project:'firefox'},{...chrome,browser:'Firefox'},{...chrome,os:'macOS'}])
    assert.equal(check(android,capture(android,wrong)).ready,false)
  const c = cases.find(c=>c.id==='method:midi')
  const unavailable = capture(c,firefox,{status:'unavailable',permission:'unsupported',physical:false,reason:'no API'})
  assert.equal(check(c,unavailable).ready,false)
  const combined = check(c,capture(c),unavailable)
  assert.equal(combined.ready,true)
  assert.deepEqual(combined.unavailable,[c.id])
  assert.equal(check(c,capture(c),capture(c,firefox,{status:'fail'})).ready,false)
})

test('MIDI pitch conversions are local language cases', () => {
  const {cases} = loadSuite()
  for (const name of ['midi2note','midiToFreq']) {
    const conversions = cases.filter(c=>c.binding===name || c.binding==='core:'+name)
    assert.ok(conversions.length>=2)
    assert.ok(conversions.every(c=>!c.device && c.family==='E1'))
  }
  assert.equal(cases.find(c=>c.id==='method:midi').device,'MIDI controller')
})

test('coverage cannot pass by omission', () => {
  const cases = [
    { id: 'silentEffect', fixture: 'rich', tolerance: { audible: true } },
    { id: 'deviceOutput', fixture: 'chord', device: 'midi', environments:[chrome] },
  ]
  const entries = structuredClone(cases)
  const evidence = { revision: 'now', results: cases.map(c => c.device ? capture(c) :
    proof(c, { revision: 'now', os: 'test', browser: 'browser 1', path: 'run.json',
      device: c.device || 'guest', physical: true, permission: 'granted' },
    { pcm: [1, 0] }, { pcm: [1, 0] })) }
  assert.equal(gate(entries, cases, evidence).ready, true)
  entries.push({id:'newAlias'}, {id:'unknownWorkflow'})
  evidence.results[0].actual.pcm.fill(0)
  evidence.results[1].revision = 'old'
  const report = gate(entries, cases, evidence)
  assert.ok(report.missing.includes('newAlias'))
  assert.ok(report.missing.includes('unknownWorkflow'))
  assert.ok(report.failures.includes('silentEffect'))
  assert.ok(report.unverified.includes('deviceOutput'))
  assert.equal(report.ready, false)
})

test('empty, skipped, duplicate, unavailable, stale and simulated proof cannot certify a case', () => {
  const c = {id:'midi', fixture: 'note', device:'midi',environments:[chrome]}
  const run = capture(c)
  const check = (...results) => gate([c], [c], {revision:'now', results})
  assert.equal(check(run).ready, true)
  assert.equal(check(run,run).ready, false)
  assert.equal(gate([],[],{}).ready, false)
  for (const change of [{physical:false}, {permission:'denied'}, {status:'skip'}, {status:'unavailable'},
    {actual:[]}, {revision:'old'}, {path:''}, {stub:true}])
    assert.equal(check({...run,...change}).ready, false)
  const packet = {...run,project:'chromium',reference:'pin'}
  const oracles = new Map([[c.id,[144,60,80]]])
  const verify = report=>check(...deviceResults([report],[c],oracles,'pin','chromium'))
  assert.equal(verify(packet).ready,true)
  assert.equal(verify({...packet,reference:'stale'}).ready,false)
  assert.equal(verify({...packet,simulated:true}).ready,false)
  assert.equal(verify({...packet,expected:[],actual:[]}).ready,false)
  c.fixture = 'changed'
  assert.equal(check(run).ready, false)
})

test('comparison preserves shape, order, types, finite values and non-silent output', () => {
  assert.equal(compareCase({levels:[1]},{levels:[6]},{fields:{levels:5}}).pass,true)
  assert.equal(compareCase({levels:[1]},{levels:[7]},{fields:{levels:5}}).pass,false)
  assert.equal(compareCase([1],[1.01],{absolute:.02}).pass,true)
  for (const [a,b] of [[[],[]],[{},{}],[[1,2],[2,1]],[[1],['1']],[[NaN],[NaN]],[{x:1},{x:1,y:2}]])
    assert.equal(compareCase(a,b).pass,false)
  assert.equal(compareCase({pcm:[0]},{pcm:[0]},{audible:true}).pass,false)
})

test('reviewed surface maps every public entry, including lazy imports and published examples', () => {
  const {reference, cases} = loadSuite()
  const entries = inventory(reference)
  const injected = structuredClone(reference)
  injected.surface.aliases.newAlias = 'cutoff'
  injected.manifest.families.E12.actions.push('unknown')
  const omitted = gate(inventory(injected),cases,{})
  assert.ok(omitted.missing.includes('alias:newAlias'))
  assert.ok(omitted.missing.includes('workflow:E12:unknown'))
  assert.ok(cases.every(c=>!c.device || typeof c.device==='string'))
  assert.equal(entries.length,new Set(entries.map(e=>e.id)).size)
  assert.deepEqual(gate(entries,cases,{}).missing,[])
  assert.equal(gate(entries,cases,{}).ready,false)
  for (const id of ['global:setcps','method:piano','alias:lpf','export:midi:midin','method:midi','sound:gm_trumpet',
    'example:Pattern#markcss:0','tune:swimming','setting:isSyncEnabled','shortcut:Ctrl-Enter','mini:op_weight'])
    assert.ok(entries.some(e=>e.id===id),id)
  for (const c of cases) for (const field of ['id','feature','binding','reference','digest','fixture','setup','prerequisite','expected','tolerance','test','task'])
    assert.ok(c[field], c.id + ' ' + field)
})

for (const [input, before, after] of [
  ['language-inputs.json', '.onTrigger(()=>{},false)', ''],
  ['clock.mjs', "'sd', 120.5", "'sd', 120.6"],
]) {
  test(input+' drift requires review even with untouched independent observations', () => {
    function readFixture(file) {
      const data = readFileSync(new URL('./compat/'+file,import.meta.url))
      if (file!==input) return data
      const text = data.toString()
      assert.ok(text.includes(before))
      return Buffer.from(text.replace(before,after))
    }
    assert.throws(()=>loadSuite({readFixture}),/entriesSha256 changed without inventory review/)
  })
}
