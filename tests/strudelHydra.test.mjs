import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installHydra } from '../src/strudel/hydra.js'

test('Hydra records a serializable graph only after init, with bounded local sources', async () => {
  const scope = { shape: 42 }
  const binding = installHydra({}, scope)
  assert.equal(binding.scene, undefined)
  assert.equal(scope.shape, 42)
  const { synth } = await scope.initHydra({ feedStrudel: true })
  scope.osc(12, 0.2).modulate(scope.noise(3)).blend(scope.src(scope.s0), 0.3).out(scope.o1)
  synth.render(scope.o1)
  assert.equal(binding.scene.display, 1)
  assert.equal(structuredClone(binding.scene).outputs[1][1][0], 'modulate')
  assert.throws(() => scope.s0.initCam(), /media/i)
  assert.throws(() => scope.osc(() => 1).out(), /callback/i)
  scope.clearHydra()
  assert.equal(binding.scene, undefined)
  assert.equal(scope.shape, 42)
})
