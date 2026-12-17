import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSampleHost, sampleURL } from '../src/platform/sampleSources.js'
import { sha256 } from '../src/platform/media.js'
import { encodeStereo } from '../src/engine-encoding.js'

const pack = 'https://example.org/folder/strudel.json'
const manifest = {
  _base: 'audio/',
  keys: { a3: 'low.wav', a4: ['high.wav', 'top.wav'] },
  'Kit_HH': ['1.wav', '2.wav', '3.wav', '4.wav'],
  other: 'https://assets.test/file.wav',
}
const left = new Float32Array(512).fill(.125)
const wav = new Uint8Array(await encodeStereo({ left, right: left, rate: 8000, format: 'wav' }, () => {}).arrayBuffer())
const decode = () => ({ numberOfChannels: 2, length: 512, sampleRate: 8000, getChannelData: () => left })
const json = object => new Response(JSON.stringify(object), { headers: { 'content-type': 'text/plain' } })

test('pack registration is isolated and cancellable', async () => {
  const requestsOnOpen = [], grants = [], slow = Promise.withResolvers()
  const host = createSampleHost({
    ask: ({ origin }) => { grants.push(origin); return origin !== 'https://assets.test' },
    decode, fetch: async (url, options) => {
      assert.equal(options.redirect, 'error')
      assert.equal(options.credentials, 'omit')
      requestsOnOpen.push(url)
      if (url === pack) return json(manifest)
      if (url.endsWith('/late')) return slow.promise
      if (url.endsWith('/redirect')) return Response.redirect(pack)
      return new Response(wav)
    },
  })
  const control = new AbortController()
  const run = host.begin({ id: 'one' }, { signal: control.signal })
  assert.deepEqual(requestsOnOpen, [])
  await run.registerSamples(pack)
  assert.deepEqual(requestsOnOpen, [pack])
  const hat0 = await run.resolveSample('hh', 'Kit', 0)
  const hat4 = await run.resolveSample('HH', 'kit', 4)
  assert.equal(hat4.assetId, hat0.assetId)
  assert.equal(hat4.url, 'https://example.org/folder/audio/1.wav')
  assert.equal(hat4.assetId, await sha256(wav))
  assert.equal((await run.resolveSample('hh', 'Kit', -1)).index, 3)
  const highNote = await run.resolveSample('keys', null, 1, { note: 'c5' })
  assert.equal(highNote.rootHz, 440)
  assert.equal(highNote.url, 'https://example.org/folder/audio/top.wav')
  assert.equal((await run.resolveSample('keys', null, 0, { note: 63 })).rootHz, 220)
  assert.equal((await run.resolveSample('keys', null, 0, { note: 50, freq: 440 })).rootHz, 440)
  await assert.rejects(run.resolveSample('other'), /denied/i)
  assert.deepEqual(grants, ['https://example.org', 'https://assets.test'])
  assert.ok(!requestsOnOpen.includes(manifest.other))
  await assert.rejects(run.registerSamples(pack + '/redirect'), /redirect/i)
  const pending = run.registerSamples(pack + '/late')
  await new Promise(resolve => setImmediate(resolve))
  control.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  slow.resolve(json(manifest))
  const staleRegistrations = host.list()
  assert.equal(staleRegistrations.length, 0)
  assert.throws(() => run.commit(), { name: 'AbortError' })
})

test('registration collision, reset and playback from pins with no network', async () => {
  const host = createSampleHost({ ask: () => true, decode, fetch: async url => url === pack ? json(manifest) : new Response(wav) })
  const run = host.begin({ id: 'a' })
  await run.registerSamples({ 'New Name': 'https://test.example/old.wav' })
  await run.registerSamples({ new_name: 'https://test.example/new.wav' })
  assert.equal((await run.resolveSample('NEW NAME')).url, 'https://test.example/new.wav')
  run.resetLoadedSounds()
  assert.equal(await run.resolveSample('new_name'), undefined)
  await run.registerSamples(pack)
  const before = await run.resolveSample('hh', 'Kit', -1)
  run.commit()
  const { sampleLocks, bytes } = host.snapshot()
  const offline = createSampleHost({ decode })
  const replay = offline.begin({ id: 'b', sampleLocks }, { readAsset: id => bytes.get(id) })
  await replay.registerSamples(pack)
  assert.deepEqual(await replay.resolveSample('hh', 'kit', -1), before)
  await assert.rejects(replay.resolveSample('hh', 'kit', 2), /offline|denied/i)
  const broken = offline.begin({ id: 'b', sampleLocks }, { readAsset: () => new Uint8Array(32) })
  await broken.registerSamples(pack)
  await assert.rejects(broken.resolveSample('hh', 'kit', -1), /digest|checksum/i)
})

test('source expansion and unsafe manifests', async () => {
  assert.equal(sampleURL('github:owner'), 'https://raw.githubusercontent.com/owner/samples/main/strudel.json')
  assert.equal(sampleURL('github:a/b/tag/folder/'), 'https://raw.githubusercontent.com/a/b/tag/folder/strudel.json')
  assert.equal(sampleURL('local:'), 'http://localhost:5432/')
  assert.equal(sampleURL('shabda:bass:4,hihat:4'), 'https://shabda.ndre.gr/bass:4,hihat:4.json?strudel=1')
  assert.equal(sampleURL('shabda/speech:the_drum,forever'), 'https://shabda.ndre.gr/speech/the_drum,forever.json?gender=f&language=en-GB&strudel=1')
  assert.equal(sampleURL('shabda/speech/fr-FR/m:magnifique'), 'https://shabda.ndre.gr/speech/magnifique.json?gender=m&language=fr-FR&strudel=1')
  const run = createSampleHost({ ask: () => true, fetch: () => json(manifest) }).begin({ id: 'song' })
  for (const src of ['http://insecure.test', 'https://user:password@elsewhere.test/', 'file:///a', 'data:text/plain,{}',
    'javascript:void(0)', '//elsewhere.com/x', 'github:owner/repo/../dest']) assert.throws(() => sampleURL(src), src)
  for (const hh of ['../secret', '%2e%2e/secret', [], null, [0], { bogus: 'secret' }, 'file:///private'])
    await assert.rejects(run.registerSamples({ hh }, pack))
})

test('wrong origins, MIME, truncated content, large maps and stalled decoding fail closed', async () => {
  for (const [response, reason] of [
    [new Response('bad',{headers:{'Content-Type':'text/html'}}), /type/],
    [new Response('bad',{headers:{'Content-Type':'application/json'}}), /JSON/],
    [new Response('bad',{headers:{'Content-Length':5000000}}), /exceeds/],
  ]) {
    const run = createSampleHost({ask:()=>true,fetch:()=>response}).begin({id:'song'})
    await assert.rejects(run.registerSamples(pack), reason)
  }
  const controller = new AbortController()
  const entered = Promise.withResolvers()
  const host = createSampleHost({ask:()=>true,fetch:()=>new Response(wav), decode:()=>{
    entered.resolve()
    return new Promise(()=>{})
  }})
  const run = host.begin({id:'song'},{signal:controller.signal})
  await run.registerSamples({hit:'https://samples.test/file'})
  const loading = run.resolveSample('hit')
  await entered.promise
  controller.abort()
  await assert.rejects(loading,{name:'AbortError'})
  assert.equal(run.buffers.size,0)
})

test('verifier catches upstream drift before evaluation', async () => {
  const { verifiedResources } = await import('../scripts/strudel-reference.mjs')
  await assert.rejects(verifiedResources({digests:{[pack]:await sha256(wav)}},()=>new Response('changed')),/digest drift/)
})

test('default folder grouping uses the immediate directory and filename order', async () => {
  const { sampleFolder } = await import('../src/platform/sampleSources.js')
  const files = ['two.wav','one.wav','ignore.txt'].map(name=>({name,webkitRelativePath:'kit/Hat/'+name,size:wav.length,arrayBuffer:async()=>wav.buffer}))
  const {folder,handles} = sampleFolder(files)
  assert.equal(handles.get(folder.map.Hat[0]).name,'one.wav')
  const host = createSampleHost({decode})
  host.remember(handles)
  const run = host.begin({id:'a',samplePacks:{version:1,defaults:false,sources:[],folders:[folder]}})
  await run.setup()
  assert.equal((await run.resolveSample('hat',null,3)).index,1)
})

test('maps are independently verified and revoked permissions never resurrect', async () => {
  let approved = true
  const host = createSampleHost({ask:()=>approved, fetch:url=>url===pack?json(manifest):new Response(wav),decode})
  const run = host.begin({id:'song'})
  await run.registerSamples(pack)
  run.commit()
  approved = false
  host.revoke('https://example.org')
  await assert.rejects(run.resolveSample('hh','kit'),/denied/)
  const {sampleLocks} = host.snapshot()
  sampleLocks.sources[0].map.keys.a3 = 'changed.wav'
  const offline = createSampleHost().begin({id:'song',sampleLocks})
  await assert.rejects(offline.registerSamples(pack),/manifest checksum/i)
})

test('speech consent includes the particular words even after approved search', async () => {
  const approvals = []
  const host = createSampleHost({
    ask: ({url}) => { approvals.push(url); return !url.includes('additional') },
    fetch:()=>json({demo:'file.wav'}),
  })
  const run = host.begin({id:'song'})
  await run.registerSamples('shabda/speech:the_drum')
  await assert.rejects(run.registerSamples('shabda/speech:additional'),/denied/)
  assert.equal(approvals.length,2)
})

test('recorded deployed sampler agrees on ties, negative n and wrap around', async () => {
  const {readFile} = await import('node:fs/promises')
  const observations = JSON.parse(await readFile(new URL('./compat/sample-observations.json', import.meta.url)))
  const lock = JSON.parse(await readFile(new URL('./compat/reference.lock.json', import.meta.url)))
  assert.equal(await sha256(await readFile(new URL('./compat/sample-observations.json',import.meta.url))),lock.observationsSha256)
  const host = createSampleHost({ ask:()=>true, fetch:()=>new Response(wav), decode })
  const run = host.begin({id:'song'})
  await run.registerSamples({ hh:['a','b','c','d'], keys:{a3:'one',a4:'two'} },'https://example.org/')
  for (const [i,n] of [-3.5,-1,0,3,4,5.51].entries()) {
    const hit = await run.resolveSample('hh',null,n)
    assert.equal(new URL(hit.url).pathname,'/'+observations.chosen[i].url)
  }
  for (const reference of observations.roots) {
    const hit = await run.resolveSample('keys',null,0,reference.midi)
    assert.equal(new URL(hit.url).pathname,'/'+reference.url)
    assert.ok(Math.abs(hit.targetHz/hit.rootHz-reference.playbackRate)<1e-9)
  }
})

test('rejecting a stream before decoding cancels its body immediately', async () => {
  for (const headers of [{ 'content-type':'text/html' }, { 'content-length':5_000_000 }]) {
    let canceled = false
    const host = createSampleHost({ ask:()=>true, fetch:()=>new Response(new ReadableStream({
      cancel() { canceled = true },
    }),{headers}) })
    await assert.rejects(host.begin({id:'s'}).registerSamples(pack), /type|exceeds/)
    assert.equal(canceled,true)
  }
})

test('encoded Shabda speech paths still require disclosure after approving the host', async () => {
  const approvals = [], requests = []
  const run = createSampleHost({
    ask:({url})=>{ approvals.push(url); return approvals.length===1 },
    fetch:url=>{ requests.push(url); return json({x:'one.wav'}) },
  }).begin({id:'s'})
  await run.registerSamples('https://shabda.ndre.gr/sounds.json')
  await assert.rejects(run.registerSamples('https://shabda.ndre.gr/%73peech/words.json'),/denied/)
  assert.equal(approvals.length,2)
  assert.equal(requests.length,1)
})

test('an empty registry rejects missing explicit banks and preserves modeled Phase kits', async () => {
  const {sampleLibrary} = await import('../src/sampler/buffers.js')
  const song = {id:'first', instruments:[], patches:[]}
  const host = createSampleHost()
  const samples = host.begin(song)
  assert.throws(()=>host.begin({id:'other'}), /different project/)
  const media = sampleLibrary(null,song,{signal:new AbortController().signal,samples})
  const play = (s,bank)=>media.preload([{value:{s,bank}}])
  await play('kick','tr909')
  await play('hh','TR808')
  await assert.rejects(play('bd','RolandTR909'),/RolandTR909_bd/)
  await assert.rejects(play('piano','TR909'),/TR909_piano/)
})

test('reconnecting folder slots is atomic on layout mismatch, cancellation and generation change', async()=>{
  const {sampleFolder} = await import('../src/platform/sampleSources.js')
  const file = (name,bytes)=>({name,size:bytes.length,webkitRelativePath:'Kit/'+name,arrayBuffer:async()=>bytes.buffer})
  const files = [file('a.wav',wav),file('b.wav',wav)]
  const {folder,handles} = sampleFolder(files)
  const host = createSampleHost({decode})
  const song = {id:'song',samplePacks:{version:1,defaults:false,sources:[],folders:[folder]}}
  host.remember(handles)
  const first = host.begin(song)
  await first.setup()
  await first.resolveSample('kit','',0)
  song.sampleLocks = first.snapshot().sampleLocks
  const replacement = wav.slice()
  replacement[44] ^= 1
  const changed = [files[0],file('b.wav',replacement)]
  const connect = (selected,signal=new AbortController().signal)=>host.reconnectFolder(song,folder.id,selected,signal)
  let playing
  const readSecond = async()=>{
    const run = host.begin(song)
    await run.setup()
    const second = await run.resolveSample('kit','',1)
    run.commit()
    playing = run
    return second.digest
  }
  await assert.rejects(connect(files.slice(0,1)),/folder changed/i)
  await assert.rejects(connect(changed,AbortSignal.abort()),{name:'AbortError'})
  const entered = Promise.withResolvers(),paused = Promise.withResolvers()
  const pending = connect([{...files[0],arrayBuffer:()=>{entered.resolve();return paused.promise}},changed[1]])
  await entered.promise
  host.begin(song)
  paused.resolve(wav.buffer)
  await assert.rejects(pending,/playback changed/i)
  assert.equal(await readSecond(),await sha256(wav))
  await connect(changed)
  // The previous transport can still schedule an already decoded hit.
  // Its late lookup must never publish that file for the new folder.
  await playing.resolveSample('kit','',1)
  assert.equal(host.snapshot().sampleLocks.hits.some(hit=>hit.index===1),false)
  assert.throws(()=>playing.commit(),/folder changed/i)
  assert.equal(await readSecond(),await sha256(replacement))
})
