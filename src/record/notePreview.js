import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { loadBuffer } from '../sampler/buffers.js'
import { reviewClock } from './transcribe.js'
import { cpsAt } from '../strudel/clock.js'
import { createSynth } from '../synth.js'

// A review lives outside the transport. Cancel also owns pending device
// startup and sample reads, so changing voices cannot leave a late preview.
export async function notePreview({ buffer, start, end, bpm, tempoMap, volume, phrase, voice, assetId }, signal, done) {
  const ctx = liveContext('notes')
  let source, synth, timer
  const output = ctx.createGain()
  output.gain.value = volume
  output.connect(ctx.destination)
  signal.addEventListener('abort', () => {
    clearInterval(timer)
    source?.stop()
    synth?.stop()
    output.disconnect()
    releaseAudio('notes')
  }, { once: true })
  await startTransport(ctx, signal)
  signal.throwIfAborted()
  const offset = start / buffer.sampleRate
  if (!phrase) {
    source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(output)
    source.onended = () => done()
    source.start(0, offset, (end - start) / buffer.sampleRate)
    return
  }
  const buffers = new Map(), instruments = new Map()
  if (voice?.assetId) {
    const wav = voice.assetId === assetId ? buffer
      : await loadBuffer(ctx, voice.asset, voice.readAsset, signal)
    signal.throwIfAborted()
    buffers.set(voice.assetId, wav)
    instruments.set(voice.slug, voice)
  }
  synth = createSynth(ctx, output, voice && !voice.assetId ? [voice] : [], { buffers, instruments })
  const seconds = reviewClock(bpm, tempoMap, offset)
  const origin = ctx.currentTime + .03
  const events = phrase.events.slice().sort((a, b) => a.tick - b.tick)
  let next = 0
  function schedule() {
    const elapsed = ctx.currentTime - origin
    while (next < events.length && seconds(events[next].tick) <= elapsed + .15) {
      const { sound, midi, tick, duration, velocity } = events[next++]
      const at = seconds(tick)
      const cps = tempoMap?.length ? cpsAt(at + offset, tempoMap) : bpm / 240
      synth.trigger({ s: sound, note: midi, gain: velocity }, origin + at, seconds(tick + duration) - at, cps)
    }
    if (elapsed >= seconds(phrase.length) + .25) done()
  }
  schedule()
  timer = setInterval(() => {
    try { schedule() } catch (error) { done(error) }
  }, 50)
}
