import test from 'node:test'
import assert from 'node:assert/strict'
import { createDevices } from '../src/platform/devices.js'
import { asPhrase, noteRecorder, player } from '../src/workshop/performance.js'
import { newDesign } from '../src/workshop/model.js'
import { gridFor } from '../src/studio/conductor.js'

function keyboard(t, count = 1) {
  const ports = Array.from({ length: count }, (_, i) => ({ id: String(i), name: 'Keys ' + i, state: 'connected' }))
  const access = { inputs: new Map(ports.map(p => [p.id, p])), outputs: new Map() }
  const host = createDevices({ navigator: { requestMIDIAccess: async () => access } })
  t.after(() => host.disconnect())
  const send = (bytes, timeStamp, index = 0) => ports[index].onmidimessage({ data: bytes, timeStamp })
  const sounding = []
  const capture = noteRecorder(() => 5000)
  const patch = { design: newDesign() }
  const keys = player((_, note) => {
    sounding.push(note)
    return () => sounding.splice(sounding.indexOf(note), 1)
  }, capture.add)
  const listen = () => host.monitorMidi({
    down: (key, note, velocity, at) => keys.down(key, patch, note, velocity, 120, at),
    up: keys.up,
    stop: keys.stop,
  })
  return { host, ports, access, send, listen, sounding, capture, patch }
}

test('Direct MIDI uses the single input immediately and keeps the original event times even when delivered together', async t => {
  const { host, send, listen, sounding, capture } = keyboard(t)
  await host.setDirectMidi(true)
  assert.equal(host.snapshot().connections.midi.input, '0')
  const { detach } = listen()
  send([0x91, 60, 100], 1000)
  assert.deepEqual(sounding, [60])
  send([0x91, 67, 80], 1025)
  send([0x81, 60, 64], 1250)
  assert.deepEqual(sounding, [67])
  send([0x91, 67, 0], 1525)
  assert.deepEqual(sounding, [])
  assert.deepEqual(asPhrase(capture.notes, 'glass_pluck').events, [
    { sound: 'glass_pluck', midi: 60, tick: 0, duration: 480, velocity: 100 / 127 },
    { sound: 'glass_pluck', midi: 67, tick: 48, duration: 960, velocity: 80 / 127 },
  ])
  assert.deepEqual(host.inputs(true)._devices.midi.keys, [])
  detach()
  send([0x91, 64, 75], 1600)
  assert.deepEqual(host.inputs(true)._devices.midi.keys, [{ note: 64, velocity: 75 / 127, midichan: 2 }])
  assert.deepEqual(sounding, [])
})

test('a take preserves note-on and note-off timestamps through Sound Lab chord transforms', () => {
  const capture = noteRecorder(() => 8000)
  const patch = { design: newDesign() }
  patch.design.play.chord = 'Major'
  const keys = player(() => () => {}, capture.add)
  keys.down('first', patch, 60, 0.5, 120, 1000)
  keys.up('first', 1125)
  keys.down('next', patch, 62, 0.75, 120, 1375)
  keys.up('next', 1625)
  const events = asPhrase(capture.notes, 'keys').events
  assert.deepEqual(events.map(n => [n.midi, n.tick, n.duration]), [
    [60, 0, 240], [64, 0, 240], [67, 0, 240], [62, 720, 480], [66, 720, 480], [69, 720, 480],
  ])
})

test('the first hit anchors the clip to the transport and follows subsequent tempo changes', () => {
  const grid = gridFor({ tempoMap: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }] })
  let tick = 1200
  const capture = noteRecorder(() => 1125, () => ({ tick, grid, playing: true }))
  capture.add(60, 1, 120, 1000)(1750)
  tick = 4800
  capture.add(62, 1, 120, 2000)(2500)
  assert.equal(capture.start, 960)
  assert.deepEqual(capture.notes.map(n => [n.tick, n.duration]), [[0, 1200], [1440, 480]])
  capture.reset()
  assert.equal(capture.start, undefined)
  capture.add(60, 1, 120, 1125)(1625)
  assert.equal(capture.start, 4800)
  assert.equal(capture.notes[0].duration, 480)
})

test('a long performance can still be saved when a pedal holds notes past the end of the Piano Roll', () => {
  const take = noteRecorder()
  const off = take.add(52, 0.7, 120, 0)
  const last = take.add(54, 0.9, 120, 127990)
  assert.equal(take.add(61, 1, 120, 129000), undefined)
  off(130000)
  last(131000)
  assert.equal(take.notes.length, 2)
  for (const grid of [0, 240]) {
    const phrase = asPhrase(take.notes, 'keys', grid)
    assert.equal(phrase.length, 64 * 3840)
    assert.equal(phrase.events[0].duration, phrase.length)
    assert.ok(phrase.events.every(n => n.tick + n.duration <= phrase.length && n.duration > 0))
  }
  take.reset()
  for (let i = 0; i < 1024; i++) take.add(60, 0.75, 120, i * 5)(i * 5 + 4)
  assert.equal(take.add(61, 1, 120, 6000), undefined)
  assert.equal(asPhrase(take.notes, 'keys').events.length, 1024)
})

test('a stopped project places even delayed notes at the cursor and keeps the softest key velocity', async t => {
  const capture = noteRecorder(() => 4000, () => ({ tick: 1920, grid: gridFor({ bpm: 90 }), playing: false }))
  capture.add(60, 1, 90, 1000)(2000)
  assert.equal(capture.start, 1920)
  assert.equal(capture.notes[0].duration, 1440)
  const kb = keyboard(t)
  await kb.host.setDirectMidi(true)
  kb.listen()
  kb.send([0x90, 48, 1], 1000)
  assert.equal(kb.capture.notes[0].velocity, 1 / 127)
})

test('direct monitoring respects port selection, other Strudel inputs and device loss', async t => {
  const { host, send, ports, access, listen, sounding } = keyboard(t, 2)
  await host.setDirectMidi(true)
  assert.equal(host.snapshot().connections.midi.input, '')
  host.select('input', '0')
  host.togglePort('input', '1', true)
  send([0x90, 51, 99], 900)
  const { detach } = listen()
  send([0x90, 70, 100], 1000, 1)
  send([0x90, 48, 100], 1000)
  send([0xb0, 7, 71], 1000)
  assert.deepEqual(sounding, [48])
  const input = host.inputs(true)._devices.midi
  assert.equal(input.cc[7], 71 / 127)
  assert.deepEqual(input.keys, [])
  assert.equal(input.ports[1].keys[0].note, 70)
  const stale = ports[0].onmidimessage
  host.select('input', '1')
  stale({ data: [0x90, 69, 90], timeStamp: 1110 })
  assert.deepEqual(sounding, [])
  detach()
  listen()
  send([0x90, 72, 88], 1200, 1)
  assert.deepEqual(sounding, [72])
  ports[1].state = 'disconnected'
  access.onstatechange()
  assert.deepEqual(sounding, [])
  assert.equal(host.snapshot().connections.midi.input, '')
})

test('sustain, same-pitch retriggers, note-off by channel, panic and disabling direct monitoring release the right voices', async t => {
  const { host, send, listen, sounding, capture } = keyboard(t)
  await host.setDirectMidi(true)
  listen()
  send([0xb0, 64, 127], 1000)
  send([0x90, 60, 99], 1000)
  send([0x91, 60, 99], 1010)
  send([0x80, 60, 0], 1050)
  assert.deepEqual(sounding, [60, 60])
  send([0x91, 60, 0], 1060)
  assert.deepEqual(sounding, [60])
  send([0x90, 60, 120], 1125)
  assert.equal(capture.notes[0].duration, 240)
  send([0x80, 60, 0], 1150)
  send([0xb0, 64, 0], 1250)
  assert.equal(capture.notes[2].duration, 240)
  assert.deepEqual(sounding, [])
  send([0x92, 63, 84], 1260)
  send([0xb2, 123, 0], 1270)
  assert.deepEqual(sounding, [])
  send([0x92, 63, 84], 1280)
  host.stop()
  assert.deepEqual(sounding, [])
  send([0x90, 50, 70], 1300)
  await host.setDirectMidi(false)
  assert.deepEqual(sounding, [])
  send([0x90, 64, 70], 1400)
  assert.equal(host.inputs(true)._devices.midi.keys[0].note, 64)
})
