import test from 'node:test'
import assert from 'node:assert/strict'
import { layeredBank } from './sf2Fixture.mjs'
import { importSoundfont } from '../src/strudel/soundfonts.js'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { verifyLocks } from '../src/sampler/dependencies.js'
import { checkPacks } from '../src/strudel/sampleRegistry.js'
import { decodeWav } from '../src/platform/media.js'
import { planSample } from '../src/strudel/samplePlayback.js'

const file = () => new File([layeredBank()], 'Stack.sf2')
function decode(bytes) {
  const wav = decodeWav(bytes)
  return { sampleRate:wav.sampleRate, length:wav.frames, numberOfChannels:wav.channels,
    getChannelData: c => wav.channelData[c] }
}
async function setup() {
  const { folder, handles } = await importSoundfont(file())
  const song = { id:'layers', samplePacks:{ version:1, defaults:false, folders:[folder], sources:[] } }
  const host = createSampleHost({ decode })
  host.remember(handles)
  const stage = host.begin(song)
  await stage.setup()
  return { song, stage, folder, host }
}
test('SF2 intersects key and velocity boundaries and keeps each layer’s audio, tuning, gain, pan and loop', async () => {
  const { stage, song, folder } = await setup()
  const choose = (note, velocity) => stage.resolveSample(folder.name, '', 0, { note, velocity })
  assert.equal(stage.registry.get(folder.name).zones.length, 4)
  await assert.rejects(choose(49, 0.3), /zone/)
  await assert.rejects(choose(69, 1), /velocity/)
  const soft = await choose(50, 1/127)
  assert.equal(soft.url, 'folder:' + folder.id + '/0')
  const edge = await choose(69, 64/127)
  assert.equal(edge.layers.length, 4)
  assert.equal((await choose(80, 120/127)).layers.length, 2)
  const hit = await choose(69)
  assert.deepEqual(hit.layers.map(h => h.soundfont.pan), [-1, 1, -0.5])
  assert.equal(hit.layers[0].soundfont.gain, 10 ** (-10/200))
  assert.equal(hit.layers[1].soundfont.gain, 10 ** (-70/200))
  const event = { sample:hit, duration:1, value:{} }
  const plan = planSample(event)
  assert.deepEqual(plan.layers.map(p => p.loop), [true,true,false])
  assert.deepEqual(plan.layers.map(p => p.rate), [1,1,2])
  assert.equal(plan.length, 1)
  const resumed = planSample({ ...event, elapsed:0.35 })
  assert.equal(resumed.layers.length, 2)
  assert.ok(Math.abs(resumed.layers[0].offset - 0.05) < 1e-8)
  const regions = Object.values(folder.map._soundfont.zones)
  for (const [field, bad] of [['gain',1.2], ['pan',-2], ['velocityLow',1000], ['velocityHigh',-1]]) {
    const original = regions[1][field]
    regions[1][field] = bad
    assert.throws(() => checkPacks(song.samplePacks), /zone/)
    regions[1][field] = original
  }
})
test('SF2 pinning keeps both channels at the same pitch, verifies velocity and plays offline', async () => {
  const { song, stage, folder } = await setup()
  const play = s => s.resolveSample(folder.name, '', 0, { note:69, velocity:0.75 })
  const hit = await play(stage)
  const { sampleLocks, bytes } = stage.snapshot()
  assert.equal(sampleLocks.hits.length, 3)
  assert.equal(bytes.size, 3)
  const offline = structuredClone({ ...song, sampleLocks })
  await verifyLocks(offline)
  const restored = createSampleHost({ decode }).begin(offline, { readAsset:id => bytes.get(id) })
  await restored.setup()
  assert.deepEqual(await play(restored), hit)
  offline.sampleLocks.hits[0].layerVelocity = 10
  await assert.rejects(verifyLocks(offline), /would change/)
})

test('legacy single-layer SF2 projects reconnect with the same layout and sample bytes', async () => {
  const id = crypto.randomUUID()
  const { folder, handles } = await importSoundfont(file(), id, 0, { index:0 })
  assert.deepEqual(folder.map.gm_piano, { a4:'folder:'+id+'/0' })
  assert.deepEqual(folder.map._soundfont.zones, { a4:{ low:60, high:80, root:69, start:0, end:0.1 } })
  const song = { id:'old', samplePacks:{ version:1, defaults:false, folders:[folder], sources:[] } }
  const host = createSampleHost({ decode })
  const original = await importSoundfont(file(),id,0,folder.map._soundfont)
  await host.reconnectFolder(song,id,original,new AbortController().signal)
  const stage = host.begin(song)
  await stage.setup()
  const hit = await stage.resolveSample(folder.name,'',0,{ note:69, velocity:0.25 })
  assert.equal(hit.layerVelocity,undefined)
  assert.equal(hit.layers,undefined)
  assert.deepEqual(stage.snapshot().bytes.get(hit.digest),
    new Uint8Array(await handles.get('folder:'+id+'/0').arrayBuffer()))
})

test('SF2 checks every selected layer and includes velocity when reporting unpinned dependencies', async () => {
  const { sampleDependencies } = await import('../src/sampler/dependencies.js')
  const { stage, song, folder } = await setup()
  await stage.resolveSample(folder.name, '', 0, { note:60, velocity:0.75 })
  const { sampleLocks, bytes } = stage.snapshot()
  sampleLocks.confirmed = [...bytes.keys()]
  const project = { ...song, sampleLocks }
  await verifyLocks(project)
  const dependencies = source => sampleDependencies({ ...project, patterns:[{kind:'code',name:'p',source}] }).external
  assert.deepEqual(dependencies('note(60).s("gm_piano").velocity(0.75)'), [])
  assert.match(dependencies('note(60).s("gm_piano").velocity(0.25)').join(), /unpinned/)
  assert.match(dependencies('note(69).s("gm_piano").velocity(0.75)').join(), /unpinned/)
  sampleLocks.hits.pop()
  sampleLocks.confirmed.pop()
  await assert.rejects(verifyLocks(project), /layer/)
})

test('SF2 carries complete overlapping velocity selections across later synth-only passes', async () => {
  const { song, stage, folder, host } = await setup()
  const play = (run, velocity) => run.resolveSample(folder.name, '', 0, { note:69, velocity })
  await play(stage, 0.75)
  stage.commit()
  const { sampleLocks, bytes } = host.snapshot()
  assert.equal(sampleLocks.hits.length, 3)
  song.sampleLocks = sampleLocks
  const readAsset = id => bytes.get(id)
  const overlap = host.begin(song, { readAsset })
  await overlap.setup()
  const hit = await play(overlap, 64/127)
  assert.equal(hit.layers.length, 4)
  overlap.commit()
  for (let pass = 0; pass < 2; pass++) {
    const synthOnly = host.begin(song, { readAsset })
    await synthOnly.setup()
    synthOnly.commit()
  }
  const updated = host.snapshot({ onlyNew:true })
  await verifyLocks({ ...song, sampleLocks:updated.sampleLocks })
  assert.equal(updated.sampleLocks.hits.length, 7)
  assert.equal(updated.bytes.size, 1)
  const complete = new Map([...bytes, ...updated.bytes])
  const replay = createSampleHost({ decode }).begin({ ...song, sampleLocks:updated.sampleLocks },
    { readAsset:id => complete.get(id) })
  await replay.setup()
  assert.deepEqual(await play(replay, 64/127), hit)

  // A reconnected folder invalidates unpinned slots, including any group
  // which needs one of them. Shared pinned layers are still independently valid.
  const original = await importSoundfont(file(), folder.id, 0, folder.map._soundfont)
  await host.reconnectFolder(song, folder.id, original, new AbortController().signal)
  const reconnected = host.snapshot()
  await verifyLocks({ ...song, sampleLocks:reconnected.sampleLocks })
  assert.equal(reconnected.sampleLocks.hits.length, 3)
})
