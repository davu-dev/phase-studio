import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreLine } from '../src/strudel/csound.js'

test('Csound p-fields preserve frequency, fractional MIDI, duration and gain conventions', () => {
  const event = {
    csound: { instrument: 'organ', frequency: 440 },
    value: { note: 'a4', gain: 0.5 },
    gate: 0.5,
    cps: 0.5,
  }
  assert.match(scoreLine(event, 0.1), /^i "organ" 0.1 0.25 440 0.1 "note\/a4/)
  event.csound = { instrument: 1, frequency: 445, midi: true }
  assert.match(scoreLine(event, 0.2), /^i 1 0.2 0.25 69\.1\d+ 57\.15/)
  event.csound.instrument = 'bad"\\n'
  assert.throws(() => scoreLine(event, 0.1))
})

test('track setup shares orchestra definitions, compensates live latency and clips resumed gates', async () => {
  const { installCsound, liveOffset } = await import('../src/strudel/csound.js')
  class Pattern { withHap() { return this } }
  let file = 'keys'
  const settings = installCsound({ Pattern, isPattern: () => false }, () => file)
  globalThis.loadCsound('instr tone\nendin')
  new Pattern().csound('tone')
  file = 'bass'
  new Pattern().csound('tone')
  globalThis.setCsoundLatency(25)
  assert.deepEqual(settings().fileIds, ['keys', 'bass'])
  assert.equal(liveOffset(0.125, settings()), 0.1)
  assert.equal(liveOffset(0.01, settings()), 0)
  assert.throws(() => globalThis.setCsoundLatency(-10))
  const event = { csound: { instrument: 'tone', frequency: 440 }, value: {}, gate: 2, cps: 0.5 }
  assert.match(scoreLine({ ...event, elapsed: 0.25 }, 0), /^i "tone" 0 0.75 /)
  assert.match(scoreLine({ ...event, gateLimit: 0.125 }, 0), /^i "tone" 0 0.125 /)
  assert.equal(scoreLine({ ...event, elapsed: 1.5 }, 0), null)
})

test('remote orchestra requires URL approval followed by exact source review on every evaluation', async () => {
  const { orchestraLoader } = await import('../src/platform/orchestras.js')
  const url = 'https://orchestra.example/tone.orc'
  const body = 'instr Tone\nendin'
  const actions = []
  const host = {
    signal: new AbortController().signal,
    ask: ({ orchestra, text }) => { actions.push([orchestra, text]); return true },
    fetch: async (target, options) => {
      actions.push(['network', target])
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'error')
      assert.equal(options.referrerPolicy, 'no-referrer')
      assert.equal(options.cache, 'no-store')
      return new Response(body)
    },
  }
  const load = orchestraLoader(host)
  assert.equal(await load(url), body)
  await assert.rejects(load(url))
  assert.deepEqual(actions, [['fetch', undefined], ['network', url], ['review', body]])
  await assert.rejects(orchestraLoader({ ...host, ask: () => false })(url))
  assert.equal(actions.length, 3)
  await assert.rejects(orchestraLoader({ ...host, ask: ({ orchestra }) => orchestra === 'fetch' })(url))
  assert.equal(actions.length, 4)
  for (const target of ['http://test.example/x', 'https://name:pass@test.example/x', url + '?token=abc'])
    await assert.rejects(orchestraLoader(host)(target))
  assert.equal(actions.length, 4)
  await assert.rejects(orchestraLoader({ ...host, fetch: async () => new Response('x'.repeat(65537)) })(url), /64 KiB/)
  assert.equal(actions.length, 5)
})
