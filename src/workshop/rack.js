import { clamp, effects, randomSequence } from './model.js'
import { modEnvelope } from '../sound/modEnvelope.js'
import { period } from '../sampler/pitch.js'

export function extractSignals(buffer) {
  const rate = buffer.sampleRate,
    pcm = buffer.getChannelData(0),
    stride = Math.max(1, Math.floor(rate / 10000))
  const dynamics = [],
    pitch = [],
    rhythm = []
  for (let i = 0; i < 32; i++) {
    const start = Math.floor((i * pcm.length) / 32),
      end = Math.ceil(((i + 1) * pcm.length) / 32)
    let power = 0
    for (let j = start; j < end; j++) power += pcm[j] ** 2
    const level = Math.sqrt(power / Math.max(1, end - start))
    rhythm.push(Math.max(0, level - (dynamics.at(-1) ?? 0)))
    dynamics.push(level)
    const n = Math.min(Math.floor((pcm.length - start) / stride), Math.round((rate * 0.055) / stride))
    const root =
      n > 20 &&
      period(
        Float32Array.from({ length: n }, (_, j) => pcm[start + j * stride]),
        rate / stride,
      )
    pitch.push(root ? Math.log2(root.hz / 48) : 0)
  }
  const normalized = a => a.map(v => clamp(v / Math.max(0.0001, ...a)))
  return { dynamics: normalized(dynamics), pitch: normalized(pitch), rhythm: normalized(rhythm) }
}

const gain = (ctx, v) => {
  const node = ctx.createGain()
  node.gain.value = v
  return node
}
const impulseCache = new WeakMap()
function impulse(ctx, seconds) {
  if (!impulseCache.has(ctx)) impulseCache.set(ctx, new Map())
  const cache = impulseCache.get(ctx)
  if (!cache.has(seconds)) {
    const b = ctx.createBuffer(2, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate)
    const rand = randomSequence(147)
    for (let c = 0; c < 2; c++) {
      const a = b.getChannelData(c)
      for (let i = 0; i < a.length; i++) a[i] = (rand() * 2 - 1) * (1 - i / a.length) ** 3
    }
    if (cache.size >= 8) cache.delete(cache.keys().next().value)
    cache.set(seconds, b)
  }
  return cache.get(seconds)
}

// An odd-symmetric Hilbert FIR and a matched delay form an analytic pair.
// Multiplication by quadrature oscillators shifts all partials by the same Hz.
function frequencyShift(ctx, input, source, hz, connect) {
  const filter = ctx.createConvolver(),
    b = ctx.createBuffer(1, 127, ctx.sampleRate)
  const taps = b.getChannelData(0)
  for (let i = 0; i < taps.length; i++) {
    const k = i - 63
    if (k % 2) taps[i] = (2 / (Math.PI * k)) * (0.54 + 0.46 * Math.cos((Math.PI * k) / 63))
  }
  filter.normalize = false
  filter.buffer = b
  const delay = ctx.createDelay()
  delay.delayTime.value = 63 / ctx.sampleRate
  const output = gain(ctx, 1)
  for (const [path, real, imag] of [
    [delay, 1, 0],
    [filter, 0, -1],
  ]) {
    const osc = source(ctx.createOscillator())
    osc.setPeriodicWave(
      ctx.createPeriodicWave(new Float32Array([0, real]), new Float32Array([0, imag]), {
        disableNormalization: true,
      }),
    )
    osc.frequency.value = hz
    connect('shift', osc.frequency)
    const product = gain(ctx, 0)
    osc.connect(product.gain)
    input.connect(path).connect(product).connect(output)
  }
  return output
}

export function macroValues(d, event) {
  return d.macros.map(({ name, value }, i) => {
    const v = event.labMacro === name ? event.labValue : event['macro' + (i + 1)]
    return Number.isFinite(+v) ? clamp(+v) : value
  })
}
export function modulation(ctx, d, { event, start, cps, source, contour, adsr, duration, gate = duration, elapsed = 0 }) {
  const envelopes = []
  const cache = new Map(),
    macros = macroValues(d, event)
  function control(key) {
    if (cache.has(key)) return cache.get(key)
    let node
    if (key === 'env' && contour) node = contour
    else if (key === 'env2' || key === 'env3') {
      node = source(ctx.createConstantSource())
      envelopes.push(modEnvelope(node.offset,d,key === 'env2' ? 0 : 1,start,gate,elapsed))
    } else if (key === 'lfo') {
      const wave = source(ctx.createOscillator())
      wave.type = d.shape
      wave.frequency.value = d.rate
      node = source(ctx.createConstantSource())
      node.offset.value = 0.5
      wave.connect(gain(ctx, 0.5)).connect(node.offset)
    } else if (key === 'random' || key === 'steps' || d.signals[key]) {
      const random = randomSequence(73 + Math.floor(start * 1000))
      const data = d.signals[key] ?? (key === 'steps' ? d.steps : Array.from({ length: 32 }, random))
      const b = ctx.createBuffer(1, data.length * 128, ctx.sampleRate)
      data.forEach((v, i) => b.getChannelData(0).fill(v, i * 128, (i + 1) * 128))
      node = source(ctx.createBufferSource())
      node.buffer = b
      node.loop = true
      node.playbackRate.value = b.duration * cps * d.rate * (key === 'random' ? 0.25 : 1)
    } else {
      node = source(ctx.createConstantSource())
      if (key === 'env') {
        const a = Math.min(adsr.attack, duration)
        node.offset.setValueAtTime(0, start)
        node.offset.linearRampToValueAtTime(1, start + a)
        node.offset.setTargetAtTime(adsr.sustain, start + a, Math.max(0.001, adsr.decay * 0.33))
      } else node.offset.value = key === 'velocity' ? clamp(+(event.velocity ?? event.gain ?? 1)) : macros[+key[1]]
    }
    cache.set(key, node)
    return node
  }
  function route(target, param, scale, base = param.value, lo = -Infinity, hi = Infinity, inverse) {
    const routes = d.routes.filter(row => row.target === target)
    for (const r of routes) {
      const delta = r.amount * scale
      const limited = clamp(delta, lo - base, hi - base) / routes.length
      const signal = control(r.source).connect(gain(ctx, limited))
      signal.connect(param)
      if (inverse) signal.connect(gain(ctx, -1)).connect(inverse)
    }
  }
  route.release = (now, minimum = 0) => {
    for (const env of envelopes) env.release(now, minimum)
  }
  route.update = design => {
    for (const env of envelopes) env.update(design,ctx.currentTime)
  }
  return route
}

export function rack(ctx, input, items, source, route = () => {}, onFilter) {
  let current = input
  for (const fx of items) {
    if (!fx.enabled) continue
    const { type, mix } = fx
    const connect = (key, param) => {
      const s = effects[type][1][key]
      route(fx.id + '.' + key, param, s.max - s.min, fx[key], s.min, s.max)
    }
    const set = (param, key) => {
      param.value = fx[key]
      connect(key, param)
    }
    let wet
    if (['lowpass', 'highpass', 'bandpass', 'peaking'].includes(type)) {
      const filter = ctx.createBiquadFilter()
      filter.type = type
      set(filter.frequency, 'frequency')
      set(filter.Q, 'Q')
      if (type === 'peaking') set(filter.gain, 'gain')
      wet = current.connect(filter)
    } else if (type === 'compression') {
      const comp = ctx.createDynamicsCompressor()
      set(comp.threshold, 'threshold')
      set(comp.ratio, 'ratio')
      wet = current.connect(comp)
    } else if (['saturation', 'distortion', 'crush'].includes(type)) {
      const shape = ctx.createWaveShaper(),
        n = 2 ** (fx.bits ?? 8)
      shape.curve = Float32Array.from({ length: 4097 }, (_, i) => {
        const x = i / 2048 - 1
        return type === 'crush'
          ? (Math.round((x * n) / 2) * 2) / n
          : type === 'saturation'
            ? Math.tanh(x)
            : clamp(2 * x, -0.8, 0.8)
      })
      const boost = gain(ctx, fx.drive ?? 1)
      if (type !== 'crush') connect('drive', boost.gain)
      wet = current
        .connect(boost)
        .connect(shape)
        .connect(gain(ctx, type === 'crush' ? 1 : 0.54))
    } else if (type === 'reverb') {
      const conv = ctx.createConvolver()
      conv.buffer = impulse(ctx, fx.decay)
      wet = current.connect(conv)
    } else if (type === 'delay') {
      // Finite taps avoid a feedback cycle retaining a released instrument.
      wet = gain(ctx, 1)
      let tap = current
      for (let i = 0; i < 4; i++) {
        const delay = ctx.createDelay(1.1)
        set(delay.delayTime, 'time')
        tap = tap.connect(delay)
        tap.connect(wet)
        const feedback = gain(ctx, fx.feedback)
        connect('feedback', feedback.gain)
        tap = tap.connect(feedback)
      }
    } else if (type === 'shift') wet = frequencyShift(ctx, current, source, fx.shift, connect)
    else {
      const lfo = source(ctx.createOscillator())
      set(lfo.frequency, 'rate')
      const depth = gain(ctx, fx.depth)
      connect('depth', depth.gain)
      lfo.connect(depth)
      if (type === 'phaser') {
        wet = current
        for (const hz of [280, 550, 1100, 2200]) {
          const phase = ctx.createBiquadFilter()
          phase.type = 'allpass'
          phase.frequency.value = hz
          depth.connect(gain(ctx, 1150)).connect(phase.detune)
          wet = wet.connect(phase)
        }
      } else {
        const delay = ctx.createDelay(0.05)
        delay.delayTime.value = type === 'chorus' ? 0.019 : 0.0035
        depth.connect(gain(ctx, type === 'chorus' ? 0.004 : 0.003)).connect(delay.delayTime)
        wet = current.connect(delay)
      }
    }
    const dry = gain(ctx, 1 - mix),
      w = gain(ctx, mix),
      out = gain(ctx, 1)
    // A single modulation signal drives complementary dry and wet gains.
    route(fx.id + '.mix', w.gain, 1, mix, 0, 1, dry.gain)
    if (onFilter) onFilter(wet, w.gain, dry.gain)
    current.connect(dry).connect(out)
    wet.connect(w).connect(out)
    current = out
  }
  return current
}
