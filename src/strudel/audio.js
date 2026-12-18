import { getPitchEnvelope, getVibratoOscillator } from './dsp/helpers.mjs'
import { superdough } from './dsp/superdough.mjs'
import { SuperdoughAudioController } from './dsp/superdoughoutput.mjs'
import { withController } from './dsp/audioContext.mjs'
import { createOutputs } from './outputs.js'
import { voices, validateVoice } from './instruments.js'
import { extensionSource, extensionEffect, removeDoughControls, reserveExtensions } from './extensions/audio.js'
import { wavetableVoice } from './wavetable.js'
import { sampleVoice, onSampleEnded } from '../sampler/voice.js'
import { mappedVoice } from '../sampler/mapping.js'
import { drumBuffer, drumNames } from '../synthDrums.js'
import { soundKey, eventSpeed } from '../synthVoices.js'

const loaded = new WeakMap()
export function prepareAudio(ctx) {
  // Simple oscillators, samples and native filters still work on hosts
  // without AudioWorklet. Worklet-only processors fail at the source file.
  if (!ctx.audioWorklet) return
  if (!loaded.has(ctx)) {
    const url = new URL('./dsp/worklets.mjs', import.meta.url)
    loaded.set(
      ctx,
      ctx.audioWorklet.addModule(url.href).catch((error) => {
        loaded.delete(ctx)
        throw new Error('Unable to load the bundled Strudel processors. ' + error.message)
      }),
    )
  }
  return loaded.get(ctx)
}

function sampleSource(ctx, media, event, sample, cps) {
  const buffer = (event.sample ? media.packBuffers : media.buffers).get(sample.assetId)
  if (!buffer) throw Error('Relink the missing sample before playing this pattern.')
  return (start, onEnded) => {
    const options = { ...event, start, cps, plan: event.samplePlan, groups: media.groups, buffers: media.packBuffers }
    const hit = sample.wavetable
      ? wavetableVoice(ctx, media.packBuffers, sample, options, cps)
      : sampleVoice(ctx, buffer, sample, options)
    if (!hit) return
    let node = hit.output
    if (sample.soundfont) {
      node = node.connect(new GainNode(ctx, { gain: 0.3 }))
      for (const source of hit.sources) getPitchEnvelope(source.detune, event.value, start, start + hit.length)
    }
    const vibrato = getVibratoOscillator(hit.sources[0].detune, event.value, start)
    if (vibrato) for (const source of hit.sources.slice(1)) vibrato.nodes.vib_gain[0].connect(source.detune)
    onSampleEnded(hit, () => {
      vibrato?.stop()
      onEnded()
    })
    return {
      node,
      nodes: { source: hit.sources, ...vibrato?.nodes },
      stop: hit.stop,
      end: start + (event.samplePlan?.remaining ?? hit.length),
    }
  }
}

// The built-in Phase kit stays usable offline. A verified pack hit always
// takes precedence. Both feed exactly one copy of the Strudel effects.
function drumSource(ctx, event, key) {
  const value = event.value
  const buffer = drumBuffer(ctx, drumNames[key], Number(value.n) || 0, String(value.bank).toLowerCase())
  return (start, onEnded) => {
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.playbackRate.value = Math.max(0.05, eventSpeed(value))
    const end =
      start +
      Math.min(
        buffer.duration / node.playbackRate.value,
        value.clip != null ? event.duration : Infinity,
        event.gateLimit ?? Infinity,
      )
    node.onended = onEnded
    node.start(start)
    node.stop(end)
    return { node, end, nodes: { source: [node] }, stop: (time) => node.stop(time) }
  }
}

export function createAudioHost(ctx, destination, media, options = {}) {
  const output = createOutputs(ctx, destination, options)
  const controller = new SuperdoughAudioController(ctx, output, options)
  const { activeSoundSources } = controller
  function trigger(event, onset, cps) {
    if (controller.stopped || Number(event.value.speed) === 0) return false
    const s = soundKey(event.value.s ?? event.value.sound) || 'triangle'
    const sample = event.sample ?? mappedVoice(media?.instruments.get(s), event.value)
    const prepared = event.value._phaseExtension
      ? extensionSource(ctx,event)
      : sample
        ? sampleSource(ctx, media, event, sample, cps)
        : Object.hasOwn(drumNames, s)
          ? drumSource(ctx, event, s)
          : null
    if (!prepared && !voices.has(s)) throw Error('Unavailable Strudel sound “' + s + '”.')
    // Retain the original worker value for capture and replay. SuperDough
    // attaches duration and resolves modulator positions on its own copy.
    const value = { ...structuredClone(event.value), s }
    validateVoice(value, event.duration, media?.impulses)
    if (value._phaseExtension?.kind === 'dough') removeDoughControls(value)
    for (const fx of [value, ...(value.FX ?? [])]) {
      if (fx.ir != null) fx.ir = media.impulses.get(fx)
    }
    const budget = reserveExtensions(ctx,event,onset)
    if (!budget) return withController(controller, () =>
      superdough(value, onset, event.duration, cps, event.cycle ?? 0, prepared),
    )
    const effect = (recipe,start,gateEnd,end) => extensionEffect(ctx,recipe,start,gateEnd,end,event.elapsed ?? 0)
    try {
      return withController(controller, () =>
        superdough(value, onset, event.duration, cps, event.cycle ?? 0, prepared, effect, budget),
      )
    } catch (error) {
      budget.end = 0
      throw error
    }
  }
  function stop(time = ctx.currentTime) {
    if (controller.stopped) return
    controller.stopped = true
    const now = Math.max(time, ctx.currentTime)
    output.fade(now)
    for (const voice of activeSoundSources.values()) voice.stop(now + 0.012)
    activeSoundSources.clear()
    if (!ctx.startRendering) setTimeout(() => controller.disconnect(), (now - ctx.currentTime) * 1000 + 80)
  }
  return {
    trigger,
    stop,
    tap: output.tap,
    buses: controller.buses,
    get activeVoices() {
      return activeSoundSources.size
    },
    get orbitCount() {
      return Object.keys(controller.nodes).length
    },
  }
}
