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
  const offset = 2
  scope.osc(({ time }) => time + offset).out()
  assert.deepEqual(structuredClone(binding.scene).outputs[0][0][1], { callback: 0 })
  assert.deepEqual(binding.frame({ time: 3 }), [5])
  scope.shape(() => NaN).out()
  assert.throws(() => binding.frame({ time: 4 }), /finite/i)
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

const shader = {
  name: 'prism_2',
  type: 'src',
  inputs: [{ name: 'amount', type: 'float', default: 0.5 }],
  glsl: 'return vec4(amount, _st.y, 0., 1.);',
}

test('setFunction registers sources and chain methods in a single global or scoped Hydra run', async () => {
  const scope = {}
  const api = installHydra({}, scope)
  await scope.initHydra()
  scope.setFunction({ ...shader, extra: () => {} })
  scope.setFunction({ name: 'tint', type: 'color', glsl: 'return _c0.bgra;' })
  scope.prism_2(1).tint().out()
  const scene = structuredClone(api.scene)
  assert.deepEqual(scene.shaders[0], shader)
  assert.deepEqual(scene.outputs[0], [['prism_2', 1], ['tint']])
  const { synth } = await scope.initHydra({ makeGlobal: false })
  synth.setFunction(shader)
  synth.prism_2().out()
  assert.equal(scope.prism_2, undefined)
  assert.equal(scope.setFunction, undefined)
  assert.equal(synth.osc().tint, undefined)
  assert.equal(api.scene.shaders.length, 1)
})

test('shader names, inputs, body and size are bounded and cannot replace runtime methods', async () => {
  const scope = {}
  installHydra({}, scope)
  await scope.initHydra()
  for (const change of [
    { name: 'constructor' },
    { name: 'out' },
    { name: 'solid' },
    { name: 'a()' },
    { inputs: [{ name: 'float', type: 'float', default: () => 1 }] },
    { type: 'renderpass' },
    { glsl: 'for(;;){} return vec4(0.);' },
    { glsl: '#define never 1' },
    { glsl: shader.glsl.repeat(500) },
    { glsl: () => 1 },
  ])
    assert.throws(() => scope.setFunction({ ...shader, ...change }), /shader/i)
  scope.setFunction(shader)
  assert.throws(() => scope.setFunction(shader), /shader/i)
})

test('remote Hydra media is a single HTTPS descriptor, never a script or arbitrary element', async () => {
  const scope = {}
  const api = installHydra({}, scope)
  for (const kind of ['Image', 'Video']) {
    await scope.initHydra()
    const configure = scope.s0['init' + kind]
    for (const url of ['data:text/plain,hello', 'http://example.org/', 'https://a:b@example.org', '/file'])
      assert.throws(() => configure(url), /HTTPS/i)
    assert.throws(() => scope.s0.init({ src: {} }))
    assert.throws(() => scope.s1.initImage('https://example.org/img.png'))
    configure('https://Example.org/media')
    assert.equal(api.scene.media, kind.toLowerCase())
    assert.equal(api.scene.url, 'https://example.org/media')
    assert.throws(() => scope.s0.initCam(), /one media/i)
  }
})

test('remote media host refuses redirects, wrong MIME and oversized headers or streams before decode', async () => {
  const { openRemoteMedia } = await import('../src/platform/visualMedia.js')
  const url = 'https://media.example/photo.png'
  for (const [type, length, redirected, size, message] of [
    ['image/png', 16, true, 16, /redirect/i],
    ['image/svg+xml', 16, false, 16, /type/i],
    ['image/png', 50e6, false, 16, /MiB/],
    ['image/png', 0, false, 9e6, /MiB/],
    ['image/png', 16, false, 16, /invalid/i],
  ]) {
    const env = {
      async fetch(address, options) {
        assert.equal(address, url)
        assert.equal(options.mode, 'cors')
        assert.equal(options.credentials, 'omit')
        assert.equal(options.redirect, 'error')
        assert.equal(options.referrerPolicy, 'no-referrer')
        assert.equal(options.cache, 'no-store')
        return {
          url,
          ok: true,
          redirected,
          headers: new Headers({ 'Content-Type': type, 'Content-Length': String(length) }),
          body: new Response(new Uint8Array(size)).body,
        }
      },
    }
    const control = new AbortController()
    await assert.rejects(
      openRemoteMedia('image', url, control.signal, () => {}, env),
      message,
    )
  }
})

test('a video exceeding the size limit releases its URL without starting the decoder', async () => {
  const { openRemoteMedia } = await import('../src/platform/visualMedia.js')
  let played = false,
    revoked
  const video = {
    videoWidth: 8192,
    videoHeight: 8192,
    set src(value) {
      queueMicrotask(() => this.onloadedmetadata())
    },
    play() {
      played = true
    },
    removeAttribute() {},
    pause() {},
    load() {},
  }
  const env = {
    fetch: async () =>
      new Response(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), { headers: { 'Content-Type': 'video/webm' } }),
    document: { createElement: () => video },
    URL: {
      createObjectURL: () => 'blob:clip',
      revokeObjectURL: (value) => {
        revoked = value
      },
    },
  }
  await assert.rejects(
    openRemoteMedia('video', 'https://media.example/clip', new AbortController().signal, () => {}, env),
    /megapixels/,
  )
  assert.equal(played, false)
  assert.equal(revoked, 'blob:clip')
})

test('only reachable callbacks run once, including shared nested chains and replaced outputs', async () => {
  const scope = {}
  const api = installHydra({}, scope)
  await scope.initHydra()
  scope.osc(() => NaN)
  scope.osc(() => NaN).out()
  scope.solid().out()
  assert.deepEqual(api.frame({}), [])
  let count = 0
  const branch = scope.noise(() => ++count)
  scope.solid().modulate(branch).out(scope.o1)
  scope.shape().blend(branch).out()
  assert.deepEqual(api.frame({}), [1])
  assert.equal(api.scene.callbacks, 1)
  assert.deepEqual(structuredClone(api.scene).outputs[0][1][1].chain[0][1], { callback: 0 })
  scope.solid().out(scope.o1)
  assert.deepEqual(api.frame({}), [2])
  scope.solid().out()
  assert.deepEqual(api.frame({}), [])
})

test('custom vector input lengths match the declared shader type', async () => {
  const scope = {}
  installHydra({}, scope)
  await scope.initHydra()
  scope.setFunction({ ...shader, inputs: [{ name: 'v', type: 'vec2', default: [0, 0] }] })
  assert.throws(() => scope.prism_2([1, 2, 3]), /vec2/)
  assert.throws(() => scope.prism_2([NaN, 0]), /vec2/)
})
