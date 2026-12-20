import { sampleKey } from './sampleRegistry.js'
import { eventFrequency, soundKey } from '../synthVoices.js'
import { mappedVoice } from '../sampler/mapping.js'

export const sampleRateRatio = (targetHz, rootHz, fineCents = 0) =>
  targetHz / rootHz * 2 ** (fineCents / 1200)

export const minimumSampleRelease = .01
export const maxKeepDurationSeconds = 2
export const canKeepDuration = (mode, seconds) => mode === 'one-shot' &&
  seconds > 0 && seconds <= maxKeepDurationSeconds

function control(value, fallback) {
  const n = Number(value ?? fallback)
  if (!Number.isFinite(n)) throw Error('Invalid sample control. Check slice bounds, speed and envelope.')
  return n
}

function sampleEnvelope(value, defaults) {
  return {
    attack: Math.max(.001, control(value.attack, defaults?.attack ?? 0)),
    decay: Math.max(.001, control(value.decay, defaults?.decay ?? 0)),
    sustain: Math.min(1, control(value.sustain, defaults?.sustain ?? (value.decay ? .001 : 1))),
    release: Math.max(minimumSampleRelease, control(value.release, defaults?.release ?? 0)),
  }
}

// Convert instrument loop points from original source frames to the
// prepared audio. Crossfade consumes the head on successive passes.
export function editedLoop(p, frames, reverse) {
  if (p.mode !== 'sustain' || !p.loopFrames) return { from:0, to:frames, fade:0 }
  const { start, end } = p.trimFrames
  const backwards = Boolean(p.reverse) !== reverse
  const from = backwards ? end - p.loopFrames.end : p.loopFrames.start - start
  const to = backwards ? end - p.loopFrames.start : p.loopFrames.end - start
  return { from, to, fade:p.crossfadeFrames ?? 0 }
}

// Registry entries here are resolved hits or local instruments, never URLs
// needing a fetch. Strudel already lowered chop, fit, splice etc. to these
// controls and calculated the event duration (including clip) in the score.
export function planSample(event, registry, clock = {}) {
  const e = event.value
  const base = event.sample ?? registry?.get(sampleKey(soundKey(e.s ?? e.sound), e.bank))
  const p = mappedVoice(base, e, clock.targetHz)
  if (!p) return
  if (p.layers) {
    // Each region can reach EOF independently. Keep a single event in the
    // scheduler and history, live while any constituent source is audible.
    const layers = []
    for (const [index, sample] of p.layers.entries()) {
      const part = planSample({ ...event, sample }, registry, { ...clock, sampleRate:sample.sampleRate })
      if (part) layers.push({ ...part, index })
    }
    if (!layers.length) return
    return {
      ...layers[0], assetId:p.assetId, rootHz:p.rootHz, layers,
      length:Math.max(...layers.map(l => l.length)),
      remaining:Math.max(...layers.map(l => l.remaining)),
    }
  }
  const speed = control(e.speed, 1)
  if (!speed) return
  const frames = p.trimFrames ? p.trimFrames.end - p.trimFrames.start : p.frames
  const sampleRate = p === base ? clock.sampleRate ?? p.sampleRate : p.sampleRate
  const seconds = frames / sampleRate
  const targetHz = clock.targetHz ?? p.targetHz ?? eventFrequency({ ...e, speed:1, n:undefined }, p.rootHz)
  const ratio = p.wavetable ? targetHz * seconds : sampleRateRatio(targetHz, p.rootHz, p.fineCents)
  // Only pitch moves into the rendered buffer. Explicit Strudel speed and
  // reverse remain playback controls, along with the usual slice and gate.
  const keepDuration = p.keepDuration && !p.wavetable && canKeepDuration(p.mode, seconds)
  const rate = Math.abs(speed) * (keepDuration ? 1 : ratio) * (e.unit === 'c' ? seconds : 1)
  if (!(seconds > 0 && Number.isFinite(seconds) && rate > 0 && Number.isFinite(rate) && ratio > 0 && Number.isFinite(ratio))) throw Error('Invalid sample playback rate.')
  const begin = control(e.begin, 0), end = control(e.end, 1)
  if (begin < 0) throw Error('Invalid sample start. Use a non-negative position.')
  const font = p.soundfont
  const loop = e.loop == null ? p.wavetable || p.mode === 'sustain' || !!font?.end : !!e.loop
  let loopStart = 0, loopEnd = 0
  if (loop) {
    const { from, to, fade } = editedLoop(p, frames, speed < 0)
    loopStart = control(e.loopBegin, font?.end ? font.start / seconds : (from + fade) / frames) * seconds
    loopEnd = control(e.loopEnd, font?.end ? font.end / seconds : to / frames) * seconds
    // Native Web Audio falls back to the whole buffer for invalid loop points.
    if (!(loopStart >= 0 && loopStart < seconds && loopEnd > loopStart)) {
      loopStart = 0
      loopEnd = seconds
    }
    loopEnd = Math.min(seconds, loopEnd)
  }
  const elapsed = clock.elapsed ?? event.elapsed ?? 0
  const limit = clock.gateLimit ?? event.gateLimit ?? Infinity
  let offset = begin * seconds + elapsed * rate
  if (loop && offset >= loopEnd) offset = loopStart + (offset - loopEnd) % (loopEnd - loopStart)
  if (offset >= seconds) return
  const duration = clock.duration ?? event.duration ?? Infinity
  const natural = !font && !clock.gated && !loop && e.clip == null && e.loop == null && e.release == null
  const gate = natural ? (end - begin) * seconds / rate : (event.sampleGate ?? duration + elapsed)
  if (!(gate > 0)) return
  const adsr = sampleEnvelope(e, clock.adsr ?? p.adsr)
  const eof = loop ? Infinity : (seconds - offset) / rate
  const length = Math.min(Math.max(0, gate - elapsed), eof, limit)
  const remaining = Math.min(gate + adsr.release - elapsed, eof, limit)
  if (!(remaining > 0)) return
  return {
    assetId:p.assetId, rootHz:p.rootHz, targetHz, windows:[{start:begin * frames, end:end * frames}],
    rate, ...(keepDuration && ratio !== 1 && { pitchRatio:ratio }), reverse:speed < 0, offset, loop, loopStart, loopEnd,
    cutGroup:e.cut ?? e.scut, stack:e.cut == null && e.scut != null,
    elapsed, gate, length, remaining, adsr,
  }
}
