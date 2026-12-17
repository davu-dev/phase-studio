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

function oscillator(data, fallback) {
  return {
    table: waveTables.includes(data.table) ? data.table : fallback.table,
    position: number(data.position, fallback.position),
    octave: Math.round(number(data.octave, fallback.octave, -3, 3)),
    semitone: Math.round(number(data.semitone, fallback.semitone, -12, 12)),
    fine: number(data.fine, fallback.fine, -100, 100),
    level: number(data.level, fallback.level),
    enabled: data.enabled !== false,
  }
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

// Each table has four frames of sine-series coefficients. Interpolating the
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

function samples(coeffs, count) {
  return Float32Array.from({ length: count }, (_, i) => {
    const phase = (Math.PI * 2 * i) / count
    let value = 0
    for (let k = 1; k <= harmonics; k++) value += coeffs[k] * Math.sin(phase * k)
    return value
  })
}

const normalized = new Map()
function frame(table, index) {
  const key = table + index
  if (!normalized.has(key)) {
    const coeffs = Float32Array.from({ length: harmonics + 1 }, (_, k) => (k ? frames[table][index](k) : 0))
    const max = samples(coeffs, 512).reduce((peak, y) => Math.max(peak, Math.abs(y)), 0)
    normalized.set(
      key,
      coeffs.map((y) => y / max),
    )
  }
  return normalized.get(key)
}

function spectrum(osc) {
  const table = waveTables.includes(osc.table) ? osc.table : 'Basic'
  const position = number(osc.position) * 3
  const index = Math.min(2, Math.floor(position))
  const left = frame(table, index)
  const right = frame(table, index + 1)
  return left.map((a, n) => a + (right[n] - a) * (position - index))
}

export function waveSamples(osc, count = 256) {
  return samples(spectrum(osc), clamp(Math.round(count), 2, 8192)).map((y) => clamp(y, -1, 1))
}

const periodicWaves = new WeakMap()
export function periodicWave(ctx, osc) {
  if (!periodicWaves.has(ctx)) periodicWaves.set(ctx, new Map())
  const cache = periodicWaves.get(ctx)
  const key = osc.table + ':' + osc.position
  if (!cache.has(key)) {
    if (cache.size >= 96) cache.delete(cache.keys().next().value)
    const imaginary = spectrum(osc)
    cache.set(
      key,
      ctx.createPeriodicWave(new Float32Array(imaginary.length), imaginary, { disableNormalization: true }),
    )
  }
  return cache.get(key)
}
