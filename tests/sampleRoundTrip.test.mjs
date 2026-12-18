import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { createProject, upgradeStudio, uid, restoreLive, exportProjectV2 } from '../src/project.js'
import { encodeStereo } from '../src/engine-encoding.js'
import { sha256, ingestWav } from '../src/platform/media.js'
import { createStore } from '../src/platform/store.js'
import { memoryStore } from './helpers/memoryStore.mjs'
import { autosave } from '../src/platform/autosave.js'
import * as bundle from '../src/studio/bundle.js'
import { readPhrase, printPhrase } from '../src/visual/code.js'
import { capture, performanceTrace } from '../src/visual/capture.js'
import { exportPlayed, exportScore } from '../src/visual/exportScore.js'
import { compileScore } from '../src/studio/score.js'

const url = 'https://sounds.test/strudel.json'
const decode = () => ({length:16, numberOfChannels:2, sampleRate:44100, getChannelData:() => new Float32Array(16)})
const audio = async n => {
  const left = Float32Array.from({length:16}, (_,i) => i ? n / 4096 : 1)
  return new Uint8Array(await encodeStereo({ left,right:left,rate:44100,format:'wav' },()=>{}).arrayBuffer())
}
const unzip = async blob => unzipSync(new Uint8Array(await blob.arrayBuffer()))
async function fixture(size = 2) {
  const p = createProject('Round trip')
  const song = upgradeStudio({ current:p.id,projects:[p] },uid).projects[0]
  const map = { Kit_bd:Array.from({length:size}, (_,i) => i+'.wav'), keys:{ a3:'0.wav',a4:'1.wav' } }
  const host = createSampleHost({ decode, ask:()=>true, fetch:async path => path === url
    ? Response.json(map) : new Response(await audio(parseInt(path.split('/').at(-1))+1)) })
  const run = host.begin(song)
  await run.registerSamples(url,'https://sounds.test/audio/')
  const hit = await run.resolveSample('bd','Kit',-1)
  await run.resolveSample('keys','',0,68)
  if (size > 2) for (let i=0;i<size-1;i++) await run.resolveSample('bd','Kit',i)
  run.commit()
  const { sampleLocks, bytes } = host.snapshot()
  song.sampleLocks = sampleLocks
  return { song, hit, bytes, read:id=>bytes.get(id) }
}

test('offline restore plays the same variant', async () => {
  const original = await fixture()
  const { song, read, hit } = original
  song.sampleLocks.confirmed = [hit.digest]
  const blob = await bundle.packSong(song,read)
  const restored = await bundle.unpackSong(blob)
  const restoreRequests = []
  const remote = createSampleHost({ decode,ask:()=>true,fetch:async path => {
    restoreRequests.push(path)
    return new Response(await audio(17))
  } })
  const run = remote.begin(restored.song, { readAsset:async id => {
    const b = restored.assets.find(({asset}) => asset.id === id)?.bytes
    return b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b
  } })
  await run.setup()
  restored.hit = await run.resolveSample('bd','Kit',3)
  assert.equal(restored.hit.digest, original.hit.digest)
  assert.equal(restored.hit.url,'https://sounds.test/audio/1.wav')
  assert.equal((await run.resolveSample('keys','',0,68)).rootHz,440)
  const missing = remote.begin(restored.song, { readAsset:()=>undefined })
  await missing.setup()
  await assert.rejects(missing.resolveSample('bd','Kit',1), /relink/i)
  assert.equal(missing.buffers.size,0)
  assert.deepEqual(restoreRequests, [])
  assert.throws(() => restoreLive(exportProjectV2(song)),/bundle/i)
  const entries = await unzip(blob)
  for (const mutate of [
    p=>p.sources[0].map.Kit_bd.reverse(), p=>p.hits[0].index=0, p=>p.hits[0].attribution='forged',
    p=>p.registrations[0].base='https://injected.test/', p=>p.hits[0].rootHz=440,
  ]) {
    const changed = structuredClone(entries)
    const project = JSON.parse(new TextDecoder().decode(changed['project.json']))
    mutate(project.project.sampleLocks)
    changed['project.json'] = strToU8(JSON.stringify(project))
    const manifest = JSON.parse(new TextDecoder().decode(changed['manifest.json']))
    manifest.project = await sha256(changed['project.json'])
    changed['manifest.json'] = strToU8(JSON.stringify(manifest))
    await assert.rejects(bundle.unpackSong(new Blob([zipSync(changed)])))
  }
})

test('unknown rights omit even shared WAV bytes, relink accepts only the digest', async () => {
  const { song, read, hit } = await fixture()
  const { sampleDependencies, relink } = await import('../src/sampler/dependencies.js')
  const restrictedPack = {id:url}
  const restricted = sampleDependencies(song)
  assert.deepEqual(restricted.external, [restrictedPack.id])
  song.assets.push((await ingestWav(read(hit.digest),'shared.wav')).asset)
  const blob = await bundle.packSong(song,read)
  assert.equal(Object.keys(await unzip(blob)).length,2)
  const recovery = await bundle.recoverSong(song,read)
  assert.equal(Object.keys(await unzip(recovery.blob)).length,2)
  assert.match(recovery.omissions.join(' '),/redistribution/i)
  const { song:copy } = await bundle.unpackSong(blob)
  assert.deepEqual(sampleDependencies(copy).missing,[hit.digest])
  await assert.rejects(relink(copy,hit.digest,await audio(9)),/match|checksum/i)
  const edit = await relink(copy,hit.digest,read(hit.digest))
  assert.deepEqual(edit.payload.detached,[])
  assert.deepEqual(copy.sampleLocks.detached,[hit.digest])
})

test('multipart restore accepts any order, rejects duplicate, missing or damaged parts', async () => {
  const {song,bytes,read} = await fixture(1023)
  song.sampleLocks.confirmed = [...bytes.keys()]
  const parts = await bundle.planBundle(song)
  assert.equal(parts.length,2)
  const [a,b] = await Promise.all(parts.map(part=>part.pack(read)))
  assert.equal((await bundle.unpackSong([b,a])).assets.length,1023)
  await assert.rejects(bundle.unpackSong([a]))
  await assert.rejects(bundle.unpackSong([a,a]))
  const damaged = await unzip(b)
  damaged[Object.keys(damaged).find(name=>name.startsWith('samples/'))][44] ^= 1
  await assert.rejects(bundle.unpackSong([a,new Blob([zipSync(damaged)])]),/checksum/i)
})

test('failed pin saves retain pending bytes, checkpoint restore verifies the same original', async () => {
  const {song,hit,read} = await fixture()
  const db = memoryStore(), store = createStore(db)
  const other = createProject('New')
  const initial = await store.start(()=>({current:other.id,projects:[other]}))
  const studio = {...initial.studio,current:song.id,projects:[...initial.studio.projects,song]}
  let status
  const queue = autosave(store,initial, report=>status=report)
  db.interrupt()
  queue.stage(studio,[],false,false,[{asset:{id:hit.digest},bytes:new Blob([read(hit.digest)])}])
  await queue.flush()
  assert.ok(status.error)
  assert.deepEqual(await queue.readAsset(hit.digest),read(hit.digest))
  queue.stage(studio,[],true)
  await queue.flush()
  assert.ok(status.saved)
  assert.deepEqual(await store.readAsset(hit.digest),read(hit.digest))
  await db.write(tx=>tx.remove('assets',hit.digest))
  await assert.rejects(store.restore(song.id,song.revision),/relink|missing/i)
})

test('safe visual code preserves only registered samples, bank, pitch, controls and captured identity', async () => {
  const {song,hit} = await fixture()
  for (const [code,n,midi] of [
    ['s("bd:-1").bank("Kit").begin(0.25).end(0.75).speed(-1).cut(0)',-1],
    ['n("1 3").s("bd").bank("Kit")',1],
    ['note("a4").s("keys:rim").loop(1).loopBegin(0.1).release(0)', 'rim',69],
  ]) {
    const parsed = readPhrase(code,[],song)
    assert.ok(parsed.ok,parsed.reason)
    assert.equal(parsed.phrase.events[0].sample.n,n)
    assert.equal(parsed.phrase.events[0].midi,midi)
    assert.deepEqual(readPhrase(printPhrase(parsed.phrase),[],song),parsed)
  }
  const value = {s:'bd',bank:'Kit',n:-1,speed:-1,begin:.25,end:.75,cut:0,clip:.5,release:0}
  const trace = performanceTrace()
  trace.queue({trackId:'t',tick:0,durationTicks:960,value,sample:hit},0,0)
  trace.advance(1,{t:1})
  const phrase = capture(trace.events(),{start:0,end:3840},[],song)
  assert.equal(phrase.events[0].sample.clip,1)
  assert.equal(phrase.events[0].velocity,.8)
  const score = await compileScore({mode:'live',bpm:120,patterns:[{id:'x',kind:'drums',phrase}]})
  assert.deepEqual(score.events({start:0,end:3840})[0].value,{...value,clip:1,gain:.8})
  song.patterns[0].source = printPhrase(phrase)
  for (const report of [await exportScore(song,{start:0,end:3840}),
    await exportPlayed({events:trace.events(),bpm:120},{pass:0,start:0,end:3840},song)]) {
    assert.equal(report.count,1)
    assert.match(report.code,/samples\(/)
    assert.match(report.code,/1\.wav/)
    assert.match(report.code,/speed: -1/)
    assert.match(report.code,/bank: 'Kit'/)
  }
  const event = trace.events()[0]
  event.sample.assetId = 'e'.repeat(64)
  assert.throws(()=>capture([event],{start:0,end:3840},[],song),/changed|pin/i)
  assert.throws(()=>printPhrase({...phrase,events:[{...phrase.events[0],sample:{version:1,bank:"x');run()"}}]}))
})

test('unsupported or unpinned variants and system speech are disclosed before download', async()=>{
  const {song,hit} = await fixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  song.sampleLocks.confirmed = [hit.digest]
  song.patterns[0].source = "s('bd:0').bank('Kit')"
  assert.match(sampleDependencies(song).external.join(', '),/kit_bd:0/i)
  song.patterns[0].source = "s('bd:3').bank('Kit')"
  assert.deepEqual(sampleDependencies(song).external,[])
  song.patterns[0].source = "speak('word')"
  assert.match(sampleDependencies(song).external.join(', '),/speech/)
  const entry = {tick:0,duration:480,sound:'bd',velocity:.7,sample:{version:1,n:0,bank:'Kit'}}
  song.patterns = [{kind:'drums',phrase:{length:3840,events:[entry]}}]
  assert.match(sampleDependencies(song).external.join(', '),/kit_bd:0/i)
})

test('exported setup runs with real Strudel and selects the original indexed URL without evaluating source',async()=>{
  const {song,hit,read} = await fixture()
  song.patterns[0].source = "s('bd:-1').bank('Kit').speed(-1)"
  const report = await exportScore(song,{start:0,end:3840})
  const run = createSampleHost({decode,ask:()=>true,fetch:path=>{
    assert.equal(path,'https://sounds.test/audio/1.wav')
    return new Response(read(hit.digest))
  }}).begin({id:'clean'})
  const score = await compileScore({mode:'live',bpm:110,patterns:[{kind:'code',id:'copy',source:report.code}]},undefined,run)
  const [{value}] = score.events({start:0,end:3840})
  assert.equal(value.speed,-1)
  assert.equal((await run.resolveSample(value.s,value.bank,value.n,value)).digest,hit.digest)
})

test('replaying a saved manifest cannot silently drop a pack registration or change license by overriding its base',async()=>{
  const {song,read} = await fixture()
  song.sampleLocks.registrations[0].role='pack'
  await assert.rejects(bundle.packSong(song,read),/registration/i)
})

test('a code-defined source, printed bank and timing survive capture of lowered slice and loop controls',async()=>{
  const {song,hit} = await fixture()
  const value = {s:'bd',bank:'Kit',n:1,begin:.125,end:.75,loop:1,loopBegin:.25,loopEnd:.5,scut:0,
    unit:'c',speed:-2,attack:.001,decay:.1,sustain:.7,release:.05}
  const phrase = capture([{tick:240,durationTicks:960,value,sample:hit}],{start:0,end:3840},[],song)
  const source = printPhrase(phrase)
  const parsed = readPhrase(source,[],song)
  assert.deepEqual(parsed.phrase,phrase)
  const compiled = await compileScore({mode:'live',bpm:120,patterns:[{kind:'code',source,id:'play'}]})
  assert.deepEqual(compiled.events({start:0,end:3840})[0].value,{...value,gain:.8})
})

test('a later play can resolve an earlier cached variant after its first scheduling window',async()=>{
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>new Response(await audio(path.endsWith('1') ? 1 : 2))})
  const song = {id:'song'}
  const map = {hit:['https://audio.test/1','https://audio.test/2']}
  const first = host.begin(song)
  await first.registerSamples(map)
  const a = await first.resolveSample('hit','',0)
  first.commit()
  const next = host.begin(song)
  await next.registerSamples(map)
  await next.resolveSample('hit','',1)
  next.commit()
  assert.equal((await next.resolveSample('hit','',0)).digest,a.digest)
  assert.equal(host.snapshot().sampleLocks.hits.length,2)
})

test('resumed samples cannot be silently converted into new onsets', async()=>{
  const {song,hit} = await fixture()
  const trace = performanceTrace()
  trace.queue({tick:0,durationTicks:180,elapsed:.2,sample:hit,value:{s:'bd',bank:'Kit',n:1}},0,0)
  trace.advance(1,{})
  const range = {pass:0,start:0,end:960}
  assert.throws(()=>capture(trace.events(),range,[],song),/resumed/i)
  const report = await exportPlayed({events:trace.events(),bpm:120},range,song)
  assert.equal(report.code,'')
  assert.match(report.omissions[0].reason,/resumed/i)
})

test('wrapped n stays available for an explicit review when a newer bank adds variants',async()=>{
  const {song} = await fixture()
  const prior = song.sampleLocks.hits.find(h=>h.bank==='kit')
  assert.equal(prior.variant,-1)
  assert.equal(prior.index,1)
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>path===url ?
    Response.json({Kit_bd:['0.wav','1.wav','2.wav']}) : new Response(await audio(10))})
  const stage = host.begin(song,{refresh:true})
  await stage.setup()
  assert.equal((await stage.resolveSample(prior.selector,prior.bank,prior.variant)).index,2)
})

test('an effective registry cannot shadow a pinned hit with another pack',async()=>{
  const second = 'https://sounds.test/other.json'
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>path===url ?
    Response.json({bd:'a.wav'}) : path===second ? Response.json({bd:'b.wav'}) :
      new Response(await audio(path.endsWith('a.wav') ? 1 : 2))})
  const song = {id:'kit',samplePacks:{version:1,defaults:false,sources:[url],folders:[]}}
  const first = host.begin(song)
  await first.setup()
  const hit = await first.resolveSample('bd')
  first.commit()
  const {sampleLocks,bytes} = host.snapshot()
  const candidate = host.begin({...song,sampleLocks,samplePacks:{...song.samplePacks,sources:[url,second]}},
    {readAsset:id=>bytes.get(id)})
  await assert.rejects(candidate.setup(),/bd.*pin|pin.*bd/i)
  assert.equal(host.snapshot().sampleLocks.hits[0].digest,hit.digest)
})

test('refresh resolves every played pitch again even if they originally shared one zone',async()=>{
  let revised = false
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>path===url ? Response.json({
    keys:revised ? {c4:'c4.wav',c5:'c5.wav'} : {c4:'c4.wav'},
  }) : new Response(await audio(path.endsWith('c5.wav') ? 5 : 4))})
  const first = host.begin({id:'keys'})
  await first.registerSamples(url)
  for (const pitch of [60,72,60]) await first.resolveSample('keys','',0,pitch)
  first.commit()
  const {sampleLocks,bytes} = host.snapshot()
  assert.equal(bytes.size,1)
  assert.equal(sampleLocks.hits.length,2)
  revised = true
  const stage = host.begin({id:'keys',sampleLocks},{refresh:true})
  await stage.setup()
  for (const h of sampleLocks.hits) await stage.resolveSample(h.selector,h.bank,h.index,{freq:h.targetHz})
  assert.deepEqual(stage.snapshot().sampleLocks.hits.map(h=>h.url),
    ['https://sounds.test/c4.wav','https://sounds.test/c5.wav'])
})

test('inventory sees literal variants inside transforms and tempo setup without executing the program',async()=>{
  const {song,hit} = await fixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  song.sampleLocks.confirmed = [hit.digest]
  const p = song.patterns[0]
  const prefix = "setcpm(148/4)\nsamples('https://sounds.test/strudel.json','https://sounds.test/audio/')\n"
  for (const code of ["s('bd:0').bank('Kit').chop(2)",prefix+"s('bd:0').bank('Kit').chop(2)",
    'stack(s("bd:1 bd:0 ~ bd:3").bank("Kit").gain(.42),s("keys").chop(4).fit().gain(.5))']) {
    p.source = code
    assert.match(sampleDependencies(song).external.join(', '),/kit_bd:0/i)
    assert.equal((await bundle.planBundle(song))[0].manifest.incomplete,true)
  }
  p.source = prefix+'stack(s("bd:1 bd:3").bank("Kit").chop(2),note("a4").s("keys").fit())'
  assert.deepEqual(sampleDependencies(song).external,[])
  assert.equal((await bundle.planBundle(song))[0].manifest.incomplete,false)
  p.source = "globalThis.accidentalSampleRun=true; s('bd').bank('Kit').n(irand(2))"
  assert.match(sampleDependencies(song).external.join(', '),/cannot verify/i)
  assert.equal(globalThis.accidentalSampleRun,undefined)
})

test('verified originals are readable even with only 30 bytes free',async()=>{
  const {song,read,hit} = await fixture()
  const original = Object.getOwnPropertyDescriptor(navigator,'storage')
  Object.defineProperty(navigator,'storage',{configurable:true,value:{estimate:async()=>({quota:100,usage:70})}})
  try {
    const run = createSampleHost({decode}).begin(song,{readAsset:read})
    await run.setup()
    assert.equal((await run.resolveSample('bd','kit',1)).digest,hit.digest)
  } finally {
    if (original) Object.defineProperty(navigator,'storage',original)
    else delete navigator.storage
  }
})

test('undo after physical loss detaches a repaired pin locally and redo restores playback',async()=>{
  const {song,read,hit} = await fixture()
  const {historyFor} = await import('../src/studio/history.js')
  const {relink} = await import('../src/sampler/dependencies.js')
  const history = historyFor(song)
  const host = createSampleHost({decode})
  const load = async current=>{
    const stage = host.begin(current,{readAsset:read})
    await stage.setup()
    const sound = await stage.resolveSample('bd','Kit',1)
    stage.commit()
    return sound.digest
  }
  const repair = await relink(song,hit.digest,read(hit.digest))
  const fixed = history.dispatch({projectId:song.id,revision:song.revision,edits:[repair]})
  assert.equal(await load(fixed),hit.digest)
  await assert.rejects(load(history.undo()),/relink/i)
  assert.equal(await load(song),hit.digest)
  assert.equal(await load(history.redo()),hit.digest)
})

test('literal inline arrays and pitch maps remain complete when all selected roots are pinned',async()=>{
  const {song} = await fixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>new Response(await audio(path.endsWith('lo.wav')?1:2))})
  const run = host.begin({id:song.id})
  await run.registerSamples({kit_keys:{a3:['lo.wav'],a4:['hi.wav']}},'https://sounds.test/')
  await run.resolveSample('keys','kit',0,'a4')
  run.commit()
  const {sampleLocks} = host.snapshot()
  sampleLocks.confirmed = sampleLocks.hits.map(h=>h.digest)
  song.sampleLocks = sampleLocks
  const prefix = "samples({kit_keys:{a3:['lo.wav'],a4:['hi.wav']}}, 'https://sounds.test/')\n"
  song.patterns[0].source = prefix+"note('a4').s('keys').bank('kit').chop(4)"
  assert.deepEqual(sampleDependencies(song).external,[])
  song.patterns[0].source = prefix+"note('a3').s('keys').bank('kit').chop(4)"
  assert.match(sampleDependencies(song).external.join(' '),/kit_keys:0/)
  song.patterns[0].source = "samples({kit_keys:unknown('word')})\ns('kit_keys')"
  assert.match(sampleDependencies(song).external.join(' '),/cannot verify/i)
})

test('the last setter of n wins, including a sound suffix, as in the compiled events',async()=>{
  const {song,hit} = await fixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  song.sampleLocks.confirmed = [hit.digest]
  for (const [chain,expected] of [
    ["n(1).s('bd:0')",1],['n(1).s("bd:0")',0],['s("bd:0").n(1)',1],['n(0).n(1).s("bd")',1],
    ['s("bd:0").sound("bd:1")',1],['n(1).s("bd:0").n(1)',1],['s("bd:1").s("bd")',1],
  ]) {
    const source = chain+".bank('Kit').chop(2)"
    song.patterns[0].source = source
    const score = await compileScore({mode:'live',bpm:120,patterns:[{kind:'code',source,id:'x'}]})
    assert.deepEqual(score.events({start:0,end:3840}).map(e=>e.value.n),[expected,expected],source)
    const {external} = sampleDependencies(song)
    if (expected===0) assert.match(external.join(' '),/kit_bd:0/,source)
    else assert.deepEqual(external,[],source)
    assert.equal((await bundle.planBundle(song))[0].manifest.incomplete,expected===0,source)
  }
})

async function pairedFixture(){
  const {song} = await fixture()
  const host = createSampleHost({decode,ask:()=>true,fetch:async path=>path===url ?
    Response.json({Kit_bd:['0.wav','1.wav'],Kit_sd:['2.wav','3.wav']}) :
    new Response(await audio(1+parseInt(path.split('/').at(-1))))})
  const run = host.begin({id:song.id})
  await run.registerSamples(url)
  await run.resolveSample('bd','Kit',1)
  await run.resolveSample('sd','Kit',0)
  run.commit()
  const {sampleLocks,bytes} = host.snapshot()
  sampleLocks.confirmed = [...bytes.keys()]
  song.sampleLocks = sampleLocks
  song.patterns[0].source = 'n("1 0").s("bd sd").bank("Kit").chop(2)'
  return {song,read:id=>bytes.get(id)}
}

test('literal onsets align variant, sound and bank without inventing extra combinations',async()=>{
  const {song} = await pairedFixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  for (const chain of ['n("1 0").s("bd sd")','s("bd sd").n("1 0")','s("bd bd sd").n("1 0")',
    'n("1 ~ 0").s("bd sd")','s("bd").n("1 0")','n("0 0").s("bd:1 sd")']) {
    for (const suffix of ['', '.chop(2)']) {
      const source = chain+".bank('Kit')"+suffix
      song.patterns[0].source = source
      const score = await compileScore({mode:'live',bpm:120,patterns:[{kind:'code',source,id:'x'}]})
      const events = score.events({start:0,end:3840})
      assert.ok(events.length)
      const missing = events.some(({value:v})=>v.s==='bd' && v.n===0)
      assert.deepEqual(sampleDependencies(song).external,missing ? ['kit_bd:0 · unpinned variant'] : [],source)
    }
  }
  song.patterns[0].source = 'n("1 0").s("bd bd").bank("Kit")'
  assert.match(sampleDependencies(song).external.join(' '),/kit_bd:0/)
  song.patterns[0].source = 'n("1 0").s("bd sd").bank(dynamicBank)'
  assert.match(sampleDependencies(song).external.join(' '),/cannot verify/)
  for (const source of ['n("1 0").s("bd*999999999 sd").bank("Kit")',
    's("bd").n("1 0").bank("Kit").chop(999999999)']) {
    song.patterns[0].source = source
    assert.match(sampleDependencies(song).external.join(' '),/cannot verify/)
  }
})

test('a previous v2 completeness verdict is advisory while inventory and redistribution remain enforced',async()=>{
  const {song,read} = await pairedFixture()
  async function previous(incomplete,change) {
    const entries = await unzip(await bundle.packSong(song,read))
    const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']))
    manifest.incomplete = incomplete
    if (change) await change(entries,manifest)
    entries['manifest.json'] = strToU8(JSON.stringify(manifest))
    return new Blob([zipSync(entries)])
  }
  const oldComplete = await bundle.unpackSong(await previous(false))
  assert.equal(oldComplete.assets.length,2)
  assert.deepEqual(oldComplete.external,[])
  assert.deepEqual((await bundle.unpackSong(await previous(true))).external,[])
  song.patterns[0].source = 'n(1).s("bd:0").bank("Kit").chop(2)'
  const stale = await bundle.unpackSong(await previous(false))
  assert.match(stale.external.join(' '),/kit_bd:0/)
  assert.equal(stale.assets.length,2)
  await assert.rejects(bundle.unpackSong(await previous('false')),/inventory|manifest/i)
  await assert.rejects(bundle.unpackSong(await previous(false,(_,m)=>m.paths.reverse())),/inventory/)
  const restricted = await previous(false,async(entries,m)=>{
    const data = JSON.parse(new TextDecoder().decode(entries['project.json']))
    data.project.sampleLocks.confirmed = []
    entries['project.json'] = strToU8(JSON.stringify(data))
    m.project = await sha256(entries['project.json'])
  })
  await assert.rejects(bundle.unpackSong(restricted),/restricted original/i)
})

test('literal pure events and uncertain pitch or selector transforms cannot hide an unpinned choice',async()=>{
  const {song} = await fixture()
  const {sampleDependencies} = await import('../src/sampler/dependencies.js')
  const stage = createSampleHost({decode,ask:()=>true,fetch:async()=>new Response(await audio(1))}).begin(song)
  await stage.setup()
  await stage.resolveSample('keys','',0,'a3')
  await stage.resolveSample('bd','kit',0)
  song.sampleLocks = stage.snapshot().sampleLocks
  song.sampleLocks.hits = song.sampleLocks.hits.filter(h=>h.url.endsWith('/0.wav'))
  song.sampleLocks.confirmed = [song.sampleLocks.hits[0].digest]
  const p = song.patterns[0]
  const range = {start:0,end:3840}
  for (const [source,reason] of [
    ['note("a3").transpose(12).s("keys")',/cannot verify/],
    ['note("a3").s("keys").transpose(12)',/cannot verify/],
    ['const x=note("a3").s("keys"); x.transpose(12)',/cannot verify/],
    ['const x=note("a3").s("keys"); transpose(12,x)',/cannot verify/],
    ["const x=s('bd:0').bank('kit'); n(1,x)",/cannot verify/],
    ["const x=s('bd').bank('kit'); x.gain(.5).n(1)",/cannot verify/],
    ["s('bd:0').bank('kit').withValue(v=>({...v,n:1}))",/cannot verify/],
    ["pure({s:'bd',n:1,bank:'kit'})",/kit_bd:1/],
    ["pure({sound:'bd:1',bank:'kit'})",/kit_bd:1/],
    ["pure({s:'bd',n:0,bank:'kit'}).n(1)",/kit_bd:1/],
    ["timeCat([1,pure({note:69,s:'keys',gain:.8})])",/keys:0/],
  ]) {
    p.source = source
    const [{value}] = (await compileScore(song)).events(range)
    assert.equal(value.note==='A4' || value.note===69 || value.n===1 || value.sound==='bd:1',true,source)
    assert.match(sampleDependencies(song).external.join(' '),reason,source)
    assert.equal((await bundle.planBundle(song))[0].manifest.incomplete,true,source)
  }
  p.source = "pure({s:'bd',n:0,bank:'kit'}).gain(.3)"
  assert.deepEqual(sampleDependencies(song).external,[])
  p.source = "pure({s:'bd',get n(){globalThis.unsafeInventory=true;return 1},bank:'kit'})"
  assert.match(sampleDependencies(song).external.join(' '),/cannot verify/)
  assert.equal(globalThis.unsafeInventory,undefined)
})

test('Live export ignores Arrange-only solos but honors home channel solos',async()=>{
  const {song} = await fixture()
  song.patterns[0].source = 's("bd")'
  song.tracks.push({id:'audio',solo:true,volume:.8})
  const range = {start:0,end:3840}
  assert.equal((await exportScore(song,range)).count,1)
  song.patterns.push({...song.patterns[0],id:'second',homeTrackId:'audio',source:'s("sd")'})
  const report = await exportScore(song,range)
  assert.equal(report.count,1)
  assert.match(report.code,/s: 'sd'/)
})

test('sample cutoffs survive composition and played export in unbounded Live playback',async()=>{
  const {planSample} = await import('../src/strudel/samplePlayback.js')
  const {playback,renderPlan,scheduleWindow} = await import('../src/studio/transport.js')
  const {song,hit,read} = await fixture()
  for (const h of [hit,...song.sampleLocks.hits]) h.frames = 44100
  const p = song.patterns[0]
  song.bpm = 120
  song.mode = 'arrange'
  const clip = {id:'short',trackId:p.homeTrackId,patternId:p.id,start:0,length:480,offset:0}
  song.clips = [clip,{...clip,id:'full',start:3840,length:3840}]
  const range = {start:0,end:7680,pass:0}
  const scheduled = async (input,host)=>{
    const score = await compileScore(input,undefined,host)
    const clock = input.mode==='live' ? playback(input,score.bpm) : renderPlan(input,score.bpm,range)
    const [window] = clock.windows(0,range.end)
    return scheduleWindow(clock,window,score.events(range))
  }
  for (const suffix of ['', '.loop(1).release(.25)', '.speed(-2).begin(.25)']) {
    p.source = 's("bd:1").bank("Kit")'+suffix
    const original = await scheduled(song)
    const trace = performanceTrace()
    for (const event of original) trace.queue({...event,sample:hit},event.start,0)
    trace.advance(10,{})
    for (const report of [await exportScore(song,range),await exportPlayed({events:trace.events(),bpm:120},range,song)]) {
      assert.deepEqual(report.omissions,[])
      const host = createSampleHost({decode,ask:()=>true,fetch:()=>new Response(read(hit.digest))}).begin({id:'copy'})
      const copy = await scheduled({mode:'live',bpm:120,patterns:[{...p,source:report.code}]},host)
      const seconds = e=>planSample({...e,sample:hit}).remaining
      assert.equal(seconds(original[0]),.25)
      assert.equal(copy.length,2)
      for (let i=0;i<copy.length;i++) assert.ok(Math.abs(seconds(original[i])-seconds(copy[i]))<1/44100,
        suffix+' '+seconds(original[i])+' vs '+seconds(copy[i]))
    }
  }
  song.clips[0].length = 1
  const short = await exportScore(song,range)
  assert.equal(short.omissions[0]?.clipId,'short')
  assert.match(short.omissions[0].reason,/sample.*cutoff/i)
})

test('local played conversion checks the original pad, tuning and edits even for shared bytes', async()=>{
  const {newInstrument,sampleSounds,sliceZones} = await import('../src/sampler/instrument.js')
  const {planSample} = await import('../src/strudel/samplePlayback.js')
  const asset = {id:'wav',frames:44100,sampleRate:44100}
  const instrument = newInstrument(asset,'Tone','tone',220,'local')
  instrument.zones = sliceZones(instrument,2,[])
  const song = {assets:[asset],instruments:[instrument],patches:[]}
  const sounds = sampleSounds(song.instruments)
  const value = {s:'tone_2',note:'a4'}
  const samplePlan = planSample({value},new Map(sounds.map(p=>[p.slug,p])),{sampleRate:44100})
  assert.equal(samplePlan.rate,2)
  const trace = performanceTrace(sounds)
  trace.queue({value,samplePlan,tick:0,durationTicks:3840},0,0)
  trace.advance(1,{})
  const events = trace.events(),range = {start:0,end:3840,pass:0}
  instrument.name = 'Renamed'
  assert.equal(capture(events,range,[],song).events[0].sound,'tone_2')
  for (const changes of [{rootHz:440},{zones:sliceZones(instrument,4,[])},{fineCents:1},{reverse:true}]) {
    const next = {...song,instruments:[{...instrument,...changes}]}
    assert.throws(()=>capture(events,range,[],next),/play again/i)
    const report = await exportPlayed({events,bpm:120},range,next)
    assert.match(report.omissions[0]?.reason,/play again/i)
  }
})
