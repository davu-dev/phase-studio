import { auxiliaryVoices } from './auxiliary.js'
import { clamp, number, oscillatorFields, periodicWave } from '../synthPatches.js'

// Undefined voices preserves the original pair whose tuning follows width.
// Explicit unison decouples the cents spread from stereo placement.
export function unison(o, width, event, held) {
  const legacy = o.voices == null
  const count = legacy ? held || width > 0 ? 2 : 1 : o.voices
  const spread = legacy ? width * number(event.detune, 6.4, 0, 100) : number(event.detune, o.spread ?? 12, 0, 100)
  const level = count === 1 ? o.level : o.level * (1 + width * .14) / count
  return Array.from({ length:count }, (_, i) => {
    const side = count === 1 ? 0 : i * 2 / (count - 1) - 1
    return { level, pan:side * width, detune:o.fine + side * spread }
  })
}

// Wavetable controls in a pattern address A. Match the sampler's positive
// scan: a depth of one at position zero traverses the entire table. Lab's
// own LFO is bipolar and can move in either direction around a set point.
export function motionPlan(o, patch, event, cps, held) {
  const scan = event.wtrate != null || event.wtdepth != null || event.wtsync != null
  const target = scan || event.wtenv != null ? 'position' : o.motion ?? 'position'
  const signed = target === 'bend' || target === 'skew'
  const scale = signed ? .5 : 1
  const amount = scan ? number(event.wtdepth, .5, -1, 1) : o.lfo ?? 0
  const env = number(event.wtenv, o.env ?? 0, -1, 1) * scale
  const lfo = amount * (scan ? .5 : scale)
  const base = ((o[target] ?? 0) + Number(signed)) * scale + (scan ? lfo : 0)
  const steps = target === 'position' ? o.table === 'Custom' ? o.frames.length - 1 : 3 : 6
  if (!steps || (!lfo && !env)) return
  // A held note may move to another area of the table while a knob is
  // turning. Scheduled notes only need to synthesize reachable frames.
  const first = held ? 0 : Math.floor(clamp(base - Math.abs(lfo) + Math.min(0, env)) * steps)
  const last = held ? steps : Math.ceil(clamp(base + Math.abs(lfo) + Math.max(0, env)) * steps)
  const rate = scan ? event.wtsync == null ? number(event.wtrate, 1, 0, 100)
    : number(event.wtsync, 1, 0, 100) * cps : patch.lfoRate
  return { target, base, env, lfo, rate, steps, first, last, signed, scan }
}

// One triangular interpolation weight per frame, shared by every unison
// copy. Frame zero has intrinsic gain 1, so *all* transfer curves map
// silence to silence. No DC output can keep a released note's graph alive.
const curves = new Map()
function weight(steps, index) {
  const key = steps * 8 + index
  if (!curves.has(key)) {
    const size = steps * 64
    curves.set(key, Float32Array.from({ length:size * 2 + 1 }, (_, i) =>
      Math.max(0, 1 - Math.abs(Math.max(0, (i - size) / 64) - index)) - Number(index === 0)))
  }
  return curves.get(key)
}

const triangles = new WeakMap()
function scanWave(ctx) {
  if (!triangles.has(ctx)) {
    // Cosine series starts at the bottom of the triangle at note-on.
    const real = Float32Array.from({ length:64 }, (_, i) => i % 2 ? -8 / (Math.PI * i) ** 2 : 0)
    triangles.set(ctx, ctx.createPeriodicWave(real, new Float32Array(real.length)))
  }
  return triangles.get(ctx)
}

function sameWave(a, b, moving) {
  return a && ['table', 'position', 'sync', 'bend', 'skew', 'fold', 'fm', 'ratio'].every(k => k === moving || a[k] === b[k]) &&
    (a.frames === b.frames || a.frames?.length === b.frames?.length &&
      a.frames.every((frame, i) => frame.every((v, j) => v === b.frames[i][j])))
}

// Native periodic waves are band-limited by Web Audio. Start the voices
// for each frame in phase and feed them identical FM and pitch modulation.
// Only their gains change as the scanner crosses a frame boundary.
function oscillatorLayer(ctx, output, options, plan, count) {
  const { held, frequency, createSource, pitchParams, carriers, pitch, fm, envelope, gain } = options
  const sources = []
  const make = node => {
    if (held) sources.push(node)
    else createSource(node)
    return node
  }
  const mix = held ? gain(ctx, 1) : output
  if (held) mix.connect(output)
  const bands = []
  let position, lfo, lfoGain, envGain
  if (plan) {
    position = make(ctx.createConstantSource())
    if (held || plan.lfo) {
      lfo = make(ctx.createOscillator())
      if (plan.scan) lfo.setPeriodicWave(scanWave(ctx))
      lfoGain = gain(ctx, 0)
      lfo.connect(lfoGain).connect(position.offset)
    }
    if (held || plan.env) {
      envGain = gain(ctx, 0)
      envelope.connect(envGain).connect(position.offset)
    }
    for (let i = plan.first; i <= plan.last; i++) {
      const shaper = ctx.createWaveShaper()
      shaper.curve = weight(plan.steps, i)
      position.connect(shaper)
      const value = i / plan.steps
      bands.push({ shaper, level:Number(i === 0), value:plan.signed ? 2 * value - 1 : value })
    }
  } else bands.push({})

  let modulator, depth
  if (options.dynamicFM) {
    modulator = make(ctx.createOscillator())
    depth = gain(ctx, 0)
    modulator.connect(depth)
  }
  const stacks = Array.from({ length:count }, () => {
    const volume = gain(ctx, 0)
    const pan = count > 1 && ctx.createStereoPanner()
    if (pan) volume.connect(pan).connect(mix)
    else volume.connect(mix)
    const voices = bands.map(({ shaper, level }) => {
      const source = make(ctx.createOscillator())
      if (shaper) {
        const blend = gain(ctx, level)
        shaper.connect(blend.gain)
        source.connect(blend).connect(volume)
      } else source.connect(volume)
      if (held) {
        pitch.connect(source.detune)
        fm?.connect(source.frequency)
      } else {
        pitchParams.push(source.detune)
        carriers.push(source.frequency)
      }
      depth?.connect(source.frequency)
      return source
    })
    return { volume, pan, voices }
  })

  let previous
  function update(o, patch, motion, tuning) {
    const set = (param, value) => {
      if (!previous) param.value = value
      else param.setTargetAtTime(value, ctx.currentTime, .009)
    }
    const hz = clamp(frequency * 2 ** (o.octave + o.semitone / 12), 1, ctx.sampleRate * .48)
    if (motion) {
      set(position.offset, motion.base)
      if (lfo) {
        if (!motion.scan && lfo.type !== patch.lfoShape) lfo.type = patch.lfoShape
        set(lfo.frequency, motion.rate)
        set(lfoGain.gain, motion.lfo)
      }
      if (envGain) set(envGain.gain, motion.env)
    }
    if (modulator) {
      const rate = clamp(hz * (o.ratio ?? 2), 1, ctx.sampleRate * .48)
      set(modulator.frequency, rate)
      set(depth.gain, rate * (o.fm ?? 0))
    }
    const waves = !sameWave(previous, o, motion?.target) && bands.map(({ value }) =>
      periodicWave(ctx, motion ? { ...o, [motion.target]:value } : o))
    for (const [i, { volume, pan, voices }] of stacks.entries()) {
      set(volume.gain, tuning[i].level)
      if (pan) set(pan.pan, tuning[i].pan)
      for (const [j, source] of voices.entries()) {
        if (waves) source.setPeriodicWave(waves[j])
        set(source.frequency, hz)
        set(source.detune, tuning[i].detune)
      }
    }
    previous = o
  }
  return {
    count, plan, update, dynamicFM:options.dynamicFM,
    start(time, fade) {
      if (fade) {
        mix.gain.setValueAtTime(0, time)
        mix.gain.linearRampToValueAtTime(1, time + .012)
      }
      for (const source of sources) source.start(time)
    },
    retire(time) {
      mix.gain.cancelScheduledValues(time)
      mix.gain.setValueAtTime(mix.gain.value, time)
      mix.gain.linearRampToValueAtTime(0, time + .012)
      sources[0].onended = () => {
        mix.disconnect()
        if (envGain) envelope.disconnect(envGain)
        for (const { voices } of stacks) for (const source of voices) {
          pitch.disconnect(source.detune)
          fm?.disconnect(source.frequency)
        }
      }
      this.stop(time + .014)
    },
    stop(time) { for (const source of sources) source.stop(time) },
  }
}

export function oscillatorBank(ctx, output, patch, event, options) {
  const { createSource, start, held, pitchParams, carriers, cps } = options
  const layers = new Map()
  // Stable pitch inputs keep modulation attached as a held note gains or
  // loses oscillators, voices or moving frames during a live edit.
  if (held) {
    options.pitch = createSource(ctx.createConstantSource())
    options.pitch.offset.value = 0
    pitchParams.push(options.pitch.offset)
    if (event.fmi) {
      options.fm = createSource(ctx.createConstantSource())
      options.fm.offset.value = 0
      carriers.push(options.fm.offset)
    }
  }
  const auxiliary = auxiliaryVoices(ctx, output, options)
  function update(p, initial = false) {
    if (!initial) options.routing?.update(p)
    auxiliary(p, initial)
    const time = initial ? start : Math.max(start, ctx.currentTime)
    for (const field of oscillatorFields) {
      let osc = p[field]
      let layer = layers.get(field)
      if (!osc?.enabled || !osc.level) {
        if (layer) layer.retire(time)
        layers.delete(field)
        continue
      }
      const wt = field === 'oscA' ? event : {}
      if (wt.wt != null) osc = { ...osc, position:number(wt.wt) }
      const motion = motionPlan(osc, p, wt, cps, held)
      const tuning = unison(osc, p.width, event, held)
      // Integer-ratio FM is already encoded in the periodic wave. Other
      // ratios need a free-running modulator shared by the unison stack.
      const dynamicFM = !!osc.fm && !Number.isInteger(osc.ratio ?? 2)
      const rebuild = !layer || layer.count !== tuning.length || layer.dynamicFM !== dynamicFM ||
        layer.plan?.target !== motion?.target || layer.plan?.steps !== motion?.steps
      if (rebuild) {
        layer?.retire(time)
        layer = oscillatorLayer(ctx, options.routing?.input(field) ?? output, { ...options, dynamicFM }, motion, tuning.length)
        layers.set(field, layer)
      }
      layer.update(osc, p, motion, tuning)
      if (held && rebuild) layer.start(time, !initial)
    }
  }
  update(patch, true)
  return {
    update,
    stop(time) { for (const layer of layers.values()) layer.stop(time) },
  }
}
