import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newPatch, validatePatch } from '../src/synthPatches.js'
import { checkPatch, knobValues } from '../src/studio/references.js'
import { applyBatch } from '../src/studio/edits.js'
import { createStrudelSet, newFile } from '../src/project.js'
import { noiseSamples } from '../src/sound/auxiliary.js'

test('sub and noise remain optional and survive strict project edits and validation', () => {
  const p = newPatch()
  assert.equal('subLevel' in p, false)
  assert.equal('noiseColor' in p, false)
  let song = createStrudelSet('Aux', [newFile('Aux.strudel', 's("bd")')])
  const edit = (type, targetId, payload) => applyBatch(song, {
    revision: song.revision, projectId: song.id, edits: [{ type, targetId, payload }],
  })
  song = edit('add', song.id, { patch: p })
  const fields = { subEnabled: true, subLevel: .16, subShape: 'triangle', subOctave: -2,
    noiseEnabled: true, noiseColor: 'pink', noiseLevel: .05 }
  const next = edit('patch', p.id, fields).patches[0]
  assert.deepEqual(validatePatch(next), { ...p, ...fields })
  assert.equal(knobValues(next).noiseLevel, .05)
  for (const bad of [{subEnabled: 1}, {subShape:'noise'}, {subLevel:2}, {subOctave:0}, {noiseColor:'green'}, {noiseLevel:-1}])
    assert.throws(() => checkPatch({ ...next, ...bad }))
})

test('seeded noise is bounded and gets progressively darker from white through pink to brown', () => {
  const roughness = ['white','pink','brown'].map(color => {
    const a = noiseSamples(color, 48000)
    assert.deepEqual(a, noiseSamples(color, 48000))
    assert.ok(a.every(v => Math.abs(v) <= 1))
    const power = a.reduce((s,v) => s+v*v, 0)
    assert.ok(power > 20)
    return a.reduce((s,v,i) => s + (v - (a[i-1] ?? v))**2, 0) / power
  })
  assert.ok(roughness[0] > roughness[1] && roughness[1] > roughness[2])
})
