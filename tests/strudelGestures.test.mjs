import test from 'node:test'
import assert from 'node:assert/strict'
import { performancePlan } from '../src/strudel/performance.js'
import { checkpointAt } from '../src/strudel/history.js'
import { saveGesture, loadGesture } from '../src/platform/controlInputs.js'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

async function prepare(t, source, readDevices) {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  const patterns = [{ id: 'track', kind: 'code', source }]
  const { interactive } = await session.request({
    run: 29,
    song: { profile: 'strudel', runtimePin, bpm: 240, mode: 'live', patterns },
  })
  const program = { timing: (timing) => session.request({ timing }) }
  const create = (checkpoint) => performancePlan(program, 240, {
    readDevices, inputs: {}, checkpoint, from: (checkpoint?.seconds ?? 0) * 3840,
  })
  return { interactive, create }
}

test('device-only sets capture the values actually scheduled, including disconnect and reconnect', async (t) => {
  let frame, reads = 0
  const { interactive, create } = await prepare(t, "const cc = await midin(); note('a4').fast(16).gain(cc(1)).pan(gamepad().x1)", () => {
    reads++
    return frame && { _devices: frame }
  })
  assert.deepEqual(interactive.devices.toSorted(), ['midi', 'pads'])
  const plan = await create()
  const record = plan.gestures.record(interactive)
  const observed = []
  for (const value of [0.25, 1, null, 0.75]) {
    frame = value == null ? undefined : {
      midi: { cc: { 1: value }, keys: [], name: 'Private controller', ports: [{ index: 0, name: 'Private controller', cc: { 1: value }, keys: [] }] },
      pads: [{ axes: [1 - value], buttons: [], toggles: [] }],
      socket: { secret: 123 }, micLevel: 0.9,
    }
    observed.push(...await plan.next(0.125))
  }
  const take = record.finish()
  assert.equal(take.duration, 0.5)
  assert.deepEqual(take.changes.map((c) => c.offset), [0, 0.125, 0.25, 0.375])
  const file = saveGesture('Faders', interactive, take.changes, take.duration)
  assert.equal(file.version, 2)
  assert.doesNotMatch(JSON.stringify(file), /Private|secret|socket|micLevel/)
  const restored = loadGesture(JSON.parse(JSON.stringify(file)), interactive)
  const replay = await create()
  replay.gestures.replay(restored)
  const trace = (events) => events.map((e) => [e.seconds, e.value.gain, e.value.pan])
  assert.deepEqual(trace([...(await replay.next(0.11)), ...(await replay.next(0.39))]), trace(observed))
  assert.equal(reads, 4)
  assert.equal((await replay.next(0.1))[0].value.gain, 0.75)
})

test('MIDI notes are impulses, seek skips old impulses, Stop detaches and replay never writes a port', async (t) => {
  let i = 0
  const { interactive, create } = await prepare(t, "const keys = await midikeys(); keys(.05).midi()", () => ({
    _devices: { midi: { cc: {}, keys: i++ < 2 ? [{ note: 60, velocity: 1, midichan: 1 }] : [] } },
  }))
  const plan = await create()
  const recording = plan.gestures.record(interactive)
  for (let n = 0; n < 4; n++) await plan.next(0.125)
  const take = recording.finish()
  const replay = await create()
  replay.gestures.replay(take)
  const first = await replay.next(0.05)
  assert.equal(first.length, 1)
  assert.equal(first[0].external, undefined)
  const checkpoint = checkpointAt({
    plan: replay, inputs: {}, history: { from: 0, end: 0.05, events: [] },
  }, 0.1)
  assert.doesNotMatch(JSON.stringify(checkpoint), /midi|velocity/)
  const resumed = await create({ ...checkpoint, history: { ...checkpoint.history } })
  assert.equal(resumed.offset, 0.1)
  assert.deepEqual((await resumed.next(0.2)).map((e) => e.seconds), [0.125])
  assert.equal(i, 4)
  resumed.gestures.stop()
  assert.deepEqual(await resumed.next(0.1), [])
  assert.equal(i, 5)
})

test('import accepts only the expected numeric device families and safe ranges', () => {
  const spec = { devices: ['motion', 'mic', 'pads', 'midi'], keys: [], widgets: [] }
  const devices = {
    motion: { accelerationX: 0.2 }, micLevel: 0.1, micPeak: 1, micBands: [0, 1, 0, 0, 1, 0, 0, 1],
    pads: [null, { axes: [0.5], buttons: [1], toggles: [0] }],
    midi: { cc: { '16_127': 1 }, keys: [{ note: 0, midichan: 16, velocity: 0.55 }] },
  }
  const take = saveGesture('Live', spec, [{ offset: 0, patch: {}, devices }], 1)
  assert.deepEqual(loadGesture(take, spec).changes[0].devices, devices)
  for (const bogus of [
    { motion: { accelerationX: -1 } }, { midi: { cc: { '16_128': 0 } } },
    { midi: { keys: [{ note: 256, midichan: 1, velocity: 0.5 }] } }, { micBands: Array(9).fill(1) },
    { socket: { password: 'secret' } }, { pads: [{ axes: [Infinity] }] }, { midi: { sysex: [1] } },
  ]) {
    assert.throws(() => loadGesture({ ...take, changes: [{ offset: 0, patch: {}, devices: bogus }] }, spec))
  }
  assert.throws(() => loadGesture(take, { ...spec, devices: ['pads'] }))
  assert.throws(() => loadGesture({ ...take, changes: [...take.changes, ...take.changes] }, spec))
  assert.throws(() => loadGesture({ ...take, changes: Array.from({ length: 129 }, (_, i) =>
    ({ ...take.changes[0], offset: i / 1000 })) }, spec))
})
