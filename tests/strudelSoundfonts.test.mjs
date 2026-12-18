import assert from 'node:assert/strict'
import test from 'node:test'
import { importSoundfont } from '../src/strudel/soundfonts.js'
import { sampleEntries, selectSample, checkPacks } from '../src/strudel/sampleRegistry.js'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { planSample } from '../src/strudel/samplePlayback.js'

const bytes = Buffer.from(new Int16Array(8000).fill(1024).buffer).toString('base64')
const low = { midi:0, sample:bytes, sampleRate:8000, originalPitch:3600, keyRangeLow:0, keyRangeHigh:60 }
const high = { ...low, originalPitch:6900, keyRangeLow:61, keyRangeHigh:127, fineTune:25, loopStart:800, loopEnd:7200 }
const font = zones => new File([JSON.stringify({zones})], 'Grand.json')
test('WebAudioFont zones keep program, root tuning, key ranges and sustain through the sample host', async () => {
  const { folder, handles } = await importSoundfont(font([low, high]))
  const song = { id:'a', samplePacks:{ version:1, defaults:false, sources:[], folders:[folder] } }
  checkPacks(song.samplePacks)
  const [entry] = sampleEntries(folder.map, x=>x, { sourceId:'folder:'+folder.id })
  assert.equal(entry.name, 'gm_piano')
  assert.equal(selectSample(entry, entry.name, '', 0, 60).url, 'folder:'+folder.id+'/0')
  const host = createSampleHost({ decode:() => ({ numberOfChannels:1, sampleRate:8000, length:8000,
    getChannelData:() => new Float32Array(8000) }) })
  host.remember(handles)
  const stage = host.begin(song)
  await stage.setup()
  const hit = await stage.resolveSample(entry.name,'',0,69)
  assert.equal(hit.url,'folder:'+folder.id+'/1')
  const plan = planSample({ sample:hit, duration:3, value:{} })
  assert.ok(Math.abs(plan.rate - 2**(25/1200)) < 1e-6)
  assert.equal(plan.loopStart,.1)
  assert.equal(plan.loopEnd,.9)
  assert.equal(plan.length,3)
  const locks = stage.snapshot().sampleLocks
  assert.equal(locks.hits.length,1)
  assert.ok(!JSON.stringify(locks).includes(bytes))
  assert.ok(!('soundfont' in locks.hits[0]))
})

test('WebAudioFont importer reads a literal preset and rejects active JavaScript', async () => {
  const source = "console.log('load _tone_0000_JCLive_sf2_file');\nvar _tone_0000_JCLive_sf2_file={ zones:["+JSON.stringify(low)+"] };"
  assert.equal((await importSoundfont(new File([source], 'piano.js'))).handles.size, 1)
  for (const text of [source+'globalThis.called=true', source.replace('zones:', 'zones:(globalThis.called=true), extra:'),
      source.replace('zones:', 'get zones(){globalThis.called=true}, extra:'), source.replace('zones:', '__proto__: {}, zones:')]) {
    await assert.rejects(importSoundfont(new File([text], 'piano.js')))
  }
  assert.equal(globalThis.called, undefined)
  await assert.rejects(importSoundfont(font([{...low, sample:'%%%'}])))
  await assert.rejects(importSoundfont(font([{...low, sampleRate:1}])))
})
