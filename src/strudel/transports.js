import { midiBindings } from './midi.js'

// This module runs in the evaluation worker. Device grants, addresses,
// credentials and browser objects never originate in a worker request.
function route(pattern, describe) {
  return pattern.withHaps((haps, state) =>
    haps.map((hap) => hap.withContext((context) => ({
      ...context,
      dominantSchedule: true,
      external: [...(context.external ?? []), describe(hap, state.controls)],
    }))),
  )
}

function motionBindings(signal) {
  const bindings = {}
  for (const [name, short] of [
    ['acceleration', 'acc'],
    ['gravity', 'grav'],
    ['rotation', 'rot'],
    ['orientation', 'ori'],
    ['absoluteOrientation', 'absOri'],
  ]) {
    const angles = !['acc', 'grav'].includes(short)
    ;(angles ? ['Beta', 'Gamma', 'Alpha'] : ['X', 'Y', 'Z']).forEach((axis, i) => {
      const value = signal((_, controls) => controls._devices?.motion?.[name + axis] ?? 0)
      const xyz = 'XYZ'[i]
      bindings[name + axis] = bindings[name + xyz] = bindings[short + xyz] = value
      if (angles) {
        bindings[short + axis[0]] = value
        if (short === 'ori') bindings[name + axis[0]] = value
      }
    })
  }
  return bindings
}

function gamepadBindings(signal, index) {
  const raw = signal((t, controls) => ({
    axes: [0, 0, 0, 0],
    buttons: [],
    ...controls._devices?.pads?.[index],
    t,
  }))
  const pad = { raw }
  ;['x1', 'y1', 'x2', 'y2'].forEach((name, i) => {
    pad[name] = raw.fmap((value) => value.axes[i] ?? 0)
    pad[name + '_2'] = pad[name].toBipolar()
  })
  const names = [
    'a',
    'b',
    'x',
    'y',
    'lb',
    'rb',
    'lt',
    'rt',
    'back',
    'start',
    'l3 ls',
    'r3 rs',
    'u up',
    'd down',
    'l left',
    'r right',
  ]
  pad.buttons = names.map((aliases, i) => {
    const value = raw.fmap((state) => state.buttons[i] ?? 0)
    const toggle = raw.fmap((state) => state.toggles?.[i] ?? 0)
    for (const name of aliases.split(' ')) {
      pad[name] = pad[name.toUpperCase()] = value
      pad['tgl' + name] = pad['tgl' + name.toUpperCase()] = toggle
    }
    return { value, toggle }
  })
  pad.combo = (...buttons) => {
    const indices = buttons.map((button) =>
      names.findIndex((pair) => pair.split(' ').includes(String(button).toLowerCase())),
    )
    if (!indices.length || indices.length > names.length || indices.includes(-1))
      throw Error('Choose up to 16 named gamepad buttons.')
    return raw.fmap((state) => Number(indices.every((i) => state.buttons[i] > 0.5)))
  }
  return pad
}

export function installConnections(core) {
  const { Pattern, signal } = core
  const osc = (pat) => route(pat, () => ({ kind: 'osc' }))
  const superdirt = (pat) =>
    route(pat._processParts(), (hap) => ({ kind: 'superdirt', onset: hap.hasOnset() }))
  Pattern.prototype.osc = function () {
    return osc(this)
  }
  Pattern.prototype.superdirt = function () {
    return superdirt(this)
  }
  Pattern.prototype.serial = function (baudRate = 115200, crc = false, single = false, name = 'default') {
    if (name !== 'default') throw Error('Only the selected serial port is available.')
    return route(this, (hap) => ({
      kind: 'serial',
      baudRate,
      crc,
      single,
      raw: typeof hap.value !== 'object',
    }))
  }
  Pattern.prototype.mqtt = function (user, password, topic, host, client, latency = 0, meta = true) {
    if (user != null || password != null)
      throw Error('Keep credentials out of patterns. Enter your MQTT username and password in Connections.')
    return route(this, (hap) => ({
      kind: 'mqtt',
      topic,
      host,
      latency,
      meta,
      raw: typeof hap.value !== 'object',
    }))
  }
  Pattern.prototype.robot = function (id, address) {
    return this.mqtt(undefined, undefined, '/move/' + id, address)
  }
  return {
    ...midiBindings(core, route),
    ...core.createParams('move', 'motor', 'action', 'topic'),
    ...motionBindings(signal),
    osc,
    superdirt,
    websocket: () => signal((_, controls) => controls._devices?.socket ?? {}),
    gamepad: (index = 0) => gamepadBindings(signal, index),
    micLevel: signal((_, controls) => controls._devices?.micLevel ?? 0),
    micPeak: signal((_, controls) => controls._devices?.micPeak ?? 0),
    micBand: (index) => {
      if (!Number.isInteger(index) || index < 0 || index > 7)
        throw Error('Choose microphone band 0 through 7.')
      return signal((_, controls) => controls._devices?.micBands?.[index] ?? 0)
    },
    // The permission gesture is the Motion switch in Connections.
    enableMotion: async () => {},
  }
}
