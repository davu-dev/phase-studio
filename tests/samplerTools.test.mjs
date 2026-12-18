import test from 'node:test'
import assert from 'node:assert/strict'
import { createStrudelSet, newFile, uid, copySong } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { renderedInstrument, sampleSounds } from '../src/sampler/instrument.js'
import { vowelExample, vowelKit } from '../src/sampler/vowels.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'

async function song() {
  const files = [vowelExample, ...vowelExample.layers].map(layer => newFile(layer.name, layer.code))
  const { media, ...kit } = await vowelKit(uid())
  return { ...createStrudelSet('Vowels',files), ...kit }
}

test('backups preserve recording references, slices and their step sequence', async () => {
  const original = await song()
  const copy = copySong(original,uid)
  const [p] = copy.instruments
  assert.notEqual(copy.sound, original.sound)
  assert.deepEqual(p.keymap, original.instruments[0].keymap)
  assert.deepEqual(p.steps, original.instruments[0].steps)
  assert.deepEqual(p.zones, original.instruments[0].zones)
  const change = fields => applyBatch(copy, { projectId:copy.id, revision:copy.revision,
    edits:[{ type:'instrument', targetId:p.id, payload:fields }] })
  assert.throws(() => applyBatch(copy, { projectId:copy.id, revision:copy.revision,
    edits:[{ type:'remove', targetId:p.keymap[0].assetId }] }))
  for (const bad of [{ low:-1 },{ high:128 },{ high:60,low:64 },{ minVelocity:0 },{ minVelocity:1.1 },
    { maxVelocity:128 },{ minVelocity:92,maxVelocity:50 },{ assetId:'missing' },{ rootHz:Infinity },{ other:42 }]) {
    assert.throws(() => change({ keymap:[{ ...p.keymap[0], ...bad }] }))
  }
  for (const bad of [{ semitones:25 },{ gain:NaN },{ pan:-2 },{ lowpass:20001 },{ reverse:1 },{ url:'test' }]) {
    const zones = p.zones.slice()
    zones[2] = { ...zones[2], padFx:{ ...zones[2].padFx, ...bad } }
    assert.throws(() => change({ zones }), /pad effects/)
  }
  for (const steps of [[null], ['missing',null,null,null], [null,'vox',null,null], Array(4)])
    assert.throws(() => change({ steps }), /sequence/)
  assert.throws(() => change({keymap:Array(65).fill(p.keymap[0])}), /64/)
})

test('sampler pads bypass key zones, retain independent edits and play in the example score', async () => {
  const original = await song()
  const voices = sampleSounds(original.instruments)
  assert.equal(voices[3].fineCents,-500)
  assert.equal(voices[8].reverse,true)
  assert.equal(voices[8].keymap,undefined)
  assert.equal(voices[1].reverse,false)
  const score = await compileScore(scoreInput(original))
  const events = score.events({start:0,end:3840},true)
  assert.deepEqual(events.filter(e => e.value.s?.startsWith('vox_')).map(e => e.value.s),
    voices[0].steps.filter(Boolean))
  const keys = events.filter(e => e.value.s === 'vox')
  assert.ok(keys.some(e => e.value.velocity < .6))
  assert.ok(keys.some(e => e.value.velocity > .7))
})

test('a shortened sampler take rescales the source trim and loop without inheriting stale selectors', async () => {
  const original = await song()
  const [p] = original.instruments
  Object.assign(p, { mode:'sustain', trimFrames:{ start:3000, end:7000 },
    loopFrames:{ start:3100, end:5100 }, crossfadeFrames:500, fadeOutFrames:100, reverse:true })
  const take = renderedInstrument(p, { ...original.assets[0], id:'take', frames:1000 }, 'Take','take',uid())
  assert.deepEqual(take.trimFrames,{ start:0, end:1000 })
  assert.deepEqual(take.loopFrames,{ start:25, end:525 })
  assert.equal(take.crossfadeFrames,125)
  assert.equal(take.fadeOutFrames,25)
  assert.equal(take.reverse,true)
  assert.equal(take.rootHz,p.rootHz)
  assert.deepEqual(take.zones,[])
  assert.equal(take.keymap,undefined)
  assert.equal(take.steps,undefined)
})
