import { clamp, engineSpecs } from './model.js'
import { engineBuffer } from './engines.js'
import { rack } from './rack.js'
import { filterRouting } from '../sound/filterRouting.js'
import { oscillatorBank } from '../sound/oscillators.js'
import { validatePatch } from '../synthPatches.js'

export function layer(name, program) {
  return {
    name,
    ...program,
    low: 0,
    high: 127,
    min: 1,
    max: 127,
    level: 0.8,
    pan: 0,
    tune: 0,
    rack: [],
    enabled: true,
  }
}
export function weights(d, event, frequency) {
  const x = Number.isFinite(+event.labX) ? clamp(+event.labX) : d.x
  const y = Number.isFinite(+event.labY) ? clamp(+event.labY) : d.y
  const pitch = Math.round(69 + 12 * Math.log2(frequency / 440))
  // Visual phrases use gain for note velocity. Explicit Strudel velocity wins.
  const velocity = clamp(Math.round((event.velocity ?? event.gain ?? 1) * 127), 1, 127)
  const vector =
    d.layers.length === 1
      ? [1]
      : d.layers.length === 2
        ? [1 - x, x]
        : [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y]
  return d.layers.map((l, i) =>
    l.enabled && l.low <= pitch && pitch <= l.high && l.min <= velocity && velocity <= l.max
      ? Math.sqrt(vector[i]) * l.level
      : 0,
  )
}
// Named event overrides are note-local and follow the same bounds as the editor.
export function eventEngine(engine, event) {
  const { labParam: key, labAmount: value, labSeed } = event
  const specs = engineSpecs[engine.type][1]
  let next = engine
  if (typeof key === 'string' && Object.hasOwn(specs, key) && Number.isFinite(+value)) {
    const { min, max, step } = specs[key]
    next = { ...next, [key]: clamp(step === 1 ? Math.round(value) : +value, min, max) }
  }
  if (Number.isFinite(+labSeed)) next = { ...next, seed: clamp(Math.round(labSeed), 1, 2147483647) }
  return next
}

export function layeredBank(ctx, output, patch, event, options, route) {
  const d = patch.design,
    { frequency, createSource, gain, pitchParams } = options
  const volume = weights(d, event, frequency),
    levels = []
  const layers = d.layers.length ? d.layers : [layer(patch.name, { engine: d.engine, level: 1 })]
  for (const [i, l] of layers.entries()) {
    const level = d.layers.length ? volume[i] : 1
    if (!l.enabled || (!level && !options.held)) continue
    const hz = frequency * 2 ** (l.tune / 12)
    let signal, routed
    if (l.engine) {
      const e = eventEngine(l.engine, event)
      const src = createSource(ctx.createBufferSource())
      src.buffer = engineBuffer(ctx, e)
      src.loop = ['granular', 'spectral', 'additive', 'texture'].includes(e.type)
      const root = ['sample', 'granular', 'spectral'].includes(e.type)
        ? e.source.root
        : e.type === 'drum'
          ? 130.8128
          : 220
      src.playbackRate.value = clamp(hz / root, 0.01, 64)
      pitchParams.push(src.detune)
      signal = src
    } else {
      const voice = validatePatch(l.synth)
      const input = gain(ctx, 1)
      const routing = filterRouting(ctx,input,{ ...voice, design:{rack:l.rack} },false,gain)
      oscillatorBank(ctx, input, voice, event, { ...options, routing, frequency: hz, held: false })
      // A copied synth layer uses its own filter and its own insert rack.
      // Its routes never skip the enclosing instrument's master filter.
      const path = (inlet, direct) => {
        const filter = ctx.createBiquadFilter()
        filter.type = voice.filter
        filter.frequency.value = voice.cutoff
        filter.Q.value = voice.resonance * 10
        const filtered = inlet.connect(gain(ctx,voice.volume)).connect(filter)
        if (!direct) return filtered
        const sum = gain(ctx,1)
        filtered.connect(sum)
        direct.connect(gain(ctx,voice.volume)).connect(sum)
        return sum
      }
      signal = path(input,routing?.filter2)
      if (routing?.split) {
        signal = routing.finish(signal,path(routing.filter1,routing.bypass),createSource)
        routed = true
      }
    }
    const pan = ctx.createStereoPanner(),
      fader = gain(ctx, level)
    levels[i] = fader
    pan.pan.value = l.pan
    const trim = gain(ctx, 1)
    route('layer' + i, trim.gain, 1, 1, 0, 2)
    if (!routed) signal = rack(ctx,signal,l.rack,createSource)
    signal.connect(trim).connect(fader).connect(pan).connect(output)
  }
  return {
    update(p) {
      if (!p.design?.layers.length) return
      weights(p.design, event, frequency).forEach((v, i) =>
        levels[i]?.gain.setTargetAtTime(v, ctx.currentTime, 0.018),
      )
    },
    stop() {}, // All layers use the owning note's shared source list.
  }
}
