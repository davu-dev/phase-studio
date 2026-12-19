import { wavetableVoice } from './strudel/wavetable.js'
import { sampleVoice, onSampleEnded } from './sampler/voice.js'
import { mappedVoice } from './sampler/mapping.js'
import { secondsAt } from './studio/time.js'
import { loadBuffer } from './sampler/buffers.js'
import { factoryPatches, clamp, number, oscillatorFields, validatePatch } from './synthPatches.js'
import { rack, modulation as routes } from './workshop/rack.js'
import { layeredBank } from './workshop/layers.js'
import { filterRouting } from './sound/filterRouting.js'
import { oscillatorBank } from './sound/oscillators.js'
import { drumNames, drumBuffer, randomSequence } from './synthDrums.js'
import { colors, resolveVoice, soundKey, eventGain, eventSpeed, eventFrequency } from './synthVoices.js'
import { liveContext, recoverAudio, releaseAudio } from './liveAudio.js'
export { supportsSound } from './synthVoices.js'
export {
  factoryPatches,
  newPatch,
  validatePatch,
  waveTables,
  waveSamples,
  patchSlug,
} from './synthPatches.js'

const [keys, bass, pluck] = factoryPatches
const triangle = {
  ...keys,
  oscA: { ...keys.oscA, position: 1 / 3, level: 1 },
  oscB: { ...keys.oscB, enabled: false },
  cutoff: 20000,
  resonance: 0,
  envAmount: 0,
  lfoAmount: 0,
  drive: 0,
  delay: 0,
  reverb: 0,
  width: 0,
  volume: 0.8,
  attack: 0.006,
  decay: 0.1,
  sustain: 1,
  release: 0.05,
}
const basic = (position) => ({ ...triangle, oscA: { ...triangle.oscA, position } })
const saw = basic(2 / 3),
  square = basic(1),
  sine = basic(0)
const sounds = {
  sine,
  triangle,
  tri: triangle,
  square,
  pulse: square,
  saw,
  sawtooth: saw,
  supersaw: { ...saw, width: 1, oscB: { ...saw.oscA, level: 0.41, fine: 12 }, volume: 0.69 },
  bass,
  keys,
  pluck,
  piano: {
    ...keys,
    attack: 0.004,
    decay: 0.98,
    sustain: 0.13,
    release: 0.33,
    reverb: 0.16,
    delay: 0,
    width: 0.17,
    cutoff: 1650,
    envAmount: 0.44,
  },
  electricpiano: {
    ...keys,
    attack: 0.006,
    decay: 0.86,
    sustain: 0.29,
    release: 0.38,
    delay: 0.045,
    oscB: { ...keys.oscB, table: 'Prism', octave: 1 },
  },
  organ: {
    ...triangle,
    oscA: { ...sine.oscA, table: 'Hollow', position: 0.3, level: 0.74 },
    oscB: { ...sine.oscA, octave: 1, level: 0.46 },
    width: 0.42,
    reverb: 0.14,
  },
  bell: {
    ...pluck,
    attack: 0.003,
    decay: 1.7,
    sustain: 0,
    release: 1.8,
    oscB: { ...pluck.oscB, semitone: 7, fine: 43 },
    cutoff: 4900,
    delay: 0.08,
  },
  pad: {
    ...keys,
    attack: 0.29,
    decay: 0.63,
    sustain: 0.72,
    release: 2,
    width: 0.93,
    reverb: 0.46,
    cutoff: 1200,
  },
  flute: { ...triangle, attack: 0.06, release: 0.14, lfoRate: 5, lfoAmount: 0.12 },
  strings: {
    ...keys,
    oscA: saw.oscA,
    attack: 0.17,
    sustain: 0.76,
    release: 0.74,
    width: 0.89,
    cutoff: 2900,
    delay: 0,
  },
}
export const builtInSounds = [...Object.keys(drumNames), ...Object.keys(sounds), ...colors]

const gain = (ctx, value) => {
  const node = ctx.createGain()
  node.gain.value = value
  return node
}

// BiquadFilter interprets Q in dB for high/low pass but needs a
// positive linear value for band pass and notch.
const filterQ = (p) =>
  p.filter === 'bandpass' || p.filter === 'notch' ? 0.4 + p.resonance * 11.6 : p.resonance * 15 - 3
function filter(ctx, type, frequency, q) {
  const node = ctx.createBiquadFilter()
  node.type = type
  node.frequency.value = clamp(frequency, 16, ctx.sampleRate * 0.49)
  node.Q.value = type === 'bandpass' || type === 'notch' ? Math.max(0.1, q) : q
  return node
}

// Piecewise exponential decay and release. Split at note-off, including when
// notes end in the middle of attack. Works identically in OfflineAudioContext.
function envelope(param, start, duration, a, d, s, r, peak = 1) {
  const end = start + duration
  const attack = Math.max(0.001, a),
    decay = Math.max(0.001, d)
  const point = (time, value) => param.linearRampToValueAtTime(value * peak, start + time)
  param.setValueAtTime(0, start)
  let value = Math.min(1, duration / attack)
  point(Math.min(duration, attack), value)
  if (duration > attack && s !== 1) {
    const portion = Math.min(1, (duration - attack) / decay)
    for (const k of [0.06, 0.16, 0.32, 0.56, 0.78, 1]) {
      const t = Math.min(k, portion)
      value = s + (1 - s) * (1 - t) ** 3
      point(attack + t * decay, value)
      if (t === portion) break
    }
  }
  if (Number.isFinite(duration)) {
    param.setValueAtTime(value * peak, end)
    for (const k of [0.09, 0.24, 0.48, 0.72, 1]) point(duration + r * k, value * (1 - k) ** 3)
  }
}

function releaseHeld(param, now, duration) {
  const value = param.value
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now)
  else {
    param.cancelScheduledValues(now)
    param.setValueAtTime(value, now)
  }
  for (const k of [0.09, 0.24, 0.48, 0.72, 1]) {
    param.linearRampToValueAtTime(value * (1 - k) ** 3, now + duration * k)
  }
}

const noises = new WeakMap(),
  rooms = new WeakMap()
function noiseBuffer(ctx) {
  if (noises.has(ctx)) return noises.get(ctx)
  const noise = randomSequence(414295)
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const channel = buffer.getChannelData(0)
  for (let i = 0; i < channel.length; i++) channel[i] = noise()
  noises.set(ctx, buffer)
  return buffer
}

function impulse(ctx) {
  if (rooms.has(ctx)) return rooms.get(ctx)
  const noise = randomSequence(759331)
  const buffer = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.95), ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const channel = buffer.getChannelData(c)
    for (let i = 0; i < channel.length; i++) {
      const t = i / ctx.sampleRate - 0.016
      channel[i] = t < 0 ? 0 : noise() * Math.exp(-3.45 * t) * Math.min(1, t * 180)
    }
  }
  rooms.set(ctx, buffer)
  return buffer
}

// One room per file, and one echo line per timing setting. Bound the number
// of delay lines even for a continuously changing .delaytime() pattern.
export function effects(ctx, master) {
  const lines = new Map()
  let room
  function reverb() {
    if (!room) {
      room = filter(ctx, 'highpass', 150, -3)
      const convolver = ctx.createConvolver()
      convolver.buffer = impulse(ctx)
      room
        .connect(filter(ctx, 'lowpass', 6800, -3))
        .connect(convolver)
        .connect(gain(ctx, 2.8))
        .connect(master)
    }
    return room
  }
  function delay(e, cps) {
    const seconds =
      e.delaysync != null
        ? number(e.delaysync, 0.125, 0.001, 4) / cps
        : number(e.delaytime, 0.1875 / cps, 0.001, 4) / (e.lock ? cps : 1)
    const time = Math.round(clamp(seconds, 0.006, 4) * 1000) / 1000
    const feedback = number(e.delayfeedback, 0.37, 0, 0.91)
    const key = time + ':' + feedback
    if (lines.has(key)) return lines.get(key)
    if (lines.size >= 12) {
      return [...lines.values()].sort(
        (a, b) => Math.abs(a.delayTime.value - time) - Math.abs(b.delayTime.value - time),
      )[0]
    }
    const line = ctx.createDelay(Math.max(0.05, time + 0.01))
    line.delayTime.value = time
    const damp = filter(ctx, 'lowpass', 4400, -3)
    line.connect(damp).connect(master)
    damp.connect(gain(ctx, feedback)).connect(line)
    lines.set(key, line)
    return line
  }
  function close() {
    for (const line of lines.values()) line.disconnect()
    lines.clear()
    room?.disconnect()
  }
  return { reverb, delay, close }
}

const curves = new Map()
function saturate(amount) {
  const index = Math.round(amount * 100)
  if (!curves.has(index)) {
    const k = 0.45 + index * 0.073
    curves.set(
      index,
      Float32Array.from(
        { length: 1025 },
        (_, i) => Math.tanh(k * (i / 512 - 1)) / Math.tanh(k) / (1 + index * 0.008),
      ),
    )
  }
  return curves.get(index)
}

function strudelFilters(ctx, input, e, start, length, adsr) {
  let output = input
  for (const [type, cutoff, q, prefix] of [
    ['lowpass', e.cutoff ?? e.lpf, e.resonance, 'lp'],
    ['highpass', e.hcutoff ?? e.hpf, e.hresonance, 'hp'],
    ['bandpass', e.bandf ?? e.bpf, e.bandq, 'bp'],
  ]) {
    if (cutoff == null) continue
    output = output.connect(
      filter(ctx, type, number(cutoff, 1000, 16, 22000), number(q, type === 'bandpass' ? 1 : -2, -6, 22)),
    )
    if (e[prefix + 'env']) {
      envelope(
        output.detune,
        start,
        length,
        number(e[prefix + 'attack'], adsr.attack, 0, 8),
        number(e[prefix + 'decay'], adsr.decay, 0, 8),
        number(e[prefix + 'sustain'], adsr.sustain),
        number(e[prefix + 'release'], adsr.release, 0.006, 8),
        number(e[prefix + 'env'], 0, -10, 10) * 1200,
      )
    }
  }
  return output
}

export function createSynth(ctx, destination, patches = [], media) {
  const bySlug = new Map(patches.map(validatePatch).map((p) => [p.slug, p]))
  const master = gain(ctx, 1)
  master.connect(destination)
  const sends = effects(ctx, master)
  const voices = new Set()
  const previous = new Map()
  const groups = media?.groups ?? new Map()
  let stopped = false

  function trigger(event, time, duration, cps = 1, preview, gateLimit = Infinity, elapsed = 0, hit, plan) {
    if (stopped) return
    const e = event && typeof event === 'object' ? event : { s: event }
    const start = Math.max(0, time)
    const name = String(e.s ?? e.sound ?? '')
    const key = soundKey(name)
    const sample = hit ?? preview?.sample ?? mappedVoice(media?.instruments.get(key), e)
    const held = !!preview && !sample
    const custom = held ? preview : bySlug.get(key)
    const voice = resolveVoice(e, key, sample ?? custom)
    if (!voice) return
    const { drum, noise, instrument } = voice
    let patch = sample ? triangle : custom || sounds[instrument] || triangle

    const [, variant] = name.split(':')
    const speed = eventSpeed(e)
    const frequency = hit ? hit.targetHz * speed : eventFrequency(e, sample?.rootHz)
    const velocity = eventGain(e, hit ? .8 : 1)
    if (!velocity && !held) return
    const defaults = sample?.adsr ?? patch
    const adsr = {
      attack: number(e.attack, drum ? 0.001 : defaults.attack, 0, 16),
      decay: number(e.decay, defaults.decay, 0, 16),
      sustain: number(e.sustain, defaults.sustain),
      release: Math.max(0.007, number(e.release, drum ? 0.012 : defaults.release, 0, 16)),
    }
    const sources = []
    const createSource = (source) => {
      sources.push(source)
      return source
    }
    const rate = number(cps, 1, 0.01, 100)
    const pitchParams = []
    const updates = []
    let length = held ? Infinity : number(duration, 0.25, 0.001, 600)
    const design = custom?.design
    let signal, sampled, bank, motion, route, routing
    if (sample) {
      const buffers = hit ? media?.packBuffers ?? media?.buffers : media?.buffers
      const buffer = preview?.buffer ?? buffers?.get(sample.assetId)
      if (!buffer) return
      const options = { value:e, plan, start, cps:rate, gateLimit, elapsed, groups, buffers:preview?.buffers ?? buffers,
        duration: preview ? preview.seconds ?? Infinity : duration }
      sampled = sample.wavetable && sample.cycles
        ? wavetableVoice(ctx, options.buffers, sample, options, rate)
        : sampleVoice(ctx, buffer, sample, options)
      if (!sampled) return
      signal = sampled.output
      length = sampled.length
      for (const source of sampled.sources) pitchParams.push(source.detune)
    } else if (drum) {
      const hit = createSource(ctx.createBufferSource())
      hit.buffer = drumBuffer(
        ctx,
        drum,
        number(e.n ?? variant, 0, -100000, 100000),
        String(e.bank).toLowerCase(),
      )
      hit.playbackRate.value = Math.max(0.05, speed)
      const naturalLength = hit.buffer.duration / hit.playbackRate.value
      length = e.clip != null || e.duration != null ? Math.min(length, naturalLength) : naturalLength
      length = Math.min(length, gateLimit)
      signal = hit
    } else if (noise) {
      const source = createSource(ctx.createBufferSource())
      source.buffer = noiseBuffer(ctx)
      source.loop = true
      signal = source
      if (key === 'pink' || key === 'brown') {
        const brown = key === 'brown'
        signal = signal
          .connect(filter(ctx, 'lowpass', brown ? 370 : 2300, -2))
          .connect(gain(ctx, brown ? 4 : 1.65))
      }
    } else {
      signal = gain(ctx, 1)
      const carriers = []
      if (held || design || e.wtenv || oscillatorFields.some(field => patch[field]?.enabled && patch[field]?.env)) {
        motion = createSource(ctx.createConstantSource())
        envelope(motion.offset, start, length, adsr.attack, adsr.decay, adsr.sustain, adsr.release)
      }
      if (design) route = routes(ctx,design,{event:e,start,cps:rate,source:createSource,contour:motion,adsr,duration:length})
      const build = design?.layers.length || design?.engine ? layeredBank : oscillatorBank
      if (build === oscillatorBank) routing = filterRouting(ctx, signal, patch, held, gain)
      bank = build(ctx, signal, patch, e, {
        start, held, frequency, gain, routing, cps:rate, envelope:motion, createSource, pitchParams, carriers,
      },route)
      if (held) updates.push(bank.update)
      if (!sources.length) return
      if (e.fmi) {
        const mod = createSource(ctx.createOscillator())
        if (['sine', 'triangle', 'square', 'sawtooth'].includes(e.fmwave)) mod.type = e.fmwave
        const hz = clamp(frequency * number(e.fmh, 1, 0.01, 32), 1, ctx.sampleRate * 0.48)
        mod.frequency.value = hz
        const depth = gain(ctx, 0)
        envelope(
          depth.gain,
          start,
          length,
          number(e.fmattack, 0.001, 0, 8),
          number(e.fmdecay, adsr.decay, 0, 8),
          number(e.fmsustain, 1),
          number(e.fmrelease, adsr.release, 0.006, 8),
          hz * number(e.fmi, 0, 0, 64),
        )
        mod.connect(depth)
        for (const param of carriers) depth.connect(param)
      }
      if (e.penv) {
        const cents = number(e.penv, 0, -72, 72) * 100
        const sustain = number(e.psustain, e.pdecay == null ? 1 : 0)
        const anchor = number(e.panchor, sustain)
        const bend = createSource(ctx.createConstantSource())
        envelope(
          bend.offset,
          start,
          length,
          number(e.pattack, e.pdecay == null ? 0.2 : 0.001, 0, 8),
          number(e.pdecay, 0.1, 0, 8),
          sustain,
          number(e.prelease, adsr.release, 0.006, 8),
          cents,
        )
        for (const param of pitchParams) {
          param.value -= cents * anchor
          bend.connect(param)
        }
      }
    }
    const toneFilters = [], controls = []
    function channel(signal, direct) {
      if (custom || patch.cutoff < 20000 || patch.envAmount || patch.filter !== 'lowpass') {
        const tone = filter(ctx, patch.filter, patch.cutoff, filterQ(patch))
        signal = signal.connect(tone)
        toneFilters.push(tone)
        envelope(
          tone.detune,
          start,
          length,
          adsr.attack,
          adsr.decay,
          adsr.sustain,
          adsr.release,
          patch.envAmount * 4800,
        )
        if (held)
          updates.push((p) => {
            tone.type = p.filter
            tone.frequency.setTargetAtTime(p.cutoff, ctx.currentTime, 0.01)
            tone.Q.setTargetAtTime(filterQ(p), ctx.currentTime, 0.01)
            if (p.envAmount !== patch.envAmount || p.sustain !== patch.sustain) {
              tone.detune.cancelScheduledValues(ctx.currentTime)
              tone.detune.setTargetAtTime(p.envAmount * 4800 * p.sustain, ctx.currentTime, 0.012)
            }
          })
      }
      if (direct) {
        const sum = gain(ctx,1)
        signal.connect(sum)
        direct.connect(sum)
        signal = sum
      }
      const drive = e.distort != null ? number(e.distort, 0, 0, 10) / 10 : number(e.drive, patch.drive)
      if (drive > 0 || held) {
        const shaper = ctx.createWaveShaper()
        shaper.curve = drive > 0 ? saturate(drive) : null
        signal = signal.connect(shaper)
        if (held)
          updates.push((p) => {
            if (p.drive !== patch.drive) shaper.curve = p.drive > 0 ? saturate(p.drive) : null
          })
      }
      signal = strudelFilters(ctx, signal, e, start, length, adsr)
      const amplitude = gain(ctx, sampled ? 1 : 0)
      if (!sampled) envelope(amplitude.gain, start, length, adsr.attack, adsr.decay, adsr.sustain, adsr.release)
      const level = gain(ctx, 0.41 * velocity * (drum || hit ? 1 : patch.volume))
      const panner = ctx.createStereoPanner()
      panner.pan.value = number(e.pan, 0.5) * 2 - 1
      const modLevel = gain(ctx, 1)
      signal.connect(amplitude).connect(modLevel).connect(level).connect(panner)
      controls.push({ amplitude, level, modLevel, panner })
      let output=panner
      if (design) {
        route('pan',panner.pan,1,panner.pan.value,-1,1)
        const controlled=gain(ctx,1)
        route('level',controlled.gain,1,1,0,2)
        output=panner.connect(controlled)
      }
      return output
    }
    let output = channel(signal,routing?.filter2)
    const other = routing?.split && channel(routing.filter1,routing.bypass)
    if (design) {
      for (const tone of toneFilters) route('cutoff',tone.detune,3600)
      for (const detune of pitchParams) route('tune',detune,1200)
    }
    if (other) output = routing.finish(output,other,createSource,route,updates)
    else if (design) output = rack(ctx,output,design.rack,createSource,route)
    let glide
    if (held || design || e.labGlide != null) {
      const seconds=number(e.labGlide,design?.play.glide??0,0,2)
      const last=previous.get(key)
      if (!held && last && seconds && start>last.start && start-last.start<3) {
        glide=createSource(ctx.createConstantSource())
        glide.offset.setValueAtTime(1200*Math.log2(last.frequency/frequency),start)
        glide.offset.linearRampToValueAtTime(0,start+seconds)
      } else if (held) {
        glide=createSource(ctx.createConstantSource())
        glide.offset.value=0
      }
      if(glide)for(const param of pitchParams)glide.connect(param)
      if(!held)previous.set(key,{start,frequency})
    }
    if (e.dry == null) output.connect(master)
    else output.connect(gain(ctx, number(e.dry, 1))).connect(master)

    function modulation(shape, hertz, target, depth) {
      const mod = createSource(ctx.createOscillator())
      const amount = gain(ctx, 0)
      mod.connect(amount)
      let previous
      function setMod(waveform, hz, route, value) {
        mod.type = waveform
        mod.frequency.value = hz
        if (route !== previous) {
          amount.disconnect()
          if (route === 'cutoff') for (const tone of toneFilters) amount.connect(tone.detune)
          if (route === 'pitch') for (const detune of pitchParams) amount.connect(detune)
          for (const {panner, modLevel} of controls) {
            if (route === 'pan') amount.connect(panner.pan)
            if (route === 'level') amount.connect(modLevel.gain)
            if (previous === 'level') modLevel.gain.value = 1
          }
          previous = route
        }
        if (route === 'level') for (const {modLevel} of controls) modLevel.gain.value = 1 - 0.5 * value
        amount.gain.value = value * { cutoff: 2600, pitch: 120, level: 0.5, pan: 1 }[route]
      }
      setMod(shape, hertz, target, depth)
      if (held) updates.push((p) => setMod(p.lfoShape, p.lfoRate, p.lfoTarget, p.lfoAmount))
    }
    if (held || patch.lfoAmount) modulation(patch.lfoShape, patch.lfoRate, patch.lfoTarget, patch.lfoAmount)
    if (e.vib) modulation('sine', number(e.vib, 5, 0.01, 100), 'pitch', number(e.vibmod, 0.12, 0, 12) / 1.2)
    if (e.tremolo) modulation('sine', number(e.tremolo, 4, 0.01, 100), 'level', number(e.tremolodepth, 1))

    const room = number(e.room, patch.reverb)
    const delay = number(e.delay, patch.delay)
    if (held || room) {
      const send = gain(ctx, room)
      output.connect(send).connect(sends.reverb())
      if (held) updates.push((p) => send.gain.setTargetAtTime(p.reverb, ctx.currentTime, 0.01))
    }
    if (held || delay) {
      const send = gain(ctx, delay)
      output.connect(send).connect(sends.delay(e, rate))
      if (held) updates.push((p) => send.gain.setTargetAtTime(p.delay, ctx.currentTime, 0.01))
    }

    const stopSources = (at) => {
      sampled?.stop(at)
      if (held) bank?.stop(at)
      for (const source of sources) source.stop(at)
    }
    const ended = () => {
      if (sampled) for (const source of sources) source.stop()
      voices.delete(stopSources)
      for (const {panner} of controls) panner.disconnect()
    }
    if (sampled) onSampleEnded(sampled, ended)
    else sources[0].onended = ended
    voices.add(stopSources)
    for (const source of sources) source.start(start)
    if (sampled) return preview ? sampled : true
    if (!held) {
      stopSources(start + length + adsr.release + 0.004)
      return true
    }
    const contours = controls.map(({amplitude}) => amplitude.gain)
    if (motion) contours.push(motion.offset)
    updates.push((p) => {
      for (const {level} of controls) level.gain.setTargetAtTime(0.41 * velocity * p.volume, ctx.currentTime, 0.01)
      if (patch.sustain !== p.sustain) {
        for (const param of contours) {
          param.cancelScheduledValues(ctx.currentTime)
          param.setTargetAtTime(p.sustain, ctx.currentTime, 0.014)
        }
      }
    })
    return {
      retune(note,seconds,from) {
        const now=ctx.currentTime
        glide.offset.cancelScheduledValues(now)
        glide.offset.setValueAtTime(from==null ? glide.offset.value : (from-note)*100,now)
        glide.offset.linearRampToValueAtTime(1200*Math.log2(eventFrequency({note})/frequency),now+Math.max(.002,seconds))
      },
      update(next) {
        route?.update(next.design)
        for (const apply of updates) apply(next)
        patch = next
      },
      release() {
        const now = ctx.currentTime
        const r = Math.max(0.015, patch.release)
        route?.release(now, now - start < .04 ? .06 : 0)
        // A tap can end before the initial AudioContext.resume() has resolved.
        // Schedule a short key press in audio time so it still produces a note.
        if (now - start < 0.04) {
          for (const param of contours) {
            param.cancelScheduledValues(start)
            envelope(param, start, 0.06, adsr.attack, adsr.decay, adsr.sustain, r)
          }
          for (const toneFilter of toneFilters) {
            toneFilter.detune.cancelScheduledValues(start)
            envelope(
              toneFilter.detune,
              start,
              0.06,
              adsr.attack,
              adsr.decay,
              adsr.sustain,
              r,
              patch.envAmount * 4800,
            )
          }
          stopSources(start + 0.06 + r + 0.004)
        } else {
          for (const param of contours) releaseHeld(param, now, r)
          for (const toneFilter of toneFilters) releaseHeld(toneFilter.detune, now, r)
          stopSources(now + r + 0.004)
        }
      },
    }
  }

  function stop(time = ctx.currentTime) {
    if (stopped) return
    stopped = true
    const now = Math.max(ctx.currentTime, time)
    master.gain.setValueAtTime(1, now)
    master.gain.linearRampToValueAtTime(0, now + 0.01)
    for (const stopVoice of voices) stopVoice(now + 0.012)
    voices.clear()
    if (!ctx.startRendering)
      setTimeout(
        () => {
          sends.close()
          master.disconnect()
        },
        Math.ceil((now - ctx.currentTime) * 1000) + 80,
      )
  }
  return { trigger, stop }
}

// Lab preview stays independent from transport. Held keys keep their phase as
// the patch changes. A release closure owns exactly one voice (even for unisons).
let previewContext, previewSynth, previewOutput, previewCompressor
let previewVolume = 0.8
const heldKeys = new Set()
export function setPreviewVolume(volume) {
  previewVolume = number(volume, 0.8)
  if (previewOutput) previewOutput.gain.setTargetAtTime(previewVolume, previewContext.currentTime, 0.012)
}

export function previewNote(rawPatch, note, velocity = 0.8) {
  if (rawPatch.assetId) return previewSample(rawPatch, note, velocity)
  return audition({ note, velocity }, validatePatch(rawPatch))
}

export function previewEvent({ midi: note, velocity = 0.8, sound, sample:controls, duration }, audio) {
  const {patches,project,sampleHost,readAsset,notify} = audio
  const value = {...controls,note,s:sound,gain:velocity}
  if (audio.local?.get(sound)?.keymap?.length && !controls?.bank) {
    value.gain = controls?.gain ?? 1
    value.velocity = velocity
  }
  const choice = audio.selected(value)
  const seconds = duration ? secondsAt(duration, project.bpm) * (value.clip ?? 1) : .25
  if (choice?.entry) {
    preparePreview()
    const control = new AbortController()
    const {signal} = control
    let release, released = false
    pendingSamples.set(control,{control})
    async function preview() {
      const stage = sampleHost.begin(project,{readAsset,signal})
      stage.registry.set(choice.entry.name,choice.entry)
      stage.attach(previewContext)
      const hit = await stage.resolveSample(sound,value.bank,value.n,value)
      signal.throwIfAborted()
      const buffer = stage.buffers.get(hit.digest)
      release = audition(value, {sample:hit,buffer,seconds,buffers:stage.buffers})
      if (released) release()
    }
    preview().catch(error=>{
      if (!signal.aborted) {
        notify(error.message)
        if (!heldKeys.size) releaseAudio('preview')
      }
    }).finally(()=>pendingSamples.delete(control))
    return ()=>{
      released = true
      release?.()
    }
  }
  const custom = patches.find(p => p.slug === sound)
  if (custom?.assetId) return previewSample(custom, note, velocity, controls, seconds)
  const voice = resolveVoice({ note }, sound, custom)
  if (!voice) return () => {}
  return audition({ note, velocity, s: sound }, custom ?? sounds[voice.instrument])
}

function preparePreview() {
  const live = liveContext('preview')
  if (previewContext !== live) {
    previewContext = live
    previewOutput = gain(previewContext, previewVolume)
    previewCompressor = previewContext.createDynamicsCompressor()
    previewCompressor.threshold.value = -9
    previewCompressor.ratio.value = 7
    previewCompressor.knee.value = 8
    previewCompressor.attack.value = 0.003
    previewCompressor.release.value = 0.18
    previewCompressor.connect(previewOutput).connect(previewContext.destination)
    previewSynth = null
    window.addEventListener('blur', stopPreview)
  }
  recoverAudio()
  previewSynth ??= createSynth(previewContext, previewCompressor)
}

let lastSample
const pendingSamples = new Map()
function previewSample(sample, note, velocity, controls, seconds) {
  const event = { ...controls, note, velocity, s: sample.slug }
  try { sample = mappedVoice(sample, event) }
  catch (error) {
    sample.notify(error.message)
    return () => {}
  }
  preparePreview()
  const cached = sample.buffer ?? (lastSample?.asset === sample.asset && lastSample?.buffer)
  if (cached) return audition(event, { sample, buffer: cached, seconds })
  if (!pendingSamples.has(sample.asset)) {
    const control = new AbortController()
    const ready = loadBuffer(previewContext, sample.asset, sample.readAsset, control.signal)
      .then(buffer => {
        if (control.signal.aborted) return
        lastSample = { asset: sample.asset, buffer }
        return buffer
      }).catch(error => {
        if (!control.signal.aborted) {
          sample.notify(error.message)
          if (!heldKeys.size) releaseAudio('preview')
        }
      }).finally(() => {
        if (!control.signal.aborted) pendingSamples.delete(sample.asset)
      })
    pendingSamples.set(sample.asset, { control, ready })
  }
  const { control, ready } = pendingSamples.get(sample.asset)
  let release, released = false
  ready.then(buffer => {
    if (!buffer || control.signal.aborted) return
    release = audition(event, { sample, buffer, seconds })
    if (released) release()
  })
  return () => {
    released = true
    release?.()
  }
}

function audition(event, patch) {
  preparePreview()
  const voice = previewSynth.trigger(event, previewContext.currentTime, 0.25, 0.5, patch)
  if (!patch || !voice) {
    // Percussion and noise use the same one-shot path as the transport.
    if (!heldKeys.size) releaseAudio('preview', 2000)
    return () => {}
  }
  heldKeys.add(voice)
  const release = () => {
    if (heldKeys.delete(voice)) voice.release()
    const tail = patch.sample?.mode === 'one-shot' ? voice.length : patch.sample?.adsr?.release ?? patch.release ?? voice.length ?? 0
    if (!heldKeys.size) releaseAudio('preview', 1500 + tail * 1000)
  }
  release.retune = voice.retune
  return release
}

export function updatePreview(rawPatch) {
  if (!heldKeys.size) return
  const patch = validatePatch(rawPatch)
  for (const voice of heldKeys) voice.update?.(patch)
}

// Stopping the graph alone leaves the next arpeggiator tick free to start
// a fresh voice. Cancel keyboard schedules and held indicators with it.
const previewStops = new Set()
export function onPreviewStop(stop) {
  previewStops.add(stop)
  return () => previewStops.delete(stop)
}

export function stopPreview() {
  for (const stop of previewStops) stop()
  lastSample = undefined
  for (const { control } of pendingSamples.values()) control.abort()
  pendingSamples.clear()
  previewSynth?.stop()
  previewSynth = null
  heldKeys.clear()
  releaseAudio('preview')
}
