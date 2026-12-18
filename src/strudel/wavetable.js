import { sampleVoice } from '../sampler/voice.js'
import { getADSRValues } from './dsp/helpers.mjs'

const clamp = x => Math.max(0, Math.min(1, x))
const shapes = new Map([['tri', 0], ['triangle', 0], ['sine', 1], ['ramp', 2], ['saw', 3], ['square', 4]])

function controls(value) {
  function number(name, fallback) {
    if (value[name] == null) return fallback
    const n = Number(value[name])
    if (!Number.isFinite(Math.fround(n))) throw Error('Invalid wavetable control ' + name + '.')
    return n
  }
  const adsr = ['wtattack', 'wtdecay', 'wtsustain', 'wtrelease'].map(name => number(name))
  const amount = number('wtenv', adsr.some(v => v != null) ? .5 : 0)
  const [attack, decay, sustain, release] = getADSRValues(adsr, 'linear', [0, .5, 0, .1])
  const modulated = ['wtrate', 'wtsync', 'wtshape', 'wtskew'].some(k => value[k] != null)
  const depth = number('wtdepth', modulated ? .5 : 0)
  const id = value.wtshape ?? 0
  const shape = shapes.get(id) ?? (Number.isSafeInteger(+id) && +id >= 0 ? +id % 5 : null)
  if (shape == null) throw Error('Use a wavetable wtshape of tri, sine, ramp, saw or square.')
  const rate = number('wtrate', 1), sync = number('wtsync')
  return {
    amount, attack, decay, sustain, release,
    depth, shape, rate, sync, dc: number('wtdc', 0), skew: clamp(number('wtskew', .5)),
  }
}

// Keep ordinary cycle hits in the lock file. Only the playback descriptor
// refers to multiple assets, so old pins can still be checked and restored.
export async function resolveWavetable(count, index, pitch = {}, loadIndex) {
  if (!Number.isInteger(count) || count < 1 || count > 256) throw Error('Use 1 to 256 wavetable cycles.')
  const scan = controls(pitch)
  const selected = Number.isFinite(+index) ? ((Math.round(+index) % count) + count) % count : 0
  if (pitch.wt != null && !Number.isFinite(+pitch.wt)) throw Error('Invalid wavetable position.')
  const position = pitch.wt == null ? selected / Math.max(1, count - 1) : clamp(+pitch.wt)
  // Generic SuperDough modulators target the source's position AudioParam.
  const modulated = [pitch.lfo, pitch.env, pitch.bmod].some(mod =>
    Array.isArray(mod?.__ids) && mod.__ids.some(id => mod[id]?.control === 'wt'))
  const moving = count > 1 && !!(scan.amount || scan.depth || modulated)
  const point = pitch.wt == null ? selected : position * (count - 1)
  const from = moving ? 0 : Math.floor(point)
  const to = moving ? count - 1 : Math.ceil(point)
  const first = await loadIndex(from)
  // Import splits mono cycles of at most 16,384 samples at >= 8 kHz.
  // Hosts can resample during decode, so bound the decoded duration.
  if (first.channels !== 1 || first.frames > Math.ceil(16384 * first.sampleRate / 8000))
    throw Error('Invalid wavetable cycle. Reimport the original WAV.')
  // Old captures identify the nearest cycle. Keep that identity while
  // rendering a fractional position from its actual neighbours.
  let primary = first
  const cycles = [first.assetId]
  for (let i = from + 1; i <= to; i++) {
    const next = await loadIndex(i)
    if (next.frames !== first.frames || next.sampleRate !== first.sampleRate || next.channels !== first.channels)
      throw Error('Use equal wavetable cycles.')
    if (i === Math.round(point)) primary = next
    cycles.push(next.assetId)
  }
  return { ...primary, wavetable: true, cycles, position: moving ? position : point - from, scan: moving && scan }
}

const worklets = new WeakMap()
export function prepareWavetable(ctx) {
  if (!ctx.audioWorklet) return
  if (!worklets.has(ctx)) {
    const url = new URL('./wavetable-worklet.js?no-inline', import.meta.url)
    worklets.set(ctx, ctx.audioWorklet.addModule(url.href).catch(error => {
      worklets.delete(ctx)
      throw error
    }))
  }
  return worklets.get(ctx)
}

// Bound both blended buffers and AudioWorkletNode's cloned processorOptions
// separately from decoded assets, including notes scheduled in advance.
const scheduled = new WeakMap()

function withAudioBudget(ctx, size, create) {
  const total = (scheduled.get(ctx) ?? 0) + size
  if (total > 256 * 1024 * 1024) throw Error('Scheduled wavetable voices exceed 256 MiB. Reduce polyphony or table size.')
  const voice = create()
  if (!voice) return
  scheduled.set(ctx, total)
  voice.source.addEventListener('ended', () => scheduled.set(ctx, scheduled.get(ctx) - size), { once: true })
  return voice
}

function scanner(ctx, frames, sample, plan, cps) {
  if (!ctx.audioWorklet) throw Error('Wavetable scanning needs AudioWorklet. Use a fixed .wt position here.')
  const { offset, rate, gate, elapsed, loopStart, loopEnd, loop, reverse } = plan
  const seconds = sample.frames / sample.sampleRate
  const { scan, position } = sample
  const source = new AudioWorkletNode(ctx, 'phase-wavetable', {
    numberOfInputs: 0, outputChannelCount: [1],
    parameterData: { frequency: rate / seconds, position },
    processorOptions: {
      frames, ...scan, rate: scan.sync == null ? scan.rate : scan.sync * cps,
      gate, elapsed, phase: offset / seconds, reverse, loop,
      from: loopStart / seconds, to: loop ? loopEnd / seconds : 1,
    },
  })
  // Use the existing sampler's exact scheduling, choke and vibrato hooks.
  const state = source.parameters.get('state')
  source.detune = source.parameters.get('detune')
  source.start = at => state.setValueAtTime(1, at)
  source.stop = at => state.setValueAtTime(-1, at)
  source.port.onmessage = source.onprocessorerror = () => {
    source.port.close()
    source.dispatchEvent(new Event('ended'))
  }
  return source
}

export function wavetableVoice(ctx, buffers, sample, event, cps = 0.5) {
  const cycles = sample.cycles.map(id => {
    const buffer = buffers.get(id)
    if (!buffer) throw Error('Relink the missing wavetable cycle before playing.')
    return buffer
  })
  const first = cycles[0]
  if (cycles.length === 1) return sampleVoice(ctx, first, sample, event)
  const frames = cycles.map(buffer => buffer.getChannelData(0))
  if (sample.scan) {
    const createSource = (context, audio, plan) => scanner(context, frames, sample, plan, cps)
    return withAudioBudget(ctx, frames.length * frames[0].byteLength,
      () => sampleVoice(ctx, first, sample, { ...event, createSource }))
  }
  // A fixed fractional position needs only one blended cycle. Native looping
  // then works on browsers without AudioWorklet as well.
  return withAudioBudget(ctx, frames[0].byteLength * (event.plan?.reverse ? 2 : 1), () => {
    const blended = ctx.createBuffer(1, first.length, first.sampleRate)
    const out = blended.getChannelData(0)
    const [a, b] = frames
    for (let i = 0; i < out.length; i++) out[i] = a[i] + sample.position * (b[i] - a[i])
    return sampleVoice(ctx, blended, sample, event)
  })
}
