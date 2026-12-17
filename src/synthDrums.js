// Render small, deterministic percussion buffers on first use. Tone, pitch,
// transients and noise are all synthesized here, including for offline export.
export const drumNames = {
  bd: 'bd',
  kick: 'bd',
  bassdrum: 'bd',
  sd: 'sd',
  sn: 'sd',
  snare: 'sd',
  hh: 'hh',
  hat: 'hh',
  ch: 'hh',
  hihat: 'hh',
  oh: 'oh',
  openhat: 'oh',
  cp: 'cp',
  clap: 'cp',
  handclap: 'cp',
  rim: 'rim',
  rs: 'rim',
  ht: 'ht',
  mt: 'mt',
  tom: 'mt',
  lt: 'lt',
  perc: 'perc',
  click: 'click',
  cb: 'cb',
  cowbell: 'cb',
  cymbal: 'cr',
  crash: 'cr',
  cr: 'cr',
  rd: 'rd',
  ride: 'rd',
  shaker: 'shaker',
  maracas: 'shaker',
}
// A registered hit takes precedence. Only these two Phase kits have
// modeled variants when a bank is explicitly supplied without a pack.
export function modeledKit(bank, key) {
  return /^(tr808|tr909)$/i.test(bank) && Object.hasOwn(drumNames, key)
}

export const drumLengths = {
  bd: 0.72,
  sd: 0.42,
  hh: 0.18,
  oh: 0.74,
  cp: 0.42,
  rim: 0.21,
  click: 0.09,
  ht: 0.4,
  mt: 0.48,
  lt: 0.6,
  perc: 0.36,
  cb: 0.43,
  cr: 1.78,
  rd: 1.44,
  shaker: 0.16,
}
const tau = Math.PI * 2
const buffers = new WeakMap()

// Seeded noise keeps the same pattern sounding identical in a bounce.
export function randomSequence(seed) {
  let x = seed
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 2147483648 - 1
  }
}

function renderDrum(ctx, drum, index, bank) {
  const rate = ctx.sampleRate
  const duration = drumLengths[drum]
  const buffer = ctx.createBuffer(1, Math.ceil(rate * duration), rate)
  const data = buffer.getChannelData(0)
  const noise = randomSequence(48007 + index)
  const tuning = 2 ** ([0, 2, -2, 4, -4, 7, -5, 1][index] / 12)
  const bright = bank === 'tr909'
  const deep = bank === 'tr808'
  let prev = 0,
    smoothed = 0
  const metallic = [3211, 4617, 5272, 7112, 8041, 10049]
  for (let i = 0; i < data.length; i++) {
    const t = i / rate,
      phase = tau * t * tuning
    const raw = noise()
    const high = (raw - prev) * 0.5
    smoothed += (raw - smoothed) * 0.39
    const mid = smoothed - prev * 0.3
    prev = raw
    let x
    switch (drum) {
      case 'bd': {
        const pitch = deep ? 44 : bright ? 55 : 49
        const sweep = (1 - Math.exp(-t * 85)) * (bright ? 1.95 : 1.4)
        const tone = Math.sin(pitch * phase + tau * sweep)
        const body = Math.tanh(tone * (bright ? 1.88 : 1.3))
        x =
          1.72 * body * Math.exp(-t * (deep ? 5.6 : 9.6)) + high * Math.exp(-t * 440) * (bright ? 0.82 : 0.6)
        break
      }
      case 'sd':
        x =
          0.76 * Math.sin((bright ? 211 : 183) * phase - 3 * Math.exp(-t * 92)) * Math.exp(-t * 30) +
          0.27 * Math.sin(341 * phase) * Math.exp(-t * 35) +
          (raw * 0.65 + high * 0.37) * Math.exp(-t * (deep ? 14 : 20))
        break
      case 'cp': {
        const repeat = t < 0.032 ? (t % 0.011) * 280 : (t - 0.032) * 21
        x = (mid * 2.9 + high * 0.35) * Math.exp(-repeat)
        break
      }
      case 'shaker':
        x = 0.73 * high * Math.min(1, t * 38) * Math.exp(-t * 31)
        break
      case 'hh':
      case 'oh':
      case 'rd':
      case 'cr': {
        const decay = drum === 'hh' ? (bright ? 77 : 58) : drum === 'oh' ? 9 : 3.8
        let shimmer = 0
        for (const hz of metallic) shimmer += Math.sin(hz * phase)
        const chime = drum === 'rd' ? 0.18 * Math.sin(1260 * phase) + 0.1 * Math.sin(3285 * phase) : 0
        x =
          (high * (drum === 'cr' ? 0.55 : 0.42) + shimmer * (deep ? 0.059 : 0.036) + chime) *
          Math.exp(-t * decay)
        break
      }
      case 'rim':
      case 'click':
        x =
          (0.59 * Math.sin(932 * phase) + 0.51 * Math.sin(1591 * phase) + 0.23 * raw) *
          Math.exp(-t * (drum === 'click' ? 172 : 84))
        break
      case 'cb':
        x =
          (0.42 * Math.tanh(2.5 * Math.sin(540 * phase)) + 0.32 * Math.tanh(3 * Math.sin(808 * phase))) *
          Math.exp(-t * 16)
        break
      default: {
        const pitch = { ht: 188, mt: 143, lt: 98, perc: 350 }[drum]
        const tone = Math.sin(pitch * phase - 5 * Math.exp(-t * 53))
        x = tone * Math.exp((-t * 7) / duration) + 0.42 * high * Math.exp(-t * 250)
      }
    }
    data[i] = x * Math.min(1, t * 2600, (duration - t) * 56)
  }
  return buffer
}

export function drumBuffer(ctx, drum, variant, bank) {
  if (!buffers.has(ctx)) buffers.set(ctx, new Map())
  const cache = buffers.get(ctx)
  const index = Math.abs(Math.floor(variant)) % 8
  const key = drum + index + (bank === 'tr909' || bank === 'tr808' ? bank : '')
  if (!cache.has(key)) cache.set(key, renderDrum(ctx, drum, index, bank))
  return cache.get(key)
}
