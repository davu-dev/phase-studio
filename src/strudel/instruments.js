import { soundMap } from './dsp/superdough.mjs'
import { registerSynthSounds } from './dsp/synth.mjs'
import { registerZZFXSounds } from './dsp/zzfx.mjs'

registerSynthSounds()
registerZZFXSounds()
soundMap.set('noise', soundMap.get('white'))
export const voices = new Set(soundMap.keys())

function bounded(name, value, min, max) {
  if (value != null && !(Number(value) >= min && Number(value) <= max))
    throw Error(name + ' must be between ' + min + ' and ' + max + '.')
}

// This is the boundary between structured worker data and the audio thread.
// Limit CPU and allocations that depend directly on an event, including
// nested FX stages. Never run user JavaScript in the application context.
export function validateVoice(value, duration, impulses) {
  if (value.source != null) throw Error('Custom sound callbacks cannot run in this renderer.')
  if (value.FX != null && (!Array.isArray(value.FX) || value.FX.length > 16))
    throw Error('Use at most 16 effects stages per note.')
  const partials = value.partials ?? value.n
  if (['user', 'saw', 'sawtooth', 'sqr', 'square', 'tri', 'triangle'].includes(value.s)) {
    if (partials && typeof partials === 'object' && !Array.isArray(partials)) throw Error('Use a list of partials.')
    bounded('Partials', Array.isArray(partials) ? partials.length : partials, 0, 4096)
    if (value.s === 'user' && (!partials || partials.length === 0))
      throw Error('Add partials to the user oscillator.')
  }
  if (value.s === 'zzfx' || value.s.startsWith('z_')) {
    bounded('ZZFX duration', duration, 0, 16)
    if (value.zzfx != null && (!Array.isArray(value.zzfx) || value.zzfx.length > 20))
      throw Error('Use a list of up to 20 ZZFX parameters.')
  }
  for (const fx of [value, ...(value.FX ?? [])]) {
    if (fx.ir != null && !impulses?.get(fx)) throw Error('Select a loaded impulse from the Sample library.')
    bounded('Room size', fx.roomsize, 0, 12)
    bounded('Room fade', fx.roomfade, 0, 12)
    bounded('Release', fx.release, 0, 60)
    bounded('Effects release', fx.FXrelease, 0, 60)
    for (const mod of [fx.lfo, fx.env, fx.bmod]) {
      if (mod && (!Array.isArray(mod.__ids) || mod.__ids.length > 32))
        throw Error('Use up to 32 modulators of each type per stage.')
    }
  }
  if (value.channels != null) {
    const channels = Array.isArray(value.channels) ? value.channels : [value.channels]
    if (!channels.length || channels.length > 32 || channels.some((c) => !Number.isInteger(+c) || +c < 1))
      throw Error('Audio output channels start at 1.')
  }
  if (Array.isArray(value.analyze) && value.analyze.length > 16) throw Error('Use at most 16 analysers per note.')
}
