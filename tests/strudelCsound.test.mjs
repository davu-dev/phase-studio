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

test('live return compensation uses measured frames at the active rate, with explicit override', async () => {
  const { liveOffset, measuredReturn } = await import('../src/strudel/csound.js')
  for (const sampleRate of [44100, 48000]) {
    const calibration = measuredReturn(sampleRate, [901, 4000, 899, 900, -1])
    assert.equal(calibration.latencyFrames, 900)
    assert.equal(liveOffset(2300 / sampleRate, calibration), 1400 / sampleRate)
    assert.equal(liveOffset(.001, calibration), 0)
    assert.equal(liveOffset(.125, { ...calibration, latencyMs: 25 }), .1)
  }
  assert.equal(measuredReturn(44100, [NaN, -1, 9000]), undefined)
})

test('captured Csound edits preserve p-fields, gate duration and timing after restore', async () => {
  const { editCsoundNote, configureCaptures } = await import('../src/arrange/csoundNotes.js')
  const { checkPlayed, playedEvents } = await import('../src/arrange/played.js')
  const row = { seconds: .1, cps: .5, duration: 1, gate: 2, csound: { frequency: 440, instrument: 'organ', midi: false },
    value: { gain: .25, note: 'a4', cutoff: 880 }, whole:['0','1'], part:['0','1'] }
  const performance = { version: 1, seconds: 2, events: [row, {...row, seconds:.5}], tempoHistory:[{seconds:0, cycle:0, cps:.5}],
    mix:[{seconds:0,volume:.8}], inputs:[], revisions:[] }
  const edited = editCsoundNote(performance, { index:0, seconds:.75, frequency:220, duration:.5, gain:.75, instrument:'triangle' })
  assert.equal(row.csound.frequency, 440)
  assert.equal(edited.events[1].value.cutoff, 880)
  assert.equal(edited.events[0].seconds, .5)
  const clip = { id: 'clip', trackId: 'track', patternId: 'pat', start:0, offset:0, performance:JSON.parse(JSON.stringify(edited)) }
  checkPlayed(clip.performance)
  const [,,note] = [...playedEvents(clip, 1920, 3840, true, 120, new Set())]
  assert.equal(note.silent, true)
  assert.match(scoreLine(note, 0), /^i "triangle" 0 0.25 220 0.15/)
  for (const change of [{instrument:'bad"\n'}, {frequency:-1}, {duration:0}, {seconds:2}, {instrument:'Unknown'}])
    assert.throws(() => editCsoundNote(performance, {index:0, ...change}))
  const metadata = {}
  clip.performance.orchestra = 'instr Lead\nendin'
  await assert.rejects(configureCaptures(metadata, [clip], async () => false), /permission denied/)
  await configureCaptures(metadata,[clip],async text => text === clip.performance.orchestra)
  assert.equal(metadata.csound.captures.get('clip').orchestra, clip.performance.orchestra)
})

test('sequential Csound placements reuse a stream, isolating overlaps, tracks and orchestras', async () => {
  const { returnSlots } = await import('../src/arrange/csoundNotes.js')
  const row = {trackId:'one', orchestra:'lead', length:960, fixedVolume:.75}
  const captures = new Map(Array.from({length:9}, (_, i) => ['clip'+i, {...row, start:i*960}]).reverse())
  captures.set('overlap', {...row,start:480})
  captures.set('other track', {...row,start:1920,trackId:'two'})
  captures.set('other code', {...row,start:2880,orchestra:'pad'})
  captures.set('muted', {...row,start:9600,fixedVolume:0})
  captures.set('automated', {...row,start:10560,fixedVolume:null})
  captures.set('automated again', {...row,start:11520,fixedVolume:null})
  const slots = returnSlots(captures)
  for (let i = 0; i < 9; i++) assert.equal(slots.get('clip'+i), 'clip0')
  assert.equal(new Set(slots.values()).size, 7)
  assert.throws(() => returnSlots(new Map([...captures.keys()].map(id => [id, {...row,start:0}]))), /eight/)
})
