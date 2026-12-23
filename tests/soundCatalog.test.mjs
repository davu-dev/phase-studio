import test from 'node:test'
import assert from 'node:assert/strict'
import { soundCatalog, soundCode, filterSounds } from '../src/strudel/soundCatalog.js'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { createRuntime } from '../src/strudel/evaluate.js'
import { cdn, manifests } from '../src/strudel/defaultSamples.js'
import { sampleKey, selectSample } from '../src/strudel/sampleRegistry.js'
import { verifyLocks } from '../src/sampler/dependencies.js'
import { programs } from '../src/strudel/programs.js'
import selectors from '../src/strudel/selectors.json' with { type:'json' }

const rows = await soundCatalog()
const find = name => rows.find(r => r.name === name)

test('the catalog covers the pinned playable selectors, folding aliases but keeping every GM program', () => {
  const names = new Set(rows.flatMap(row => [row.name, row.alias]))
  assert.deepEqual(selectors.filter(name => !names.has(name)), ['_base', 'bus', 'one'])
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length)
  assert.deepEqual(rows.filter(row => row.program != null).sort((a,b) => a.program-b.program).map(row => row.name), programs)
  assert.equal(find('bytebeat').choices.length, 15)
  assert.ok(rows.every(row => row.key && row.name && row.detail && !row.detail.includes('undefined')))
  for (const row of rows.filter(row => row.entry)) {
    const { entry, choices } = row
    const urls = new Set(choices.map(({ zone, index }) => selectSample(entry, row.name, '', index, zone.root).url))
    const reachable = entry.zones.filter((z,i,all) => all.findIndex(x=>x.root === z.root) === i).flatMap(z=>z.urls)
    assert.deepEqual(urls, new Set(reachable), row.name)
  }
})

test('human names, bank aliases, groups, notes and variants give usable Strudel snippets', () => {
  const [kick] = filterSounds(rows,'TR-808 kick')
  assert.equal(kick.name,'rolandtr808_bd')
  assert.deepEqual(filterSounds(rows,'tr808_bd'),[kick])
  assert.equal(filterSounds(rows,'snare','Drum machines','RolandTR909')[0].name,'rolandtr909_sd')
  assert.equal(filterSounds(rows,'piano','Synths').length,0)
  assert.equal(filterSounds(rows,'does not exist').length,0)
  assert.equal(soundCode(kick,2),'s("bd:2").bank("RolandTR808")')
  assert.equal(soundCode(find('bd')),'s("bd")')
  assert.equal(soundCode(find('piano')),'note("c4").s("piano")')
  assert.equal(soundCode(find('sine')),'note("c4").s("sine")')
  assert.equal(soundCode(find('gm_violin')),'note("c4").s("gm_violin")')
  assert.equal(soundCode(find('user')),'note("c4").s("user").n(6)')
})

test('copied code plays the selected drum variant, pitched sample and synth in the Phase runtime', async t => {
  const runtime = createRuntime()
  t.after(() => runtime.dispose())
  const piano = find('piano')
  const choices = [[find('rolandtr808_bd'),2], [piano,piano.initial+1], [find('bytebeat'),5], [find('user'),0]]
  const source = choices.map(([row, i]) => '$: '+soundCode(row,i)).join('\n')
  await runtime.evaluate(source)
  const { events } = await runtime.query({start:0,end:1})
  const values = events.map(event => event[2])
  assert.equal(values.length,choices.length)
  for (const [row, i] of choices) {
    const value = values.find(v => sampleKey(v.s, v.bank) === row.name)
    assert.ok(value,row.name)
    if (row.entry) {
      const { zone,index } = row.choices[i]
      const hit = selectSample(row.entry, value.s, value.bank, value.n, value)
      assert.equal(hit.url,zone.urls[index])
      assert.equal(hit.rootHz,hit.targetHz)
    } else assert.equal(value.n, row.name === 'user' ? 6 : i)
  }
})

test('default pack maps verify and round-trip without network and audio still needs permission', async () => {
  const requests = []
  const host = createSampleHost({ ask:({url}) => { requests.push(url); return false }, fetch:() => assert.fail('unexpected fetch') })
  const song = { id:'demo', samplePacks:{ version:1, defaults:true, sources:[], folders:[] } }
  const run = host.begin(song)
  await run.setup()
  assert.deepEqual(requests,[])
  const { sampleLocks } = run.snapshot()
  for (const [file,,hash] of manifests)
    assert.equal(sampleLocks.sources.find(s => s.sourceId === cdn+file).revision, hash)
  await verifyLocks({ ...song, sampleLocks })
  await assert.rejects(run.resolveSample('bd','tr808',2), /denied/)
  assert.deepEqual(requests, [find('rolandtr808_bd').choices[2].zone.urls[2]])
  assert.deepEqual(host.list(),[])
  assert.equal(host.stats().hits,0)
})
