import { editedLoop, planSample } from '../strudel/samplePlayback.js'
import { rack, modulation } from '../workshop/rack.js'
import { stretch } from '../resample/stretch.js'
export { sampleRateRatio } from '../strudel/samplePlayback.js'

// One edited buffer per immutable descriptor and original AudioBuffer. Every
// note has its own source and envelope. Never rewrite shared recording bytes.
const forwards = new WeakMap(), backwards = new WeakMap()
export function prepareSample(ctx, buffer, p, reserve, reverse = false) {
  const prepared = reverse ? backwards : forwards
  if (!prepared.has(buffer)) prepared.set(buffer, new WeakMap())
  const cache = prepared.get(buffer)
  if (cache.has(p)) return cache.get(p)
  const { start, end } = p.trimFrames
  const size = end - start, rate = buffer.sampleRate
  const { from, to, fade } = editedLoop(p, size, reverse)
  const readBackwards = Boolean(p.reverse) !== reverse
  const direct = !readBackwards && !start && size === buffer.length && !p.fadeInFrames &&
    !p.fadeOutFrames && !fade && !p.normalize
  if (!direct) reserve?.(size, buffer.numberOfChannels)
  const audio = direct ? buffer : ctx.createBuffer(buffer.numberOfChannels, size, rate)
  let peak = 0
  for (let channel = 0; !direct && channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel), out = audio.getChannelData(channel)
    for (let i = 0; i < size; i++) {
      let value = input[readBackwards ? end - i - 1 : start + i]
      const position = reverse ? size - 1 - i : i
      if (position < p.fadeInFrames) value *= position / p.fadeInFrames
      if (position >= size - p.fadeOutFrames) value *= (size - 1 - position) / p.fadeOutFrames
      out[i] = value
      if (p.normalize) peak = Math.max(peak, Math.abs(value))
    }
    // Overlap the tail with the loop head, then skip the already heard
    // frames on subsequent passes. Equal gain preserves a correlated hum.
    for (let i = 0; i < fade; i++) {
      const mix = (i + 1) / fade
      out[to - fade + i] = out[to - fade + i] * (1 - mix) + out[from + i] * mix
    }
  }
  const result = { audio, from: from + fade, to, gain: peak ? 1 / peak : 1 }
  cache.set(p, result)
  return result
}

// Each generation owns its original AudioBuffers. A reverse copy dies with
// that generation, even after a failed update. Charge it before allocation.
const reversed = new WeakMap(), shifted = new WeakMap()
function preparePitch(ctx, prepared, ratio, reserve) {
  if (!(ratio > 0) || ratio === 1) return prepared
  const { audio } = prepared
  if (!shifted.has(audio)) shifted.set(audio, new Map())
  const cache = shifted.get(audio)
  // Ordinary MIDI resolves to the same ratios every time. The engine
  // accounts for its buffers; keep unbudgeted keyboard auditions bounded.
  const cents = Math.round(120000 * Math.log2(ratio)) / 100
  if (cache.has(cents)) return { ...prepared, audio:cache.get(cents) }
  if (!reserve && cache.size >= 12) cache.delete(cache.keys().next().value)
  const release = reserve?.(audio.length, audio.numberOfChannels)
  try {
    const channels = Array.from({ length:audio.numberOfChannels }, (_, c) => audio.getChannelData(c))
    const pcm = stretch({ channels, rate:audio.sampleRate }, audio.length, [], () => cents / 100)
    const copy = ctx.createBuffer(audio.numberOfChannels, audio.length, audio.sampleRate)
    for (let c = 0; c < pcm.length; c++) copy.getChannelData(c).set(pcm[c])
    cache.set(cents, copy)
    return { ...prepared, audio:copy }
  } catch (cause) {
    release?.()
    throw cause
  }
}

export function preparePlayback(ctx, buffer, settings, plan, reserve) {
  if (settings.trimFrames) return preparePitch(ctx,
    prepareSample(ctx, buffer, settings, reserve, plan.reverse), plan.pitchRatio, reserve)
  if (!plan.reverse) return { audio:buffer, gain:1 }
  const audio = buffer
  if (!reversed.has(audio)) {
    reserve?.(audio.length, audio.numberOfChannels)
    const copy = ctx.createBuffer(audio.numberOfChannels, audio.length, audio.sampleRate)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const input = audio.getChannelData(c), output = copy.getChannelData(c)
      // The pinned sampler uses the channel index as the destination
      // frame offset. Local WAV edits retain their exact stereo alignment.
      for (let i = c; i < audio.length; i++) output[i] = input[audio.length - 1 - i + c]
    }
    reversed.set(audio, copy)
  }
  return { audio:reversed.get(audio), gain:1 }
}

function groupOutput(ctx, groups, source, input, start, plan, aggregate) {
  const { cutGroup, stack, elapsed, remaining } = plan
  if (cutGroup == null || !groups) return input
  const output = ctx.createGain()
  input.connect(output)
  const onset = start - elapsed
  let voices = groups.get(cutGroup)
  if (voices && (!stack || Math.abs(voices.onset - onset) > 1e-8)) {
    for (const fade of voices.fades) fade(voices.start === start ? onset : start)
    voices = null
  }
  function choke(at) {
    const end = Math.max(start, at + .01)
    output.gain.setValueAtTime(Math.max(0, Math.min(1, (end - start) / .01)), Math.max(at, start))
    output.gain.linearRampToValueAtTime(0, end)
    plan.remaining = Math.min(remaining, end - start)
    // Every layer shares this onset and cutoff. An earlier EOF on just
    // one channel must not shorten the other channels' held lifetime.
    if (aggregate) {
      aggregate.remaining = Math.min(aggregate.remaining, end - start)
      aggregate.length = Math.min(aggregate.length, aggregate.remaining)
    }
    const note = aggregate ?? plan
    if (note.history) note.history.row.expires = note.history.start + note.remaining
    // On a partial fade Firefox can retire the last node before the
    // mix compressor emits its lookahead. Hold zero through that tail.
    const flush = at < start ? .01 : 0
    if (flush) output.gain.setValueAtTime(0, end + flush)
    source.stop(start + Math.min(remaining, plan.remaining + flush))
  }
  if (plan.chokeElapsed != null) {
    choke(start - plan.chokeElapsed)
    if (!voices) groups.delete(cutGroup)
    return output
  }
  if (!voices) {
    voices = { onset, start, fades:new Set() }
    groups.set(cutGroup, voices)
  }
  voices.fades.add(choke)
  source.addEventListener('ended', () => {
    voices.fades.delete(choke)
    if (!voices.fades.size && groups.get(cutGroup) === voices) groups.delete(cutGroup)
  }, {once:true})
  return output
}

// A stereo pair or stack is one note to the mixer, even if an attack
// finishes before its sustaining layers. Choke sibling notes just once.
function layeredVoice(ctx, settings, event, plan) {
  const output = ctx.createGain()
  const voices = []
  try {
    for (const part of plan.layers) {
      const sample = settings.layers[part.index]
      const buffer = event.buffers?.get(sample.assetId)
      if (!buffer) throw Error('Relink the missing SF2 layer before playing this pattern.')
      part.stack = plan.stack || voices.length > 0
      part.chokeElapsed = plan.chokeElapsed
      const voice = sampleVoice(ctx, buffer, sample, { ...event, plan:part, aggregate:plan })
      voices.push(voice)
      voice.output.connect(output)
    }
  } catch (error) {
    for (const voice of voices) voice.stop()
    throw error
  }
  return {
    output, sources:voices.map(v => v.source), length:plan.length,
    release() { for (const voice of voices) voice.release() },
    stop(time) { for (const voice of voices) voice.stop(time) },
  }
}

export function onSampleEnded(hit, done) {
  let active = hit.sources.length
  for (const source of hit.sources) source.addEventListener('ended', () => {
    if (!--active) done()
  }, { once:true })
}

export function sampleVoice(ctx, buffer, settings, event) {
  const { start = ctx.currentTime, groups } = event
  const plan = event.plan ?? planSample({ sample:settings, value:event.value ?? {} }, null,
    { ...event, sampleRate:buffer.sampleRate })
  if (!plan) return
  if (plan.layers) return layeredVoice(ctx, settings, event, plan)
  const { rate:speed, offset, length, elapsed, remaining, gate, loop, adsr } = plan
  const { audio, gain:preparedGain } = preparePlayback(ctx, buffer, settings, plan, event.reserve)
  const fx = settings.padFx
  const gain = preparedGain * (settings.soundfont?.gain ?? 1) * (fx?.gain ?? 1)
  const source = event.createSource ? event.createSource(ctx, audio, plan) : ctx.createBufferSource()
  if (!event.createSource) {
    source.buffer = audio
    source.playbackRate.value = speed
    source.loop = loop
    if (loop) {
      source.loopStart = plan.loopStart
      source.loopEnd = plan.loopEnd
    }
  }
  const envelope = ctx.createGain()
  source.connect(envelope)
  const amplitude = envelope.gain
  const { attack, decay, sustain, release } = adsr
  const levelAt = t => gain * (t < attack ? t / attack :
    1 + (sustain - 1) * Math.min(1, (t - attack) / decay))
  // Rebuild the envelope at the original phase, including a seek into a
  // release or a note-off during attack. The source may reach EOF earlier.
  function schedule(off) {
    const level = levelAt(off)
    const value = t => t < off ? levelAt(t) : level * Math.max(0, 1 - (t - off) / release)
    amplitude.setValueAtTime(value(elapsed), start)
    const point = t => amplitude.linearRampToValueAtTime(value(t), start + (t - elapsed))
    for (const t of [attack, attack + decay]) if (t > elapsed && t < off) point(t)
    if (Number.isFinite(off)) {
      if (off > elapsed) point(off)
      amplitude.linearRampToValueAtTime(0, start + (off + release - elapsed))
      source.stop(start + Math.min(remaining, off + release - elapsed) + .01)
    }
  }
  source.start(start, offset)
  schedule(gate)
  if (Number.isFinite(event.gateLimit)) source.stop(start + Math.min(remaining + .01, event.gateLimit))
  let output = groupOutput(ctx, groups, source, envelope, start, plan, event.aggregate)
  if (fx?.lowpass < 20000) {
    output = output.connect(ctx.createBiquadFilter())
    output.type = 'lowpass'
    output.frequency.value = Math.min(fx.lowpass, ctx.sampleRate / 2)
  }
  const pan = fx?.pan ?? settings.soundfont?.pan
  if (pan) {
    output = output.connect(ctx.createStereoPanner())
    output.pan.value = pan
  }
  let modulationRelease
  if (settings.design?.routes.length || settings.design?.rack.length) {
    const d=settings.design, controls=[]
    const add = node => {controls.push(node);return node}
    const route=modulation(ctx,d,{event:event.value??{},start,cps:event.cps??.5,source:add,adsr,duration:length,gate,elapsed})
    modulationRelease = route.release
    const pan=ctx.createStereoPanner(), level=ctx.createGain()
    if(d.routes.some(r=>r.target==='cutoff')){
      const tone=ctx.createBiquadFilter()
      tone.frequency.value=Math.min(20000,ctx.sampleRate*.49)
      route('cutoff',tone.detune,4800)
      output=output.connect(tone)
    }
    route('tune',source.detune,1200)
    route('pan',pan.pan,1,0,-1,1)
    route('level',level.gain,1,1,0,2)
    output=rack(ctx,output.connect(pan).connect(level),d.rack,add,route)
    for(const control of controls) {
      control.start(start)
      if (Number.isFinite(remaining)) control.stop(start+remaining+.01)
      source.addEventListener('ended',()=>control.stop(),{once:true})
    }
  }
  let finished = Number.isFinite(length)
  return {
    source, sources:[source], output, length, speed,
    release() {
      if (finished || !loop) return
      finished = true
      modulationRelease?.(ctx.currentTime,.06)
      amplitude.cancelScheduledValues(start)
      schedule(Math.max(.06, ctx.currentTime - start))
    },
    stop(at = ctx.currentTime) {
      finished = true
      source.stop(at)
    },
  }
}
