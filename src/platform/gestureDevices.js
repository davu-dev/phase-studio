// A take can carry the numeric input channels used in its source. Never walk
// the host object generically. In particular, MIDI identifiers, socket text,
// credentials, SysEx and device grants have no representation in this format.
export const deviceLabels = {
  midi: 'MIDI notes and controllers',
  mic: 'microphone levels',
  motion: 'motion',
  pads: 'gamepads',
  socket: 'numeric WebSocket controls',
}

function check(condition) {
  if (!condition) throw Error('Unsupported device data in this gesture take.')
}

function scalar(value, min = 0, max = 1) {
  check(Number.isFinite(value) && value >= min && value <= max)
  return value
}

function index(value, min, max) {
  check(Number.isInteger(value))
  return scalar(value, min, max)
}

function list(values, size, read) {
  check(Array.isArray(values) && values.length <= size)
  return values.map((v) => read(v))
}

function fields(obj, schema, strict) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj))
  const result = {}
  for (const key of Object.keys(obj)) {
    if (Object.hasOwn(schema, key)) result[key] = schema[key](obj[key])
    else check(!strict)
  }
  return result
}

function midiPort(data, strict, withIndex) {
  const schema = {
    cc(values) {
      check(values && typeof values === 'object' && !Array.isArray(values))
      const result = {}
      for (const [key, value] of Object.entries(values)) {
        check(/^(?:(?:[1-9]|1[0-6])_)?(?:0|[1-9]\d?|1[01]\d|12[0-7])$/.test(key))
        result[key] = scalar(value)
      }
      return result
    },
    keys: (keys) => list(keys, 128, (key) => {
      const note = fields(key, {
        note: (v) => index(v, 0, 127),
        velocity: scalar,
        midichan: (v) => index(v, 1, 16),
      }, strict)
      check(Object.keys(note).length === 3)
      return note
    }),
  }
  if (withIndex) schema.index = (i) => index(i, 0, 255)
  else schema.ports = (ports) => list(ports, 16, (p) => midiPort(p, strict, true))
  const port = fields(data, schema, strict)
  check(port.cc && port.keys && (!withIndex || Number.isInteger(port.index)))
  return port
}

function motion(values) {
  check(values && typeof values === 'object' && !Array.isArray(values))
  const result = {}
  for (const [name, value] of Object.entries(values)) {
    check(/^(?:(?:gravity|acceleration)[XYZ]|(?:rotation|orientation|absoluteOrientation)(?:Alpha|Beta|Gamma))$/.test(name))
    result[name] = scalar(value)
  }
  return result
}

function socket(value) {
  const axis = (v) => scalar(v, -1e6, 1e6)
  if (Array.isArray(value)) return list(value, 32, axis)
  if (typeof value === 'number') return axis(value)
  // Arbitrary JSON keys can contain user names or credentials.
  return fields(value, { x: axis, y: axis, z: axis, value: axis, pressure: axis, button: axis }, true)
}

// Strict on import, project only declared channels from live input.
export function gestureDevices(data, devices, strict = false) {
  const schema = {}
  for (const kind of devices) {
    if (kind === 'mic') Object.assign(schema, {
      micLevel: (v) => scalar(v, 0, 32),
      micPeak: (v) => scalar(v, 0, 32),
      micBands: (v) => list(v, 8, scalar),
    })
    if (kind === 'motion') schema.motion = motion
    if (kind === 'socket') schema.socket = socket
    if (kind === 'midi') schema.midi = (v) => midiPort(v, strict, false)
    if (kind === 'pads') schema.pads = (v) => list(v, 4, (pad) => pad == null ? null : fields(pad, {
      axes: (axes) => list(axes, 4, scalar),
      buttons: (buttons) => list(buttons, 16, scalar),
      toggles: (toggles) => list(toggles, 16, (t) => index(t, 0, 1)),
    }, strict))
  }
  return fields(data, schema, strict)
}

export function hasNotes(devices) {
  return !!(devices?.midi?.keys?.length || devices?.midi?.ports?.some((port) => port.keys.length))
}

// MIDI note batches belong only to their original onset. The CC values and
// other continuous signals remain in force until the next control change.
export function heldDevices(devices) {
  if (!hasNotes(devices)) return devices
  const midi = { ...devices.midi, keys: [] }
  if (midi.ports) midi.ports = midi.ports.map((port) => ({ ...port, keys: [] }))
  return { ...devices, midi }
}
