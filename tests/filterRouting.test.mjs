import test from 'node:test'
import assert from 'node:assert/strict'
import { createStrudelSet,newFile,uid } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { checkPatch } from '../src/studio/references.js'
import { exportProjectV2,restoreProjectV2 } from '../src/studio/song.js'
import { newPatch,validatePatch,oscillatorRoutes } from '../src/synthPatches.js'
import { newDesign,modEnvelopes,modulationRoute,checkDesign } from '../src/workshop/model.js'

test('legacy patches omit new controls and separate contour banks do not share defaults', () => {
  const old = { ...newPatch('Original'), design:newDesign() }
  const copy = validatePatch(JSON.parse(JSON.stringify(old)))
  assert.deepEqual(copy, old)
  assert.equal(Object.hasOwn(copy.oscA,'route'),false)
  assert.equal(Object.hasOwn(copy,'subRoute'),false)
  const defaults = modEnvelopes(old.design)
  defaults[0].attack=3.9
  assert.notEqual(modEnvelopes()[0].attack,3.9)
  assert.ok(!Object.hasOwn(old.design,'envelopes'))
  for (const route of Object.keys(oscillatorRoutes)) {
    const patch = { ...old, oscA:{...old.oscA,route}, subRoute:route, noiseRoute:route }
    assert.deepEqual(validatePatch(patch),patch)
  }
})

test('source routing and envelope settings survive an atomic edit and a project backup', () => {
  const patch = newPatch('Route')
  const song = createStrudelSet('Test', [newFile('Keys.strudel','note("a3").s("route")')])
  song.patches = [patch]
  const design = newDesign()
  design.envelopes = modEnvelopes()
  design.envelopes[1].attack = 3.25
  design.routes = ['env2','env3'].map(key=>modulationRoute(design,key,'pan').route)
  const payload = { oscA:{ route:'filter2' }, oscB:{route:'parallel'}, subRoute:'bypass', noiseRoute:'filter1', design }
  const next = applyBatch(song,{projectId:song.id,revision:song.revision,edits:[{type:'patch',targetId:patch.id,payload}]})
  assert.equal(song.patches[0].oscA.route,undefined)
  const restored = restoreProjectV2(JSON.parse(JSON.stringify(exportProjectV2(next))),uid).patches[0]
  assert.deepEqual(restored,{...patch,...payload,id:restored.id,oscA:{...patch.oscA,route:'filter2'},oscB:{...patch.oscB,route:'parallel'}})
})

test('reject malformed routes and invalid or partial envelopes before rendering', () => {
  const patch = newPatch('Invalid')
  for (const route of [true,'env','__proto__',['parallel'],null,'F2']) {
    assert.throws(()=>checkPatch({...patch, oscA:{...patch.oscA,route}}))
    assert.throws(()=>checkPatch({...patch,subRoute:route}))
  }
  const [a,b]=modEnvelopes()
  for (const envelopes of [[],[a],[a,b,a],false,[{},b],[{...a,sustain:-1},b],[a,{...b,attack:5}],
    [a,{...b,decay:Infinity}],[a,{...b,release:9}],[{...a,shape:1},b]])
    assert.throws(()=>checkDesign({...newDesign(),envelopes}))
})
