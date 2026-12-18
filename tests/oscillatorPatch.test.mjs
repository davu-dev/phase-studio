import test from 'node:test'
import assert from 'node:assert/strict'
import { copySong, createStrudelSet, newFile, uid } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { historyFor } from '../src/studio/history.js'
import { checkPatch, knobValues } from '../src/studio/references.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { defaultOscillator, newPatch, validatePatch } from '../src/synthPatches.js'
import { glasswingExample, glasswingKit } from '../src/sound/glasswing.js'

const cycle = Array.from({ length:256 }, (_, i) => Math.sin(i * Math.PI / 128))
const blank = () => createStrudelSet('Test', [newFile('Test.strudel','s("bd")')])
const batch = (song, edit) => ({ projectId:song.id, revision:song.revision, edits:[edit] })

test('legacy patches keep their original shape and explicit unison and custom tables round-trip', () => {
  const p = newPatch()
  assert.deepEqual(validatePatch(JSON.parse(JSON.stringify(p))),p)
  assert.ok(!('voices' in p.oscA) && !('oscC' in p))
  p.oscD = { ...defaultOscillator('oscD'), enabled:true, table:'Custom', frames:[cycle.slice()],
    voices:7, spread:100, fm:11.5, ratio:.125, sync:8, skew:-.2, fold:.4, bend:.1, motion:'fold', lfo:-.6, env:1 }
  checkPatch(p)
  const copy = validatePatch(p)
  assert.deepEqual(copy,p)
  copy.oscD.frames[0][2] = .4
  assert.deepEqual(p.oscD.frames,[cycle])
  assert.equal(knobValues(p)['oscD.fm'],11.5)
  assert.equal(knobValues(p)['oscD.frames'],undefined)
  for (const invalid of [{ voices:2.2 }, { motion:'unknown' }, { sync:10 }, { fm:13 }, { env:'0' }, { spread:-1 }])
    assert.throws(() => checkPatch({ ...p, oscD:{ ...p.oscD, ...invalid } }), /oscillator control/)
})

test('malformed and oversized tables fail before audio or history sees them', () => {
  const p = newPatch()
  for (const frames of [undefined, [], Array(9).fill(cycle), [cycle.slice(1)], [Array(256)], [new Float32Array(cycle)],
    ...[NaN,Infinity,null,'0',1.01,-1.01].map(x => [[x,...cycle.slice(1)]])]) {
    const osc = { ...p.oscA, table:'Custom', frames }
    assert.throws(() => validatePatch({ ...p, oscA:osc }), /wavetable/)
    assert.throws(() => checkPatch({ ...p, oscC:{ ...osc, table:'Basic' } }), /wavetable/)
  }
  assert.throws(() => validatePatch({ ...p, oscC:null }), /oscillator C/)
  assert.throws(() => validatePatch({ ...p, oscD:[] }), /oscillator D/)
})

test('new patches and wave edits are independent of mutable inputs, undoable and can return to Auto', () => {
  const initial = blank()
  const p = newPatch()
  p.oscA = { ...p.oscA, table:'Custom', frames:[cycle.slice()], voices:5 }
  const song = applyBatch(initial,batch(initial,{ type:'add', targetId:initial.id, payload:{patch:p} }))
  p.oscA.frames[0][0] = .43
  const history = historyFor(song)
  const change = payload => history.dispatch(batch(history.current,{ type:'patch', targetId:p.id, payload }))
  const frames = [cycle.slice(),cycle.slice()]
  change({ oscA:{ voices:null }, oscC:{ ...defaultOscillator('oscC'), table:'Custom', enabled:true, frames } })
  frames[1][0] = .5
  const [after] = history.current.patches
  assert.deepEqual(after.oscA.frames,[cycle])
  assert.ok(!('voices' in after.oscA))
  assert.deepEqual(after.oscC.frames,[cycle,cycle])
  assert.throws(() => change({oscC:{ invalid:0 }}))
  assert.throws(() => change({oscA:{ frames:[] }}))
  assert.deepEqual(history.undo().patches,song.patches)
  assert.deepEqual(history.redo().patches,[after])
})

test('Glasswing preserves the source and compiles its custom patch and changing Strudel scans', async () => {
  const files = [glasswingExample, ...glasswingExample.layers].map(layer => newFile(layer.name,layer.code))
  const { media, ...kit } = await glasswingKit(uid())
  const song = copySong({ ...createStrudelSet('Glasswing',files), ...kit },uid)
  assert.equal(song.assets[0].id, media[0].asset.id)
  assert.deepEqual(song.patches[0].oscA.frames,kit.patches[0].oscA.frames)
  const score = await compileScore(scoreInput(song))
  const notes = score.events({start:0,end:15360},true).map(e => e.value).filter(e => e.s === 'glasswing')
  assert.deepEqual([...new Set(notes.map(n => n.wt))],[0,.2,.43,.1])
  assert.ok(notes.every(n => n.wtsync === 2 && n.wtdepth === .4))
})
