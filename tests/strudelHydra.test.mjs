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

test('Hydra audio bins are numeric descriptors, media requests describe one local texture only', async () => {
  const scope = {}
  const binding = installHydra({}, scope)
  await scope.initHydra({ detectAudio: true })
  scope.s0.initCam()
  scope.src(scope.s0).rotate(scope.a.fft[2]).out()
  const scene = structuredClone(binding.scene)
  assert.equal(scene.audio, 'mix')
  assert.equal(scene.media, 'camera')
  assert.deepEqual(scene.outputs[0][1][1], { band: 2 })
  assert.throws(() => scope.s0.initVideo('https://example.org/clip.mp4'))
  assert.throws(() => scope.s1.initCam())
  await scope.initHydra({ detectAudio: 'mic' })
  scope.s0.initScreen()
  assert.equal(binding.scene.media, 'screen')
  assert.equal(binding.scene.audio, 'mic')
  scope.clearHydra()
  assert.equal(scope.a, undefined)
})

test('logarithmic bands preserve low-frequency peaks and include the last FFT bin', async () => {
  const { frequencyBands } = await import('../src/platform/sensors.js')
  const bytes = new Uint8Array(512)
  bytes[1] = 255
  bytes[511] = 153
  assert.deepEqual(frequencyBands(bytes), [1, 0, 0, 0, 0, 0, 0, 0.6])
})

test('a screen grant arriving after Stop releases every track and never requests audio', async () => {
  const { openVisualMedia } = await import('../src/platform/sensors.js')
  const control = new AbortController()
  let stopped = 0,
    options
  const env = {
    navigator: {
      mediaDevices: {
        async getDisplayMedia(request) {
          options = request
          control.abort()
          return { getTracks: () => [{ stop: () => stopped++ }, { stop: () => stopped++ }] }
        },
      },
    },
  }
  await assert.rejects(
    openVisualMedia('screen', control.signal, () => {}, env),
    { name: 'AbortError' },
  )
  assert.equal(stopped, 2)
  assert.deepEqual(options, { video: true, audio: false })
})
