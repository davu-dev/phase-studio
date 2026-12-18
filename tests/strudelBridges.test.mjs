import test from 'node:test'
import assert from 'node:assert/strict'
import { oscMessages, serialBytes, socketURL, parseInput } from '../src/platform/bridges.js'
import { createDevices } from '../src/platform/devices.js'

test('OSC bridge packets use approved destinations and preserve control order and timestamp', () => {
  const event = {
    cps: 0.5,
    cycle: 1,
    gate: 0.25,
    value: { note: 'a4', roomsize: 0.2, unit: 'c', speed: 2, '^gain': [2, 0.1] },
  }
  const [bus, msg] = oscMessages(event, 2000, { kind: 'superdirt' }, 57120)
  assert.deepEqual(bus, {
    oschost: '127.0.0.1',
    oscport: 57110,
    address: '/c_set',
    args: [2, 0.1],
    timestamp: 2000,
  })
  assert.equal(msg.address, '/dirt/play')
  assert.equal(msg.oscport, 57120)
  assert.equal(msg.timestamp, 2000)
  assert.deepEqual(msg.args, [
    'cps',
    0.5,
    'cycle',
    1,
    'delta',
    0.25,
    'note',
    'a4',
    'roomsize',
    0.2,
    'unit',
    'c',
    'speed',
    4,
    'midinote',
    69,
    'size',
    0.2,
  ])
  event.value.oschost = 'example.org'
  assert.throws(() => oscMessages(event, 2000, { kind: 'osc' }, 57120), /destination/)
})

test('bounded JSON input, endpoints and serial messages', () => {
  assert.equal(socketURL('ws://localhost:1234'), 'ws://localhost:1234/')
  assert.throws(() => socketURL('ws://example.org'), /secure|localhost/i)
  assert.throws(() => socketURL('wss://name:secret@localhost/'), /credential/i)
  assert.throws(() => socketURL('wss://example.org/', true), /localhost/i)
  assert.equal(parseInput('{"gain":0.5}').gain, 0.5)
  assert.throws(() => parseInput('{"__proto__":1}'))
  assert.throws(() => parseInput(' '.repeat(17000)))
  const bytes = serialBytes({ action: 'move', x: 10, y: 30 }, { single: true, crc: true })
  assert.equal(new TextDecoder().decode(bytes.slice(0, -4)), 'm(x:10,y:30)')
  assert.equal(bytes.at(-4), 124)
  assert.equal(bytes.at(-1), 59)
})

test('only committed live messages reach the receiver', async () => {
  const sent = []
  class Socket {
    constructor() {
      queueMicrotask(() => {
        this.readyState = 1
        this.onopen()
      })
    }
    send(data) {
      sent.push(JSON.parse(data))
    }
    close() {
      this.readyState = 3
    }
  }
  const host = createDevices({ WebSocket: Socket })
  const session = {
    plan: { dynamic: true },
    origin: 0,
    until: 1,
    program: { generation: 3 },
    options: {},
    control: new AbortController(),
  }
  const e = {
    id: 'a',
    generation: 3,
    start: 0,
    seconds: 0,
    gate: 0.2,
    cycle: 0,
    cps: 0.5,
    value: { s: 'bd' },
    external: [{ kind: 'osc' }],
  }
  host.commit({ ...session }, [e], 0)
  assert.equal(sent.length, 0)
  await host.open('osc', 'ws://localhost:8080', 57120)
  host.commit({ ...session, offline: true }, [e], 0)
  host.commit(session, [e, e, { ...e, generation: 2, id: 'b' }, { ...e, id: 'c', elapsed: 1 }], 0)
  host.commit(session, [e], 0)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(sent.length, 1)
  host.commit({ ...session, origin: 0.06 }, [e], 0)
  host.stop()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(sent.length, 1)
  host.disconnect()
})

test('a pending grant is retired by disconnect and old serial timers cannot reach a new port', async () => {
  let resolve
  const serial = [],
    keyboard = { id: 'kb' }
  const env = {
    navigator: {
      requestMIDIAccess: () =>
        new Promise((done) => {
          resolve = done
        }),
      serial: {
        requestPort: async () => ({
          open: async () => {},
          close: async () => {},
          writable: {
            getWriter: () => ({ desiredSize: 1, write: (bytes) => serial.push(bytes), releaseLock() {} }),
          },
        }),
      },
    },
  }
  const host = createDevices(env)
  const grant = host.open('midi')
  host.disconnect()
  const access = { inputs: new Map([['kb', keyboard]]), outputs: new Map() }
  resolve(access)
  await grant
  assert.equal(access.onstatechange, null)
  assert.deepEqual(host.snapshot().connections, {})
  await host.open('serial', undefined, 115200)
  const session = {
    plan: { dynamic: true },
    origin: 0.05,
    until: 1,
    program: { generation: 4 },
    options: {},
    control: new AbortController(),
  }
  const e = {
    id: 'a',
    generation: 4,
    start: 0,
    seconds: 0,
    gate: 0.2,
    cycle: 0,
    cps: 0.5,
    value: { note: 'c4' },
    external: [{ kind: 'serial', baudRate: 115200 }],
  }
  host.commit(session, [e], 0)
  await host.open('serial', undefined, 115200)
  await new Promise((resolve) => setTimeout(resolve, 70))
  assert.equal(serial.length, 0)
  host.commit({ ...session, origin: 0, devices: undefined }, [e], 0)
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(new TextDecoder().decode(serial[0]), 'note:c4')
  host.disconnect()
})

test('motion and gamepad values are temporary, normalized and released on Stop', async () => {
  const env = new EventTarget()
  const button = { value: 0 }
  env.navigator = { getGamepads: () => [{ axes: [0, 1, -1], buttons: [button] }] }
  env.DeviceMotionEvent = { requestPermission: async () => 'denied' }
  const host = createDevices(env)
  await host.open('motion')
  assert.match(host.snapshot().message, /denied/)
  assert.equal(host.inputs(), undefined)
  env.DeviceMotionEvent.requestPermission = async () => 'granted'
  await host.open('motion')
  await host.open('pads')
  env.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha: 180, beta: 0, gamma: 90 }))
  button.value = 1
  const {
    _devices: { motion, pads },
  } = host.inputs()
  assert.equal(motion.orientationGamma, 1)
  assert.equal(motion.orientationBeta, 0.5)
  assert.deepEqual(pads[0].axes, [0.5, 1, 0])
  assert.equal(pads[0].toggles[0], 1)
  host.stop()
  assert.equal(host.inputs(), undefined)
})

test('sensor calibration centers the current pose and clamps out-of-range readings until reset', async () => {
  const env = new EventTarget()
  env.DeviceOrientationEvent = {}
  const host = createDevices(env)
  await host.open('motion')
  const tilt = (gamma) => env.dispatchEvent(Object.assign(new Event('deviceorientation'), { gamma }))
  tilt(45)
  host.calibrate('motion')
  assert.equal(host.inputs()._devices.motion.orientationGamma, 0.5)
  tilt(90)
  assert.equal(host.inputs()._devices.motion.orientationGamma, 0.75)
  tilt(-120)
  assert.equal(host.inputs()._devices.motion.orientationGamma, 0)
  host.calibrate('motion', true)
  tilt(45)
  assert.equal(host.inputs()._devices.motion.orientationGamma, 0.75)
  host.stop()
})

test('gamepad centering ignores idle drift without losing stick range and resets on disconnect', async () => {
  const pad = { axes: [0.14], buttons: [] }
  const host = createDevices({ navigator: { getGamepads: () => [pad] } })
  await host.open('pads')
  host.calibrate('pads')
  const axis = () => host.inputs()._devices.pads[0].axes[0]
  assert.equal(axis(), 0.5)
  pad.axes[0] = 0.15
  assert.equal(axis(), 0.5)
  pad.axes[0] = 1
  assert.equal(axis(), 1)
  pad.axes[0] = -1
  assert.equal(axis(), 0)
  host.stop()
  pad.axes[0] = 0.2
  await host.open('pads')
  assert.equal(axis(), 0.6)
  host.stop()
})
