import { checkDesign } from './workshop/model.js'
import { cycleSpectrum, shapeSpectrum } from './sound/waves.js'

// Phase patch format. Keep imported controls bounded before they reach Web Audio.
export const waveTables = ['Basic', 'Hollow', 'Prism', 'Reed']
export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const number = (x, fallback = 0, lo = 0, hi = 1) =>
  (typeof x === 'number' || (typeof x === 'string' && x.trim())) && Number.isFinite(+x)
    ? clamp(+x, lo, hi)
    : fallback

export function patchSlug(name) {
  return (
    String(name || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 64)
      .replace(/^_+|_+$/g, '') || 'patch'
  )
}

const oscA = { table: 'Basic', position: 2 / 3, octave: 0, semitone: 0, fine: 0, level: 0.82, enabled: true }
const oscB = { ...oscA, position: 0, octave: -1, level: 0.35 }
export const oscillatorFields = ['oscA', 'oscB', 'oscC', 'oscD']
export const oscillatorRoutes = {
  serial: 'F1 → F2', filter1: 'F1', filter2: 'F2', parallel: 'F1 + F2', bypass: 'Out',
}
export const subShapes = ['sine', 'triangle', 'square', 'sawtooth']
export const noiseColors = ['white', 'pink', 'brown']
export const auxiliaryDefaults = {
  subEnabled: false, subShape: 'sine', subOctave: -1, subLevel: .16, subRoute: 'serial',
  noiseEnabled: false, noiseColor: 'pink', noiseLevel: .04, noiseRoute: 'serial',
}
export const motionTargets = ['position', 'bend', 'skew', 'fold']
// Omitting voices preserves the original width-dependent stereo pair.
export const oscillatorDefaults = {
  spread:12, fm:0, ratio:2, sync:1, bend:0, skew:0, fold:0, motion:'position', lfo:0, env:0,
}
export const oscillatorLimits = {
  voices:[1,7], spread:[0,100], fm:[0,12], ratio:[.125,16], sync:[1,8],
  bend:[-1,1], skew:[-1,1], fold:[0,1], lfo:[-1,1], env:[-1,1],
}
export const oscillatorKeys = [...Object.keys(oscA), ...Object.keys(oscillatorLimits), 'motion', 'frames', 'route']
export function defaultOscillator(field) {
  if (field === 'oscA') return { ...oscA }
  if (field === 'oscB') return { ...oscB }
  return { ...oscA, level:.26, enabled:false, table:field === 'oscC' ? 'Prism' : 'Hollow',
    octave:field === 'oscC' ? 1 : -1, position:0 }
}
const initial = {
  oscA,
  oscB,
  filter: 'lowpass',
  cutoff: 3800,
  resonance: 0.14,
  envAmount: 0.16,
  attack: 0.015,
  decay: 0.26,
  sustain: 0.72,
  release: 0.35,
  lfoShape: 'sine',
  lfoRate: 2,
  lfoAmount: 0,
  lfoTarget: 'cutoff',
  drive: 0.05,
  delay: 0,
  reverb: 0.1,
  width: 0.25,
  volume: 0.75,
}

function copyFrames(frames) {
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 8)
    throw Error('A custom wavetable needs 1–8 frames.')
  return Array.from(frames, frame => {
    if (!Array.isArray(frame) || frame.length !== 256)
      throw Error('Each wavetable frame needs 256 samples.')
    for (const value of frame)
      if (!Number.isFinite(value) || Math.abs(value) > 1) throw Error('Invalid wavetable sample.')
    return frame.slice()
  })
}

function oscillator(data, fallback) {
  const osc = {
    table: waveTables.includes(data.table) || data.table === 'Custom' ? data.table : fallback.table,
    position: number(data.position, fallback.position),
    octave: Math.round(number(data.octave, fallback.octave, -3, 3)),
    semitone: Math.round(number(data.semitone, fallback.semitone, -12, 12)),
    fine: number(data.fine, fallback.fine, -100, 100),
    level: number(data.level, fallback.level),
    enabled: data.enabled == null ? fallback.enabled : data.enabled !== false,
  }
  if ('frames' in data || osc.table === 'Custom') osc.frames = copyFrames(data.frames)
  for (const [key, bounds] of Object.entries(oscillatorLimits)) {
    if (!(key in data)) continue
    const value = number(data[key], oscillatorDefaults[key] ?? 1, ...bounds)
    osc[key] = key === 'voices' ? Math.round(value) : value
  }
  if ('route' in data) osc.route = typeof data.route === 'string' && Object.hasOwn(oscillatorRoutes, data.route) ? data.route : 'serial'
  if ('motion' in data) osc.motion = motionTargets.includes(data.motion) ? data.motion : 'position'
  return osc
}

export function validatePatch(data) {
  const record = (obj) => obj && typeof obj === 'object' && !Array.isArray(obj)
  if (
    !record(data) ||
    typeof data.name !== 'string' ||
    !data.name.trim() ||
    !record(data.oscA) ||
    !record(data.oscB)
  ) {
    throw new Error('Expected a Phase patch with a name and two oscillators.')
  }
  const name = data.name.trim().slice(0, 64)
  const valid = (key, choices) => (choices.includes(data[key]) ? data[key] : initial[key])
  const patch = {
    id: typeof data.id === 'string' && /^[\w-]{1,100}$/.test(data.id) ? data.id : crypto.randomUUID(),
    name,
    slug: typeof data.slug === 'string' && /^[a-z0-9_]{1,96}$/.test(data.slug) ? data.slug : patchSlug(name),
    oscA: oscillator(data.oscA, oscA),
    oscB: oscillator(data.oscB, oscB),
    filter: valid('filter', ['lowpass', 'highpass', 'bandpass', 'notch']),
    lfoShape: valid('lfoShape', ['sine', 'triangle', 'square', 'sawtooth']),
    lfoTarget: valid('lfoTarget', ['pitch', 'level', 'cutoff', 'pan']),
  }
  for (const key of ['oscC', 'oscD']) {
    if (!(key in data)) continue
    if (!record(data[key])) throw Error('Invalid oscillator ' + key[3] + '.')
    patch[key] = oscillator(data[key], defaultOscillator(key))
  }
  // Leave pre-existing patches byte-for-byte unchanged until the first edit.
  for (const [key, fallback] of Object.entries(auxiliaryDefaults)) {
    if (!Object.hasOwn(data, key)) continue
    const value = data[key]
    if (key === 'subRoute' || key === 'noiseRoute') patch[key] = typeof value === 'string' && Object.hasOwn(oscillatorRoutes, value) ? value : fallback
    else if (key === 'subShape') patch[key] = subShapes.includes(value) ? value : fallback
    else if (key === 'noiseColor') patch[key] = noiseColors.includes(value) ? value : fallback
    else if (key === 'subOctave') patch[key] = Math.round(number(value, fallback, -2, -1))
    else if (typeof fallback === 'boolean') patch[key] = value === true
    else patch[key] = number(value, fallback)
  }
  const bounds = {
    cutoff: [40, 20000],
    envAmount: [-1, 1],
    attack: [0, 4],
    decay: [0, 4],
    release: [0, 8],
    lfoRate: [0.05, 20],
  }
  for (const [key, value] of Object.entries(initial)) {
    if (typeof value === 'number') patch[key] = number(data[key], value, ...(bounds[key] || [0, 1]))
  }
  if ('design' in data) patch.design = structuredClone(checkDesign(data.design,validatePatch))
  return patch
}

export function newPatch(name = 'New Sound') {
  return validatePatch({ ...initial, name })
}

function preset(name, a, b, params) {
  return validatePatch({
    ...initial,
    id: 'factory-' + patchSlug(name),
    name,
    oscA: { ...oscA, ...a },
    oscB: { ...oscB, ...b },
    ...params,
  })
}

export const factoryPatches = [
  preset(
    'Velvet Keys',
    { position: 0.43, level: 0.78 },
    { table: 'Reed', position: 0.2, octave: 0, fine: -5, level: 0.32 },
    {
      cutoff: 1650,
      resonance: 0.18,
      envAmount: 0.24,
      attack: 0.032,
      decay: 0.52,
      sustain: 0.54,
      release: 1.18,
      lfoRate: 4.2,
      lfoTarget: 'pitch',
      lfoAmount: 0.042,
      drive: 0.08,
      delay: 0.12,
      reverb: 0.32,
      width: 0.66,
      volume: 0.72,
    },
  ),
  preset(
    'Sub Drift',
    { position: 0.72, level: 0.67 },
    { table: 'Basic', position: 0.04, octave: 0, level: 0.67 },
    {
      cutoff: 270,
      resonance: 0.27,
      envAmount: 0.56,
      attack: 0.006,
      decay: 0.22,
      sustain: 0.48,
      release: 0.14,
      lfoRate: 0.45,
      lfoTarget: 'cutoff',
      lfoAmount: 0.11,
      drive: 0.23,
      width: 0,
      reverb: 0,
      volume: 0.87,
    },
  ),
  preset(
    'Glass Pluck',
    { table: 'Prism', position: 0.28, level: 0.85 },
    { table: 'Hollow', position: 0.14, octave: 1, fine: 6, level: 0.35 },
    {
      cutoff: 2250,
      resonance: 0.23,
      envAmount: 0.42,
      attack: 0.004,
      decay: 0.41,
      sustain: 0.09,
      release: 0.54,
      lfoRate: 0.66,
      lfoTarget: 'pan',
      lfoAmount: 0.26,
      drive: 0.05,
      delay: 0.32,
      reverb: 0.29,
      width: 0.4,
      volume: 0.8,
    },
  ),
]


// Each built-in table has four frames of sine-series coefficients. Interpolating the
// harmonics lets Web Audio band-limit high notes without a per-sample callback.
const harmonics = 64
const formant = (n, center, width) => Math.exp(-(((n - center) / width) ** 2))
const frames = {
  Basic: [
    (n) => +(n === 1),
    (n) => (n % 2 ? ((n % 4 === 1 ? 1 : -1) * 8) / (Math.PI * n) ** 2 : 0),
    (n) => ((n % 2 ? 1 : -1) * 2) / (n * Math.PI),
    (n) => (n % 2 ? 4 / (n * Math.PI) : 0),
  ],
  Hollow: [1, 3, 7, 15].map((f) => (n) => (n % 2 ? 0.73 / n ** 1.6 + 0.55 * formant(n, f, 1 + f * 0.16) : 0)),
  Prism: [2, 5, 11, 19].map(
    (f) => (n) =>
      (n === 1 ? 0.98 : 0) +
      0.5 * formant(n, f, 0.66) -
      0.28 * formant(n, f * 2 + 1, 0.92) +
      0.19 * formant(n, f * 3 - 1, 1.33),
  ),
  Reed: [2, 4, 7, 12].map(
    (f) => (n) =>
      (n % 2 ? 1 : -0.66) *
      (0.65 / n ** 1.35 + 0.34 * formant(n, f, 1 + f / 5) + 0.19 * formant(n, f * 2.5, 1.8)),
  ),
}

function samples({ real, imag }, count) {
  const cos = new Float64Array(count), sin = new Float64Array(count)
  const result = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const phase = 2 * Math.PI * i / count
    cos[i] = Math.cos(phase)
    sin[i] = Math.sin(phase)
  }
  for (let i = 0; i < count; i++) {
    let value = 0, phase = i
    for (let k = 1; k < imag.length; k++) {
      value += imag[k] * sin[phase] + real[k] * cos[phase]
      phase += i
      if (phase >= count) phase -= count
    }
    result[i] = value
  }
  return result
}

const normalized = new Map()
function frame(table, index) {
  const key = table + index
  if (!normalized.has(key)) {
    const real = new Float32Array(harmonics + 1)
    const imag = Float32Array.from(real, (_, k) => (k ? frames[table][index](k) : 0))
    const max = samples({ real, imag }, 512).reduce((peak, y) => Math.max(peak, Math.abs(y)), 0)
    normalized.set(key, { real, imag: imag.map(y => y / max) })
  }
  return normalized.get(key)
}

function cached(cache, key, create) {
  if (!cache.has(key)) {
    if (cache.size >= 96) cache.delete(cache.keys().next().value)
    cache.set(key, create())
  }
  return cache.get(key)
}

// Avoid serializing 256 floats on every note. A snapshot also catches an
// in-place edit without tying cache correctness to object identity.
const frameKeys = new Map()
function frameKey(frame) {
  const known = frameKeys.get(frame)
  if (known) {
    if (known.samples.every((y, i) => y === frame[i])) return known.key
    frameKeys.delete(frame)
  }
  return cached(frameKeys, frame, () => ({ samples: frame.slice(), key: JSON.stringify(frame) })).key
}

// Process individual frames before morphing, matching native crossfades
// between phase-locked oscillators during a scan. Key by the actual samples
// of the adjacent frames so copied patches share work and edits invalidate it.
const processed = new Map()
function waveform(osc) {
  const custom = osc.table === 'Custom' && osc.frames?.length ? osc.frames : null
  const table = waveTables.includes(osc.table) ? osc.table : 'Basic'
  const position = number(osc.position) * ((custom?.length ?? 4) - 1)
  const index = Math.floor(position), mix = position - index
  const bend = number(osc.bend, 0, -1, 1), skew = number(osc.skew, 0, -1, 1)
  const fold = number(osc.fold), sync = number(osc.sync, 1, 1, 8)
  const ratio = number(osc.ratio, 2, .125, 16)
  const fm = Number.isInteger(ratio) ? number(osc.fm, 0, 0, 12) : 0
  const shape = [bend, skew, fold, sync, fm, fm ? ratio : 0].join(':')
  const keyFor = i => (custom ? frameKey(custom[i]) : table + i) + ':' + shape
  const left = keyFor(index), right = mix ? keyFor(index + 1) : ''
  function read(i, key) {
    if (!custom && !bend && !skew && !fold && !fm && sync === 1) return frame(table, i)
    return cached(processed, key, () => {
      const source = custom ? cycleSpectrum(custom[i]) : frame(table, i)
      return shapeSpectrum(source, { bend, skew, fold, sync, fm, ratio })
    })
  }
  function spectrum() {
    const a = read(index, left)
    if (!mix) return a
    const b = read(index + 1, right)
    const interpolate = name => a[name].map((v, n) => v + (b[name][n] - v) * mix)
    return { real: interpolate('real'), imag: interpolate('imag') }
  }
  return { key: left + '/' + right + '/' + mix, spectrum }
}

export function waveSamples(osc, count = 256) {
  return samples(waveform(osc).spectrum(), clamp(Math.round(count), 2, 8192)).map((y) => clamp(y, -1, 1))
}

const periodicWaves = new WeakMap()
export function periodicWave(ctx, osc) {
  if (!periodicWaves.has(ctx)) periodicWaves.set(ctx, new Map())
  const { key, spectrum } = waveform(osc)
  return cached(periodicWaves.get(ctx), key, () => {
    const { real, imag } = spectrum()
    return ctx.createPeriodicWave(real, imag, { disableNormalization: true })
  })
}
