import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectMidi, midiPackets } from '../src/platform/midi.js'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

export function testPort() {
  const sent = []
  const keyboard = { id: 'in', name: 'Controller' }
  const out = {
    id: 'out',
    name: 'Receiver',
    send: (bytes, time) => sent.push([bytes, time]),
    clear: () => sent.push('clear'),
  }
  const access = { inputs: new Map([['in', keyboard]]), outputs: new Map([['out', out]]) }
  return { keyboard, out, sent, access }
}

test('MIDI input controls events and panic releases notes', async () => {
  const { keyboard, sent, access } = testPort()
  let requests = 0
  const api = {
    requestMIDIAccess: async ({ sysex }) => {
      requests++
      assert.equal(sysex, false)
      return access
    },
  }
  assert.equal(requests, 0)
  const midi = await connectMidi(api, () => {})
  assert.equal(requests, 1)
  assert.equal(midi.send({ value: { note: 60 }, gate: 1 }, 1000), false)
  midi.select('input', 'in')
  midi.select('output', 'out')
  keyboard.onmidimessage({ data: [0xb2, 7, 64] })
  keyboard.onmidimessage({ data: [0x91, 64, 120] })
  const input = midi.read(true)
  assert.equal(input.cc['3_7'], 64 / 127)
  assert.equal(input.cc[7], 64 / 127)
  assert.deepEqual(input.keys, [{ note: 64, velocity: 120 / 127, midichan: 2 }])
  assert.equal(midi.read(true).keys.length, 0)
  midi.send({ value: { note: 'c4', midichan: 3, gain: 0.5, velocity: 1, ccn: 7, ccv: 0.5 }, gate: 0.5 }, 1000)
  assert.deepEqual(sent, [
    [[146, 60, 64], 1000],
    [[130, 60, 0], 1499],
    [[178, 7, 64], 1000],
  ])
  midi.send({ value: { note: 61, midichan: 1 }, gate: 0.5 }, 1000)
  midi.panic()
  assert.ok(sent.includes('clear'))
  assert.ok(sent.some(([bytes, time]) => !time && bytes?.[0] === 130 && bytes[1] === 60))
  assert.ok(sent.some(([bytes, time]) => !time && bytes?.[0] === 128 && bytes[1] === 61))
  midi.dispose()
  assert.equal(keyboard.onmidimessage, null)
  assert.equal(access.onstatechange, null)
})

test('controller-only routing, transport, channel limits and blocked system-exclusive data', () => {
  const value = { note: 60, midicmd: 'clock', midibend: 0, progNum: 12, miditouch: 1 }
  const packets = midiPackets({ value, gate: 1 }, { isController: true })
  assert.deepEqual(
    packets.map(([bytes]) => bytes),
    [[192, 12], [224, 0, 64], [208, 127], [248]],
  )
  assert.throws(() => midiPackets({ value: { midichan: 17, note: 45 }, gate: 1 }), /channel/i)
  assert.throws(() => midiPackets({ value: { sysexid: 1, sysexdata: [2] }, gate: 1 }), /exclusive/i)
})

test('worker routes MIDI, OSC and serial as silent, live-only events and samples inputs', async (t) => {
  const worker = await startLanguage(new AbortController().signal)
  t.after(() => worker.close())
  const source = `const knob=await midin()
const kb=await midikeys()
$: note("c4").gain(knob(7,3)).midichan(2).midi()
$: s("bd").osc()
$: note(68).serial(9600)
$: kb(.25).s("sine")
$: note(60).pan(gamepad().x1).gain(oriB)
$: note(61).gain(websocket('ws://localhost:9000').fmap(x=>x.level))`
  await worker.request({
    run: 4,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{ id: 'f', kind: 'code', source }] },
  })
  const reset = { cycle: 0, seconds: 0, cps: 0.5 }
  const inputs = {
    _devices: {
      midi: { cc: { '3_7': 0.5 }, keys: [{ note: 64, velocity: 0.4, midichan: 2 }] },
      motion: { orientationBeta: 0.6 },
      pads: [{ axes: [0.7] }],
      socket: { level: 0.75 },
    },
  }
  const { events } = await worker.request({ timing: { reset, seconds: 0.2, live: true, inputs } })
  assert.deepEqual(
    events.filter((e) => e.silent).map((e) => e.external[0].kind),
    ['midi', 'osc', 'serial'],
  )
  assert.equal(events[0].value.gain, 0.5)
  assert.equal(events.filter((e) => e.value.note === 64).length, 1)
  assert.equal(events.find((e) => e.value.note === 64).gate, 0.5)
  assert.equal(events.find((e) => e.value.note === 60).value.pan, 0.7)
  assert.equal(events.find((e) => e.value.note === 60).value.gain, 0.6)
  assert.equal(events.find((e) => e.value.note === 61).value.gain, 0.75)
  const offline = await worker.request({ timing: { reset, seconds: 0.2 } })
  assert.equal(
    offline.events.some((e) => e.external),
    false,
  )
  assert.equal(offline.events.filter((e) => e.silent).length, 3)
})
