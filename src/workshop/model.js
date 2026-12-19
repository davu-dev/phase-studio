// Portable programs contain bounded control data and optional short PCM sources.
// Never follow another patch by ID. Copying a layer cannot create a dependency cycle.
export const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v))
export const span = (label, min, max, value, step = 0.01) => ({ label, min, max, value, step })
const hz = v => span('Frequency (Hz)', 40, 16000, v, 1)
const q = span('Q', 0.1, 16, 0.8, 0.1)
const drive = span('Drive', 1, 24, 4, 0.1)
const rate = span('Speed (Hz)', 0.05, 12, 0.4)
const depth = span('Depth', 0, 1, 0.6)
export const effects = {
  lowpass: ['Low-pass', { frequency: hz(2800), Q: q }],
  highpass: ['High-pass', { frequency: hz(320), Q: q }],
  bandpass: ['Band-pass', { frequency: hz(1700), Q: q }],
  peaking: ['Parametric EQ', { frequency: hz(1500), gain: span('Gain (dB)', -18, 18, 6, 0.1), Q: q }],
  saturation: ['Saturation', { drive }],
  distortion: ['Distortion', { drive }],
  compression: [
    'Compressor',
    { threshold: span('Threshold (dB)', -60, 0, -24, 1), ratio: span('Ratio', 1, 20, 5, 0.1) },
  ],
  chorus: ['Chorus', { rate, depth }, 0.45],
  phaser: ['Phaser', { rate, depth }, 0.5],
  flanger: ['Flanger', { rate, depth }, 0.5],
  delay: ['Delay', { time: span('Time (s)', 0.02, 1, 0.32), feedback: span('Feedback', 0, 0.85, 0.35) }, 0.32],
  reverb: ['Convolution reverb', { decay: span('Tail (s)', 0.2, 3, 1.4, 0.1) }, 0.25],
  crush: ['Bitcrusher', { bits: span('Bits', 2, 12, 5, 1) }],
  shift: ['Frequency shifter', { shift: span('Shift (Hz)', -800, 800, 64, 1) }],
}
export const engineSpecs = {
  sample: ['Sample', {}],
  granular: [
    'Granular',
    {
      position: span('Position', 0, 1, 0.3),
      size: span('Grain (ms)', 10, 400, 105, 1),
      density: span('Grains / s', 3, 80, 32, 1),
      speed: span('Travel', -2, 2, 0.3),
      scatter: span('Scatter', 0, 1, 0.25),
      width: span('Stereo', 0, 1, 0.82),
      pitch: span('Pitch (st)', -24, 24, 0, 1),
    },
  ],
  spectral: [
    'Spectral',
    {
      position: span('Position', 0, 1, 0.4),
      blur: span('Blur', 0, 1, 0.2),
      tilt: span('Brightness', -1, 1, 0.2),
      shift: span('Bin shift', -24, 24, 0, 1),
      drift: span('Drift', 0, 1, 0.5),
    },
  ],
  additive: [
    'Additive',
    { stretch: span('Inharmonicity', 0, 0.3, 0.002, 0.001), fall: span('High decay', 0, 10, 2, 0.1) },
  ],
  physical: [
    'Physical model',
    {
      decay: span('Decay (s)', 0.1, 4, 1.7, 0.1),
      brightness: span('Brightness', 0, 1, 0.6),
      strike: span('Strike point', 0.03, 0.97, 0.25),
      coupling: span('Coupling', 0, 1, 0.15),
    },
  ],
  drum: [
    'Drum Designer',
    {
      attack: span('Transient', 0, 1, 0.55),
      snap: span('Click (ms)', 1, 65, 9, 1),
      body: span('Body', 0, 1, 0.88),
      hz: span('Body (Hz)', 30, 560, 60, 1),
      drop: span('Pitch drop (st)', 0, 48, 30, 1),
      sweep: span('Sweep (ms)', 2, 280, 35, 1),
      decay: span('Body (s)', 0.03, 2, 0.42),
      noise: span('Noise', 0, 1, 0.18),
      tail: span('Noise (s)', 0.01, 1, 0.1),
      color: span('Brightness', 0, 1, 0.65),
    },
  ],
  texture: [
    'Texture',
    {
      density: span('Events / s', 0.5, 140, 26, 0.5),
      tone: span('Tone (Hz)', 60, 6000, 850, 1),
      chaos: span('Variation', 0, 1, 0.7),
      decay: span('Decay (ms)', 4, 750, 90, 1),
      air: span('Air', 0, 1, 0.13),
      width: span('Stereo', 0, 1, 0.86),
    },
  ],
}
export const exciters = ['Mallet', 'Pluck', 'Bow', 'Noise', 'Recording']
export const resonators = ['String', 'Bell', 'Bar', 'Tube']
export const textures = ['Crackle', 'Rain', 'Chimes', 'Wind']
export const waves = ['sine', 'triangle', 'square', 'sawtooth']
export const values = specs => Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, s.value]))
export function effect(type, id) {
  const [, specs, mix = 1] = effects[type]
  return { id, type, enabled: true, mix, ...values(specs) }
}
export function engine(type, source) {
  return {
    type,
    seed: 17,
    ...values(engineSpecs[type][1]),
    ...(source && { source }),
    ...(type === 'physical' && { exciter: 'Mallet', resonator: 'String' }),
    ...(type === 'texture' && { texture: 'Crackle' }),
    ...(type === 'granular' && { freeze: false }),
    ...(type === 'additive' && {
      partials: Array.from({ length: 24 }, (_, i) => (i % 2 ? 0.15 / (i + 1) : 0.9 / (i + 1))),
    }),
  }
}
export const macroNames = ['color', 'space', 'edge', 'motion']
// Independent modulation contours. ENV 1 remains the voice's amplitude
// envelope. Reading either bank never adds data to a legacy patch.
export function modEnvelopes(design) {
  return design?.envelopes?.map(row => ({ ...row })) ?? [
    { attack: .008, decay: .28, sustain: .25, release: .4 },
    { attack: .32, decay: .55, sustain: .72, release: 1.2 },
  ]
}
export const sources = {
  lfo: 'LFO',
  env: 'Envelope',
  env2: 'Env 2',
  env3: 'Env 3',
  random: 'Random',
  steps: 'Steps',
  velocity: 'Velocity',
  dynamics: 'Dynamics',
  pitch: 'Pitch contour',
  rhythm: 'Rhythm',
}
export const destinations = { cutoff: 'Filter cutoff', tune: 'Pitch', pan: 'Pan', level: 'Level' }
export const scales = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  Minor: [0, 2, 3, 5, 7, 8, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Pentatonic: [0, 2, 4, 7, 9],
  Blues: [0, 3, 5, 6, 7, 10],
  Chromatic: Array.from({ length: 12 }, (_, i) => i),
}
export const keys = 'C C# D D# E F F# G G# A A# B'.split(' ')
export const chords = {
  Off: [0],
  Major: [0, 4, 7],
  Minor: [0, 3, 7],
  Maj7: [0, 4, 7, 11],
  Min7: [0, 3, 7, 10],
  Sus2: [0, 2, 7],
  Fifth: [0, 7],
  Octave: [0, 12],
}
export const orders = ['Off', 'Up', 'Down', 'Bounce', 'As played', 'Random']
export const curves = ['Linear', 'Soft', 'Hard', 'Fixed']
export const playDefaults = {
  key: 0,
  scale: 'Chromatic',
  chord: 'Off',
  order: 'Off',
  steps: 'x-X-xx-x',
  division: 2,
  gate: 0.8,
  octaves: 1,
  glide: 0,
  legato: false,
  curve: 'Linear',
  velocity: 0.8,
}
export function newDesign() {
  return {
    rack: [],
    routes: [],
    macros: macroNames.map(name => ({ name, value: 0 })),
    rate: 1,
    shape: 'sine',
    steps: [1, 0.25, 0.65, 0.35, 1, 0.45, 0.2, 0.8],
    signals: {},
    x: 0.5,
    y: 0.5,
    layers: [],
    play: { ...playDefaults },
  }
}
export function targets(d) {
  const rows = { ...destinations }
  for (const [i, fx] of d.rack.entries()) {
    const [name, params] = effects[fx.type]
    const key = fx.id + '.'
    rows[key + 'mix'] = i + 1 + ' · ' + name + ' mix'
    for (const [k, s] of Object.entries(params))
      if (!['bits', 'decay'].includes(k)) rows[key + k] = i + 1 + ' · ' + name + ' · ' + s.label
  }
  for (let i = 0; i < d.layers.length; i++) rows['layer' + i] = 'Layer ' + (i + 1) + ' level'
  return rows
}
export function sourceNames(d) {
  return { ...sources, ...Object.fromEntries(d.macros.map((m, i) => ['m' + i, m.name])) }
}

// The overview and the full workshop create the same modulation records.
// Choose the initial direction to leave room at the destination.
export function modulationRoute(d, source, target) {
  if (!Object.hasOwn(sourceNames(d), source) || !Object.hasOwn(targets(d), target))
    return { error: 'Choose a modulation source and destination.' }
  if (['pitch', 'dynamics', 'rhythm'].includes(source) && !d.signals[source])
    return { error: 'Extract motion from a recording first.' }
  if (d.routes.length >= 24) return { error: 'Use up to 24 routes.' }
  if (d.routes.some(r => r.source === source && r.target === target))
    return { error: 'That connection already exists. Adjust its depth below.' }
  const [id, key] = target.split('.')
  const fx = d.rack.find(v => v.id === +id)
  const negative = fx && (key === 'mix' ? fx.mix > 0.5 :
    fx[key] > (effects[fx.type][1][key].max + effects[fx.type][1][key].min) / 2)
  const amount = negative || ['cutoff', 'level'].includes(target) || target.startsWith('layer') ? -0.5 : 0.5
  return { route: { source, target, amount } }
}

export function randomSequence(seed) {
  let s = seed >>> 0
  return () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296
}
function check(ok) {
  if (!ok) throw Error('Invalid Sound Lab program. Check the sources, modulation and control ranges.')
}
const range = (n, lo = 0, hi = 1) => check(Number.isFinite(n) && n >= lo && n <= hi)
const integer = (n, lo, hi) => {
  check(Number.isInteger(n))
  range(n, lo, hi)
}
const list = (a, n, min = 0) => {
  check(Array.isArray(a))
  integer(a.length, min, n)
  return a
}
const record = (v, allowed) =>
  check(v && Object.getPrototypeOf(v) === Object.prototype && Object.keys(v).every(k => allowed.includes(k)))
const one = (key, options) => check(options.includes(key))
const text = s => check(typeof s === 'string' && s.length > 0 && s.length <= 72)
function params(row, specs) {
  for (const [k, s] of Object.entries(specs)) {
    range(row[k], s.min, s.max)
    if (s.step === 1) check(Number.isInteger(row[k]))
  }
}
function validateRack(rack, max) {
  const ids = new Set()
  for (const fx of list(rack, max)) {
    one(fx?.type, Object.keys(effects))
    const specs = effects[fx.type][1]
    record(fx, ['id', 'enabled', 'type', 'mix', ...Object.keys(specs)])
    integer(fx.id, 1, 1e8)
    check(!ids.has(fx.id) && typeof fx.enabled === 'boolean')
    ids.add(fx.id)
    range(fx.mix)
    params(fx, specs)
  }
}
function validateEngine(e) {
  one(e?.type, Object.keys(engineSpecs))
  const specs = engineSpecs[e.type][1]
  record(e, Object.keys(engine(e.type, true)))
  integer(e.seed, 1, 2147483647)
  params(e, specs)
  if (e.type === 'additive') for (const n of list(e.partials, 24, 24)) range(n)
  if (e.type === 'physical') {
    one(e.exciter, exciters)
    one(e.resonator, resonators)
  }
  if (e.type === 'texture') one(e.texture, textures)
  if (e.type === 'granular') check(typeof e.freeze === 'boolean')
  if (e.source || ['granular', 'spectral', 'sample'].includes(e.type) || e.exciter === 'Recording') {
    const s = e.source
    record(s, ['name', 'data', 'root'])
    text(s.name)
    range(s.root, 8, 22000)
    check(
      typeof s.data === 'string' &&
        s.data.length >= 24 &&
        s.data.length <= 128000 &&
        s.data.length % 4 === 0 &&
        /^[a-zA-Z0-9+/]+={0,2}$/.test(s.data) &&
        atob(s.data).length % 2 === 0,
    )
  }
}
export function checkPlay(p) {
  record(p, Object.keys(playDefaults))
  integer(p.key, 0, 11)
  one(p.scale, Object.keys(scales))
  one(p.chord, Object.keys(chords))
  one(p.order, orders)
  one(p.curve, curves)
  one(p.octaves, [1, 2, 3])
  one(p.division, [1, 2, 3, 4, 6, 8])
  check(typeof p.steps === 'string' && /^[xX.\-]{1,32}$/.test(p.steps) && typeof p.legato === 'boolean')
  range(p.glide, 0, 2)
  range(p.velocity, 0.01, 1)
  range(p.gate, 0.05, 1)
}
export function checkDesign(d, validatePatch) {
  record(d, [...Object.keys(newDesign()), 'engine', 'snapshots', 'generations', 'envelopes'])
  if ('envelopes' in d) {
    for (const e of list(d.envelopes, 2, 2)) {
      record(e, ['attack','decay','sustain','release'])
      range(e.attack, 0, 4)
      range(e.decay, 0, 4)
      range(e.sustain)
      range(e.release, 0, 8)
    }
  }
  validateRack(d.rack, 12)
  range(d.rate, 0.05, 16)
  one(d.shape, waves)
  range(d.x)
  range(d.y)
  checkPlay(d.play)
  const names = new Set()
  for (const macro of list(d.macros, 4, 4)) {
    record(macro, ['name', 'value'])
    check(typeof macro.name === 'string' && /^[a-z][a-z0-9_]{0,15}$/.test(macro.name) && !names.has(macro.name))
    names.add(macro.name)
    range(macro.value)
  }
  for (const value of list(d.steps, 8, 8)) range(value)
  record(d.signals, ['dynamics', 'rhythm', 'pitch'])
  for (const a of Object.values(d.signals)) for (const n of list(a, 32, 32)) range(n)
  if (d.engine != null) {
    check(!!validatePatch)
    validateEngine(d.engine)
  }
  for (const l of list(d.layers, 4)) {
    check(!!validatePatch)
    record(l, ['name', 'synth', 'engine', 'low', 'high', 'min', 'max', 'level', 'pan', 'tune', 'rack', 'enabled'])
    text(l.name)
    integer(l.low, 0, 127)
    integer(l.high, l.low, 127)
    integer(l.min, 1, 127)
    integer(l.max, l.min, 127)
    range(l.level)
    range(l.pan, -1, 1)
    integer(l.tune, -36, 36)
    check(typeof l.enabled === 'boolean' && !!l.synth !== !!l.engine)
    validateRack(l.rack, 4)
    if (l.synth) {
      check(!('design' in l.synth))
      validatePatch(l.synth)
    } else validateEngine(l.engine)
  }
  const allowed = Object.keys(targets(d))
  for (const r of list(d.routes, 24)) {
    record(r, ['source', 'target', 'amount'])
    one(r.source, [...Object.keys(sources), 'm0', 'm1', 'm2', 'm3'])
    if (['pitch', 'rhythm', 'dynamics'].includes(r.source)) check(!!d.signals[r.source])
    one(r.target, allowed)
    range(r.amount, -1, 1)
  }
  for (const key of ['snapshots', 'generations'])
    if (key in d) {
      check(!!validatePatch)
      for (const item of list(d[key], key === 'snapshots' ? 4 : 6)) {
        record(item, ['name', 'patch'])
        text(item.name)
        check(item.patch?.design && !('snapshots' in item.patch.design) && !('generations' in item.patch.design))
        validatePatch(item.patch)
      }
    }
  check(JSON.stringify(d).length <= 3000000)
  return d
}
