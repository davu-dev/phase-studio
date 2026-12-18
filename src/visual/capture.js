import { hasExtension } from '../strudel/extensions/metadata.js'
import { localSettings, sampleContext, sampleControls } from './sample.js'
import { resolveVoice, soundKey, eventGain, eventSpeed } from '../synthVoices.js'
import { checkPhrase, phraseKind, pitch, sf2VelocityMessage, wavetableMessage } from './code.js'

const labControls = ['labParam','labAmount','labSeed','labMacro','labValue','labX','labY','labGlide','macro1','macro2','macro3','macro4']

// Project only the musical fields. Never retain the surrounding program,
// source spans, buffers or arbitrary effect values in the performance log.
function musicalValue(value, patches, sample) {
  const result = {}
  for (const key of ['note', 's', 'sound', 'gain', 'velocity', 'n', 'freq', 'clip', 'duration',
    'speed', 'amp', 'postgain', 'distortvol', 'penv', 'vib', 'tremolo', 'fmi', 'dry', 'bank',
    'wt', 'wtrate', 'wtdepth', 'wtsync', 'wtenv', 'detune', ...labControls]) {
    const v = value[key]
    if (v !== undefined) result[key] = typeof v === 'number' || (typeof v === 'string' && v.length <= 128) ? v : null
  }
  if (sample) {
    for (const key of ['begin','end','unit','cut','scut','loop','loopBegin','loopEnd','attack','decay','sustain','release']) {
      const v = value[key]
      if (typeof v === 'number' || typeof v === 'string' && v.length <= 128) result[key] = v
    }
  } else if (result.n != null) {
    const key = soundKey(result.s ?? result.sound)
    if (resolveVoice(result, key, patches.some(p => p.slug === key))?.instrument) {
      result.note ??= result.n
      delete result.n
    }
  }
  return result
}

// Both played-code export and Capture selection use this projection.
// Never redraw a pitched or modulated hit as an unrelated plain note.
export function playedValue(value, patches = [], identity, context) {
  if (value.phaseEngine === 'csound') throw Error('Csound notes need a captured phrase or audio export.')
  if (value.phaseEngine === 'extension' || hasExtension(value)) throw Error('Audio extensions need a project backup or audio export.')
  if (value.assetId) throw Error('Timeline audio needs the original project.')
  const v = musicalValue(value, patches, identity)
  if (labControls.some(k=>Object.hasOwn(v,k))) throw Error('Keep Sound Lab automation in the original pattern or render it to audio.')
  const sound = v.s ?? v.sound ?? 'triangle'
  if (identity) {
    if (identity.wavetableControl || identity.wavetable && value.wt != null) throw Error(wavetableMessage)
    if (identity.layerVelocity != null && v.velocity != null) throw Error(sf2VelocityMessage)
    const selected = context?.selected(v,identity)
    if (selected?.entry?.layered && v.velocity != null) throw Error(sf2VelocityMessage)
    if (Object.values(v).includes(null) || ['freq','penv','vib','tremolo','fmi','dry'].some(k=>v[k]!=null))
      throw Error('Cannot capture this modulation or pitch control.')
    const {version,...sample} = sampleControls(v,true)
    // A velocity layer is chosen before SuperDough's gain stage. Folding
    // those controls together could silently select another recording.
    if (v.note != null && selected?.local && context.local.get(identity.selector)?.keymap?.length) {
      const gain = eventGain({ ...v, velocity:1 }, .8)
      const velocity = v.velocity ?? 1
      if (gain > 4 || !Number.isFinite(velocity) || velocity < 0 || velocity > 1)
        throw Error('Mapped gain or velocity exceeds the portable range.')
      return {s:sound,gain,velocity,note:pitch(v.note),...sample}
    }
    return {s:sound,gain:eventGain(v,identity.revision ? .8 : 1),note:v.note==null?undefined:pitch(v.note),...sample}
  }
  if (v.n != null) throw Error('Cannot capture an indexed drum sound “' + sound + '”.')
  if (['wt','wtrate','wtdepth','wtsync','wtenv'].some(key => v[key] != null)) throw Error(wavetableMessage)
  if (Object.values(v).includes(null)) throw Error('Capture needs literal note or sound values.')
  for (const key of ['freq', 'bank', 'penv', 'vib', 'tremolo', 'fmi', 'dry', 'detune']) {
    if (v[key] != null) throw Error('Cannot capture the ' + key + ' control.')
  }
  const gain = eventGain(v)
  if (gain > 4) throw Error('Combined gain exceeds the portable range.')
  const speed = eventSpeed(v)
  const key = soundKey(sound)
  const voice = resolveVoice(v, key, patches.some(p => p.slug === key))
  if (voice?.drum && (v.clip != null || v.duration != null))
    throw Error('Cannot capture an explicit drum gate on “' + sound + '”.')
  let note = v.note == null ? undefined : pitch(v.note)
  if (note != null && (note < 0 || note > 135)) throw Error('Pitch is outside the portable range.')
  if (speed !== 1) {
    if (!speed || !voice?.instrument)
      throw Error('Cannot capture speed changes for this sound.')
    note = (note ?? 48) + 12 * Math.log2(speed)
    if (note < 0 || note > 135) throw Error('Transposed pitch is outside the portable range.')
  }
  return { s: sound, gain, note }
}

export function performanceTrace(patches = []) {
  const pending = [], played = []
  const settings = new Map(patches.filter(p=>p.assetId).map(p=>[p.slug,localSettings(p)]))
  let truncated = false
  return {
    queue({ trackId, clipId, fileId, tick, durationTicks, gateLimit, value, sample, samplePlan, elapsed, csound }, time, pass) {
      let identity
      if (sample) {
        const { selector, bank, index, rootHz, targetHz, assetId, revision } = sample
        identity = { selector, bank, index, rootHz, targetHz, assetId, revision }
        // A note can use several cycles or a modulator with no explicit
        // position. Retain that fact without copying audio or callbacks.
        if (sample.wavetable && (sample.scan || sample.cycles?.length > 1 || value.wt != null))
          identity.wavetableControl = true
        if (sample.layerVelocity != null) identity.layerVelocity = sample.layerVelocity
      } else if (samplePlan) {
        const { rootHz, targetHz, assetId } = samplePlan
        const selector = soundKey(value.s ?? value.sound)
        identity = { selector, bank:'', index:0, rootHz, targetHz, assetId, settings:settings.get(selector) }
      }
      pending.push({ time, event: { trackId, clipId, fileId, tick, durationTicks, pass,
        ...(Number.isFinite(gateLimit) && { gateLimit }), value: csound ? { phaseEngine:'csound' } :
          hasExtension(value) ? { phaseEngine:'extension' } : musicalValue(value, patches, identity),
        ...(identity && { sample:identity }), ...(identity && elapsed && {elapsed}) } })
    },
    advance(now, levels) {
      let count = 0
      while (count < pending.length && pending[count].time <= now) {
        const { event } = pending[count++]
        if ((levels[event.trackId] ?? 1) > 0) played.push(event)
      }
      pending.splice(0, count)
      if (played.length > 8192) {
        truncated = true
        played.splice(0, played.length - 8192)
      }
    },
    events: () => played.slice(),
    get truncated() { return truncated },
  }
}

export function capture(events, range, patches = [], song) {
  const context = song && sampleContext(song)
  const { start, end } = range
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start)
    throw Error('Choose a positive range in whole ticks.')
  const phrase = { length: end - start, events: [] }
  for (const e of events) {
    if (e.tick < start || e.tick >= end ||
        ['pass', 'trackId', 'fileId', 'clipId'].some(k => range[k] != null && range[k] !== e[k])) continue
    if (e.sample && e.elapsed) throw Error('Resumed samples need their original onset. Capture from an earlier tick.')
    const { gain, velocity, s: sound, note, ...controls } = playedValue(e.value, patches, e.sample, context)
    const tick = Math.round(e.tick) - start
    const duration = Math.min(end, Math.round(e.tick + e.durationTicks)) - start - tick
    const event = { tick, duration, sound, velocity:velocity ?? gain }
    if (e.sample) {
      event.sample = sampleControls(controls)
      if (velocity != null) event.sample.gain = gain
    }
    if (note != null) event.midi = note
    phrase.events.push(event)
  }
  return checkPhrase(phrase, phraseKind(phrase))
}
