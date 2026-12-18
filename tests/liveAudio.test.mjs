import test from 'node:test'
import assert from 'node:assert/strict'
import { liveContext, recoverAudio, releaseAudio, startTransport } from '../src/liveAudio.js'

class TestContext extends EventTarget {
  state = 'suspended'
  initialSession = navigator.audioSession?.type
  resumes = 0
  async resume() {
    this.resumes++
    this.state = 'running'
    this.dispatchEvent(new Event('statechange'))
  }
}

test('both outputs use the playback category from the first tap until the last fade', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const session = { type: 'auto' }
  globalThis.AudioContext = TestContext
  globalThis.document = { hidden: false }
  Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session })
  t.after(() => {
    delete globalThis.AudioContext
    delete globalThis.document
    delete navigator.audioSession
  })

  recoverAudio()
  assert.equal(session.type, 'auto')
  const ctx = liveContext('preview')
  assert.equal(ctx.initialSession, 'playback')
  releaseAudio('preview', 2000)
  // Some touch devices grant audio only after the key has been released.
  recoverAudio()
  assert.equal(ctx.resumes, 1)
  assert.equal(liveContext('transport'), ctx)
  await startTransport(ctx, new AbortController().signal)
  assert.equal(ctx.resumes, 1)
  t.mock.timers.tick(2100)
  assert.equal(session.type, 'playback')

  ctx.state = 'interrupted'
  document.hidden = true
  recoverAudio()
  assert.equal(ctx.resumes, 1)
  document.hidden = false
  recoverAudio()
  assert.equal(ctx.resumes, 2)
  releaseAudio('transport')
  liveContext('transport')
  t.mock.timers.tick(200)
  assert.equal(session.type, 'playback')
  releaseAudio('transport')
  t.mock.timers.tick(200)
  assert.equal(session.type, 'auto')
  ctx.state = 'suspended'
  recoverAudio()
  assert.equal(ctx.resumes, 2)

  ctx.state = 'closed'
  delete navigator.audioSession
  const next = liveContext('transport')
  assert.notEqual(next, ctx)
  await startTransport(next, new AbortController().signal)
  assert.equal(next.state, 'running')
  releaseAudio('transport')
  t.mock.timers.tick(200)
})

test('Stop and a timeout each release a pending Play, and another tap can recover', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = new TestContext()
  ctx.resume = () => new Promise(() => {})
  const control = new AbortController()
  const pending = startTransport(ctx, control.signal)
  control.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  const blocked = startTransport(ctx, new AbortController().signal)
  t.mock.timers.tick(3100)
  await assert.rejects(blocked, /Tap Play/)
  const retry = startTransport(ctx, new AbortController().signal)
  ctx.state = 'running'
  ctx.dispatchEvent(new Event('statechange'))
  await retry
})

test('hardware input keeps the shared session in play-and-record until the last stream closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const session = { type: 'auto' }
  globalThis.AudioContext = TestContext
  globalThis.document = { hidden: false }
  Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session })
  t.after(() => {
    delete globalThis.AudioContext
    delete globalThis.document
    delete navigator.audioSession
  })
  // Keep the context independent from other tests in this module.
  const audio = await import('../src/liveAudio.js?input')
  const ctx = audio.liveContext('line', { input: true })
  assert.equal(ctx.initialSession, 'play-and-record')
  assert.equal(audio.liveContext('transport'), ctx)
  audio.liveContext('mic', { input: true })
  session.type = 'auto'
  audio.recoverAudio()
  assert.equal(session.type, 'play-and-record')
  audio.releaseAudio('line')
  assert.equal(session.type, 'play-and-record')
  audio.releaseAudio('mic')
  assert.equal(session.type, 'playback')
  audio.releaseAudio('transport')
  t.mock.timers.tick(200)
  assert.equal(session.type, 'auto')
  audio.liveContext('mic', { input: true })
  audio.releaseAudio('mic')
  assert.equal(session.type, 'auto')
})

test('cancelling a pending microphone analysis frees the capture category before a late grant', async t => {
  const { openSensor } = await import('../src/platform/sensors.js')
  const session = { type: 'auto' }
  globalThis.AudioContext = TestContext
  Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session })
  t.after(() => {
    delete globalThis.AudioContext
    delete navigator.audioSession
  })
  const control = new AbortController()
  let grant, stopped = 0
  const mediaDevices = { getUserMedia: () => new Promise(resolve => { grant = resolve }) }
  const pending = openSensor({ navigator: { mediaDevices } }, 'micLevel', control.signal)
  await Promise.resolve()
  assert.equal(session.type, 'play-and-record')
  control.abort()
  assert.equal(session.type, 'auto')
  grant({ getTracks: () => [{ stop: () => { stopped++ } }] })
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(stopped, 1)
})
