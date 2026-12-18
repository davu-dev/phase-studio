import test from 'node:test'
import assert from 'node:assert/strict'
import { connectMidi } from '../src/platform/midi.js'
import { createDevices } from '../src/platform/devices.js'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'
import { performancePlan } from '../src/strudel/performance.js'

function midiHost() {
  const keys = { id: 'keys', name: 'Keyboard' }
  const pad = { id: 'pad', name: 'Pads' }
  const output = (id) => ({
    id,
    name: 'Synth ' + id,
    sent: [],
    send(bytes, time) { this.sent.push([bytes, time]) },
    clear() { this.sent.push('clear') },
  })
  const left = output('L'), right = output('R')
  const access = {
    inputs: new Map([[keys.id, keys], [pad.id, pad]]),
    outputs: new Map([[left.id, left], [right.id, right]]),
  }
  const grants = []
  const env = {
    navigator: {
      async requestMIDIAccess({ sysex }) {
        grants.push(sysex)
        access.sysexEnabled = sysex
        return access
      },
    },
  }
  return { env, keys, pad, left, right, grants, access }
}

test('only selected ports receive MIDI, keep their indexes and release held notes independently', async (t) => {
  const { env, keys, pad, left, right, access } = midiHost()
  const midi = await connectMidi(env.navigator, () => {})
  t.after(() => midi.dispose())
  midi.select('input', keys.id)
  midi.select('output', left.id)
  const event = { value: { note: 60 }, gate: 0.5 }
  assert.throws(() => midi.send(event, 10, { midiport: 1 }), /select/i)
  midi.togglePort('input', pad.id, true)
  midi.togglePort('output', right.id, true)
  keys.onmidimessage({ data: [176, 7, 65] })
  pad.onmidimessage({ data: [176, 7, 120] })
  pad.onmidimessage({ data: [144, 62, 110] })
  const data = midi.read(true)
  assert.equal(data.cc[7], 65 / 127)
  assert.equal(data.keys.length, 0)
  assert.equal(data.ports[1].cc[7], 120 / 127)
  assert.equal(data.ports[1].keys[0].note, 62)
  assert.equal(midi.read(true).ports[1].keys.length, 0)
  assert.throws(() => midi.send(event, 10, { midiport: 'Synth' }), /ambiguous/i)
  midi.send(event, 10)
  midi.send({ ...event, value: { note: 65, midichan: 3 } }, 20, { midiport: 'Synth R' })
  assert.deepEqual(left.sent[0], [[144, 60, 114], 10])
  assert.deepEqual(right.sent[0], [[146, 65, 114], 20])
  left.state = 'disconnected'
  access.onstatechange()
  assert.ok(left.sent.includes('clear'))
  assert.ok(left.sent.some(([b]) => b?.[0] === 128 && b[1] === 60))
  assert.equal(midi.send(event, 10), false)
  assert.throws(() => midi.send(event, 10, { midiport: 0 }), /select/i)
  midi.send(event, 30, { midiport: 1 })
  midi.panic()
  assert.ok(right.sent.includes('clear'))
  assert.ok(right.sent.some(([b]) => b?.[0] === 130 && b[1] === 65))
  assert.ok(right.sent.some(([b]) => b?.[0] === 178 && b[1] === 64))
  left.state = 'connected'
  access.onstatechange()
  assert.equal(midi.snapshot().output, '')
  const late = pad.onmidimessage
  midi.togglePort('input', pad.id, false)
  late({ data: [144, 67, 90] })
  assert.equal(pad.onmidimessage, null)
  assert.equal(midi.read(true).ports.length, 1)
})

test('SysEx requires a separate host grant and validates the whole event before sending', async (t) => {
  const { env, left, grants } = midiHost()
  const event = { value: { note: 60, sysexid: 125, sysexdata: [1, 2] }, gate: 1 }
  const basic = await connectMidi(env.navigator, () => {})
  basic.select('output', left.id)
  assert.throws(() => basic.send(event, 100, { sysex: true }), /exclusive/i)
  assert.deepEqual(left.sent, [])
  basic.dispose()
  const midi = await connectMidi(env.navigator, () => {}, { sysex: true })
  t.after(() => midi.dispose())
  midi.select('output', left.id)
  assert.deepEqual(grants, [false, true])
  const before = left.sent.length
  for (const sysexdata of [[256], [0xf7], [-1], [0.5], Array(4097).fill(0)]) {
    assert.throws(() => midi.send({ ...event, value: { ...event.value, sysexdata } }, 100), /SysEx/i)
    assert.equal(left.sent.length, before)
  }
  midi.send(event, 150)
  assert.deepEqual(left.sent.at(-1), [[0xf0, 125, 1, 2, 0xf7], 150])
  midi.send({ value: { midicmd: ['sysex', [0, 1, 2], [3]] } }, 200)
  assert.deepEqual(left.sent.at(-1), [[0xf0, 0, 1, 2, 3, 0xf7], 200])
})

test('24 PPQN drives one clock, supports song position and Continue, and retires lost inputs', async (t) => {
  const { env, keys, pad, left, access } = midiHost()
  const host = createDevices(env)
  t.after(() => host.disconnect())
  const commands = []
  host.onTransport((cmd) => {
    commands.push(cmd)
    if (cmd === 'stop') host.stop()
  })
  await host.open('midi')
  host.select('input', keys.id)
  host.select('output', left.id)
  host.togglePort('input', pad.id, true)
  let timeStamp = performance.now()
  const receive = (...data) => keys.onmidimessage({ data, timeStamp })
  function pulses(count, bpm = 120) {
    for (let i = 0; i < count; i++) {
      receive(248)
      timeStamp += 60000 / (24 * bpm)
    }
  }
  receive(250)
  pulses(8)
  assert.equal(host.midiClock(), null)
  host.setClock(true)
  host.followClock(true)
  assert.equal(host.snapshot().clock, false)
  assert.throws(() => host.midiClock(), /waiting/i)
  pad.onmidimessage({ data: [250] })
  pulses(8)
  assert.deepEqual(commands, [])
  receive(250)
  pulses(25)
  const clock = host.midiClock()
  assert.deepEqual(commands, ['start'])
  assert.ok(Math.abs(clock.state.cps - 0.5) < 1e-6)
  assert.equal(clock.state.cycle, 0.25)
  pulses(24, 90)
  assert.ok(Math.abs(clock.state.cps * 240 - 90) < 1e-5)
  receive(252)
  assert.deepEqual(commands, ['start', 'stop'])
  assert.throws(() => clock.check(), /clock/i)
  receive(242, 16, 0)
  receive(251)
  pulses(7)
  assert.equal(host.midiClock().state.cycle, 1 + 6 / 96)
  assert.deepEqual(commands, ['start', 'stop', 'continue'])
  const stale = keys.onmidimessage
  keys.state = 'disconnected'
  access.onstatechange()
  assert.equal(commands.at(-1), 'stop')
  assert.equal(host.midiClock(), null)
  stale({ data: [250] })
  assert.equal(commands.at(-1), 'stop')
  assert.equal(keys.onmidimessage, null)
  assert.match(host.snapshot().message, /disconnect/i)
})

test('an explicitly selected named and indexed controller reach different worker patterns', async (t) => {
  const worker = await startLanguage(new AbortController().signal)
  t.after(() => worker.close())
  const source = `const wheel=await midin('Pads')
const piano=await midikeys(0)
$: note("e4").gain(wheel(7)).midi('Synth R')
$: piano(.25).s("sine")`
  await worker.request({
    run: 1,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{ id: 'f', kind: 'code', source }] },
  })
  const inputs = {
    _devices: { midi: { cc: { 7: 0.1 }, keys: [], ports: [
      { index: 0, name: 'Keyboard', cc: {}, keys: [{ note: 68, velocity: 0.8, midichan: 1 }] },
      { index: 1, name: 'Pads', cc: { 7: 0.8 }, keys: [] },
    ] } },
  }
  const reset = { cycle: 0, seconds: 0, cps: 0.5 }
  const { events } = await worker.request({ timing: { live: true, inputs, reset, seconds: 0.2 } })
  const event = events.find((e) => e.external)
  assert.equal(event.value.gain, 0.8)
  assert.equal(event.external[0].midiport, 'Synth R')
  assert.equal(events.filter((e) => e.value.note === 68).length, 1)
})

test('remote MIDI maps are explicit, bounded JSON, aliased and retired on disconnect', async (t) => {
  const { env, left } = midiHost()
  const calls = []
  env.fetch = async (url, options) => {
    calls.push({ url, options })
    return new Response('{"synth":{"lpf":{"ccn":74,"min":0,"max":2000},"gain":7}}')
  }
  const host = createDevices(env)
  const worker = await startLanguage(new AbortController().signal)
  t.after(() => { worker.close(); host.disconnect() })
  await host.open('midi')
  host.select('output', left.id)
  const source = `await midimaps('github:owner/instrument')
$: note("c4").lpf(1000).gain(0.25).midimap('synth').midi()`
  await worker.request({
    run: 3,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{ id: 'f', kind: 'code', source }] },
  })
  const reset = { cycle: 0, seconds: 0, cps: 0.5 }
  async function scheduled() {
    const inputs = host.inputs()
    const { events } = await worker.request({ timing: { live: true, inputs, reset, seconds: 0.2 } })
    return events.map((e) => ({ ...e, start: e.seconds }))
  }
  const run = () => ({ plan: { dynamic: true }, origin: 0, until: 0.2, program: { generation: 3 } })
  host.commit(run(), await scheduled(), 0)
  assert.equal(left.sent.length, 0)
  assert.match(host.snapshot().message, /map/i)
  assert.equal(calls.length, 0)
  await host.open('midiMap', 'github:owner/instrument')
  assert.equal(calls[0].url, 'https://raw.githubusercontent.com/owner/instrument/main/midimap.json')
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.redirect, 'error')
  const events = await scheduled()
  host.commit(run(), events, 0)
  assert.deepEqual(left.sent.map(([b]) => b).slice(0, 2), [[176, 74, 64], [176, 7, 32]])
  host.close('midiMap')
  const count = left.sent.length
  host.commit(run(), events, 0)
  assert.equal(left.sent.length, count)
  await host.open('midiMap', 'https://user:secret@maps.test/map.json')
  assert.equal(calls.length, 1)
  for (const text of ['{"bad":{"gain":128}}', '{"__proto__":{"gain":4}}', '{"a":{"lpf":{"ccn":3,"exp":0}}}', ' '.repeat(65537)]) {
    env.fetch = async () => new Response(text)
    await host.open('midiMap', 'https://maps.test/map.json')
    assert.equal(host.snapshot().connections.midiMap, undefined)
    assert.match(host.snapshot().message, /map/i)
  }
})

test('MQTT secrets never enter connection snapshots, worker inputs or pattern routes', async (t) => {
  const host = createDevices({})
  const snapshots = []
  const watch = host.subscribe(() => snapshots.push(host.snapshot()))
  t.after(() => { watch(); host.disconnect() })
  const password = 'isolated-password'
  await host.open('mqtt', 'wss://user:' + password + '@example.org/ws', 'music')
  await host.open('mqtt', 'wss://example.org/ws', 'music', { password })
  assert.match(host.snapshot().message, /username/i)
  assert.equal(JSON.stringify(snapshots).includes(password), false)
  assert.equal(host.inputs(), undefined)
  const worker = await startLanguage(new AbortController().signal)
  t.after(() => worker.close())
  const source = `note("e4").mqtt('user', 'secret')`
  await assert.rejects(worker.request({
    run: 1,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{ id: 'f', kind: 'code', source }] },
  }), /credentials.*Connections/i)
})

test('denial, permission revocation and Stop leave no pending grants or stuck notes', async () => {
  const { env, left, keys, access } = midiHost()
  const permission = Object.assign(new EventTarget(), { state: 'granted' })
  env.navigator.permissions = { query: async () => permission }
  const host = createDevices(env)
  await host.open('midi')
  host.select('input', keys.id)
  host.select('output', left.id)
  host.commit({ plan: { dynamic: true }, program: { generation: 1 }, until: 0.2, origin: 0 },
    [{ value: { note: 60 }, id: 'b', gate: 8, generation: 1, seconds: 0, start: 0, external: [{ kind: 'midi' }] }], 0)
  await new Promise((r) => setImmediate(r))
  permission.state = 'denied'
  permission.dispatchEvent(new Event('change'))
  assert.ok(left.sent.includes('clear'))
  assert.equal(host.snapshot().connections.midi, undefined)
  assert.equal(keys.onmidimessage, null)
  env.navigator.requestMIDIAccess = async () => { throw Error('MIDI denied') }
  await host.open('midi')
  assert.match(host.snapshot().message, /denied/i)
  let finish
  env.navigator.requestMIDIAccess = () => new Promise((resolve) => { finish = resolve })
  const pending = host.open('midi')
  host.stop()
  finish(access)
  await pending
  assert.equal(host.snapshot().connections.midi, undefined)
  assert.equal(access.onstatechange, null)
})

test('audio return discovery is explicit, releases permission probes and ignores canceled grants', async () => {
  const calls = []
  const stream = () => ({ getTracks: () => [{ stop() { calls.push('stop') } }] })
  const mediaDevices = {
    async getUserMedia() { calls.push('grant'); return stream() },
    async enumerateDevices() {
      return [
        { kind: 'audioinput', deviceId: 'a', label: 'Line in' },
        { kind: 'audiooutput', deviceId: 'b', label: 'Speakers' },
      ]
    },
  }
  const host = createDevices({ navigator: { mediaDevices } })
  assert.deepEqual(calls, [])
  await host.open('returnInputs')
  assert.deepEqual(calls, ['grant', 'stop'])
  assert.deepEqual(host.snapshot().connections.returnInputs.choices, [{ id: 'a', name: 'Line in' }])
  assert.equal(host.inputs(), undefined)
  await host.open('audioReturn', undefined, 'b')
  assert.match(host.snapshot().message, /choose.*input/i)
  assert.deepEqual(calls, ['grant', 'stop'])
  host.disconnect()
  let grant
  mediaDevices.getUserMedia = () => new Promise((resolve) => { grant = resolve })
  const pending = host.open('returnInputs')
  host.disconnect()
  grant(stream())
  await pending
  assert.deepEqual(calls, ['grant', 'stop', 'stop'])
  assert.deepEqual(host.snapshot().connections, {})
  mediaDevices.getUserMedia = async () => { throw Error('Microphone permission denied.') }
  await host.open('returnInputs')
  assert.match(host.snapshot().message, /denied/i)
})

test('a late return recording grant is released after Stop without creating an audio source', async (t) => {
  const previous = globalThis.AudioContext
  globalThis.AudioContext = class {
    state = 'running'
    createMediaStreamSource() { assert.fail('The canceled stream must not enter the graph.') }
  }
  t.after(() => {
    if (previous) globalThis.AudioContext = previous
    else delete globalThis.AudioContext
  })
  const stopped = []
  const stream = (name) => ({ getTracks: () => [{ stop: () => stopped.push(name) }] })
  let grant
  const mediaDevices = {
    getUserMedia({ audio }) {
      if (audio === true) return stream('discovery')
      return new Promise((resolve) => { grant = resolve })
    },
    async enumerateDevices() { return [{ kind: 'audioinput', deviceId: 'line' }] },
  }
  const host = createDevices({ navigator: { mediaDevices } })
  await host.open('returnInputs')
  const pending = host.open('audioReturn', undefined, 'line')
  await new Promise((resolve) => setImmediate(resolve))
  host.stop()
  grant(stream('late'))
  await pending
  assert.deepEqual(stopped, ['discovery', 'late'])
  assert.equal(host.snapshot().connections.audioReturn, undefined)
  assert.equal(host.returnFile(), undefined)
  host.disconnect()
})

test('Stop closes every discovery track while input enumeration is still pending', async () => {
  const stopped = []
  let complete
  const mediaDevices = {
    getUserMedia: async () => ({
      getTracks: () => ['left', 'right'].map((id) => ({ stop: () => stopped.push(id) })),
    }),
    enumerateDevices: () => new Promise((resolve) => { complete = resolve }),
  }
  const host = createDevices({ navigator: { mediaDevices } })
  const pending = host.open('returnInputs')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(typeof complete, 'function')
  host.stop()
  assert.deepEqual(stopped, ['left', 'right'])
  assert.deepEqual(host.snapshot().connections, {})
  complete([{ kind: 'audioinput', deviceId: 'late' }])
  await pending
  assert.deepEqual(stopped, ['left', 'right'])
  assert.deepEqual(host.snapshot().connections, {})
})

test('an armed MIDI output ignores keys played during gesture replay and keeps current CC values', async (t) => {
  const { env, keys, pad, left } = midiHost()
  const host = createDevices(env)
  const worker = await startLanguage(new AbortController().signal)
  t.after(() => { worker.close(); host.disconnect() })
  await host.open('midi')
  host.select('input', keys.id)
  host.togglePort('input', pad.id, true)
  host.select('output', left.id)
  const source = `const keyboard = await midikeys()
const pads = await midikeys(1)
const wheel = await midin()
$: keyboard(.05).midi()
$: pads(.05).midi()
$: note("a4*16").gain(wheel(7)).s("sine")`
  await worker.request({
    run: 10,
    song: { profile: 'strudel', runtimePin, bpm: 240, mode: 'live', patterns: [{ id: 'f', kind: 'code', source }] },
  })
  const program = { generation: 10, timing: (timing) => worker.request({ timing }) }
  const plan = await performancePlan(program, 240, { readDevices: host.inputs, inputs: {} })
  const session = { plan, program, origin: 0 }
  async function advance() {
    const now = plan.until
    const batch = await plan.next(0.125)
    session.until = plan.until
    host.commit(session, batch, now)
    return batch
  }
  const midi = { cc: { 7: 0.25 }, keys: [{ note: 65, midichan: 1, velocity: 1 }] }
  const take = { duration: 0.25, changes: [{ offset: 0, patch: {}, devices: { midi } }] }
  plan.gestures.replay(take)
  await advance()
  keys.onmidimessage({ data: [144, 60, 120] })
  await advance()
  pad.onmidimessage({ data: [144, 61, 120] })
  keys.onmidimessage({ data: [176, 7, 99] })
  const live = await advance()
  assert.equal(live.find((e) => e.value.note === 'a4').value.gain, 99 / 127)
  assert.deepEqual(left.sent, [])
  keys.onmidimessage({ data: [144, 62, 120] })
  await advance()
  assert.deepEqual(left.sent.map(([bytes]) => bytes), [[144, 62, 120], [128, 62, 0]])
  plan.gestures.replay(take)
  await advance()
  pad.onmidimessage({ data: [144, 63, 120] })
  plan.gestures.stop()
  await advance()
  assert.equal(left.sent.length, 2)
})
