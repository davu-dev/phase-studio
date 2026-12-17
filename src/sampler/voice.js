export const sampleRateRatio = (targetHz, rootHz, fineCents = 0) =>
  targetHz / rootHz * 2 ** (fineCents / 1200)

// One edited buffer per immutable descriptor and original AudioBuffer. Every
// note has its own source and envelope. Never rewrite shared recording bytes.
const prepared = new WeakMap()
export function prepareSample(ctx, buffer, p) {
  if (!prepared.has(buffer)) prepared.set(buffer, new WeakMap())
  const cache = prepared.get(buffer)
  if (cache.has(p)) return cache.get(p)
  const { start, end } = p.trimFrames
  const size = end - start, rate = buffer.sampleRate
  const sustain = p.mode === 'sustain'
  const fade = sustain ? p.crossfadeFrames : 0
  const from = p.reverse ? end - p.loopFrames.end : p.loopFrames.start - start
  const to = p.reverse ? end - p.loopFrames.start : p.loopFrames.end - start
  const direct = !p.reverse && !start && size === buffer.length && !p.fadeInFrames &&
    !p.fadeOutFrames && !fade && !p.normalize
  const audio = direct ? buffer : ctx.createBuffer(buffer.numberOfChannels, size, rate)
  let peak = 0
  for (let channel = 0; !direct && channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel), out = audio.getChannelData(channel)
    for (let i = 0; i < size; i++) {
      let value = input[p.reverse ? end - i - 1 : start + i]
      if (i < p.fadeInFrames) value *= i / p.fadeInFrames
      if (i >= size - p.fadeOutFrames) value *= (size - 1 - i) / p.fadeOutFrames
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

export function sampleVoice(ctx, buffer, settings, event) {
  const { rootHz, fineCents, mode, adsr } = settings
  const { start = ctx.currentTime, targetHz = rootHz, elapsed = 0, duration = Infinity,
    gateLimit = Infinity, gated = false } = event
  const speed = sampleRateRatio(targetHz, rootHz, fineCents)
  const loop = mode === 'sustain'
  const { audio, from, to, gain } = prepareSample(ctx, buffer, settings)
  let offset = elapsed * audio.sampleRate * speed
  if (loop && offset >= to) offset = from + (offset - to) % (to - from)
  if (offset >= audio.length) return
  const natural = loop ? Infinity : (audio.length - offset) / audio.sampleRate / speed
  const end = Math.min(natural, gateLimit)
  const length = Math.min(loop || gated ? duration : Infinity, end)
  const source = ctx.createBufferSource()
  source.buffer = audio
  source.playbackRate.value = speed
  source.loop = loop
  if (loop) {
    source.loopStart = from / audio.sampleRate
    source.loopEnd = to / audio.sampleRate
  }

  const output = ctx.createGain()
  source.connect(output)
  const amplitude = output.gain
  const { attack, decay, sustain, release } = event.adsr ?? adsr
  const a = Math.max(.001, attack), d = Math.max(.001, decay)
  const levelAt = t => gain * (t < a ? t / a : 1 + (sustain - 1) * Math.min(1, (t - a) / d))
  // A held key may be released during any stage. Rebuild that short
  // envelope up to note-off, including in browsers without cancelAndHold.
  function schedule(gate) {
    const off = Math.min(gate, Math.max(0, end - .002))
    const point = time => amplitude.linearRampToValueAtTime(levelAt(elapsed + time), start + time)
    amplitude.setValueAtTime(0, start)
    if (elapsed) point(Math.min(.002, off))
    for (const t of [a, a + d]) if (t > elapsed + (elapsed ? .002 : 0) && t < elapsed + off) point(t - elapsed)
    if (Number.isFinite(off)) {
      point(off)
      const tail = Math.min(end, off + Math.max(.007, release))
      amplitude.linearRampToValueAtTime(0, start + tail)
      source.stop(start + tail)
    }
  }
  source.start(start, offset / audio.sampleRate)
  schedule(length)
  let finished = Number.isFinite(length)
  return {
    source, output, length, speed,
    release() {
      if (finished || !loop) return
      finished = true
      amplitude.cancelScheduledValues(start)
      schedule(Math.max(.06, ctx.currentTime - start))
    },
    stop(at = ctx.currentTime) {
      finished = true
      source.stop(at)
    },
  }
}
