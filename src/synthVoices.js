import { clamp, number } from './synthPatches.js'
import { drumNames } from './synthDrums.js'

// Keep selector resolution independent of patch controls and Web Audio so
// the score worker and the renderer agree about one-shot vs held voices.
export const instruments = [
  'sine', 'triangle', 'tri', 'square', 'pulse', 'saw', 'sawtooth', 'supersaw',
  'bass', 'keys', 'pluck', 'piano', 'electricpiano', 'organ', 'bell', 'pad', 'flute', 'strings',
]
const aliases = {
  gm_piano: 'piano',
  gm_acoustic_grand_piano: 'piano',
  gm_epiano1: 'electricpiano',
  gm_epiano2: 'electricpiano',
  gm_electric_piano_1: 'electricpiano',
  gm_electric_piano_2: 'electricpiano',
  gm_music_box: 'bell',
  gm_drawbar_organ: 'organ',
  gm_violin: 'strings',
  gm_string_ensemble_1: 'strings',
  gm_pad_warm: 'pad',
  gm_flute: 'flute',
  gm_synth_bass_1: 'bass',
  gm_acoustic_bass: 'bass',
  gm_electric_bass_finger: 'bass',
  gm_lead_2_sawtooth: 'saw',
  gm_lead_1_square: 'square',
}
export const colors = ['noise', 'white', 'pink', 'brown']
export const soundKey = (name) =>
  String(name ?? '')
    .toLowerCase()
    .split(':')[0]

export function resolveVoice(e, key, custom) {
  if ((!custom && key === 'silence') || key === '~' || Number(e.speed) === 0) return null
  if (custom) return { instrument: key }
  if (Object.hasOwn(drumNames, key)) return { drum: drumNames[key] }
  if (colors.includes(key)) return { noise: true }
  const alias = Object.hasOwn(aliases, key) ? aliases[key] : key
  if (instruments.includes(alias)) return { instrument: alias }
  if (key && e.note == null && e.freq == null) return { drum: 'click' }
  return { instrument: 'triangle' }
}

export function supportsSound(name, patches = [], samplers = []) {
  const key = soundKey(name)
  return (
    !key ||
    key === '~' ||
    key === 'silence' ||
    Object.hasOwn(drumNames, key) ||
    instruments.includes(key) ||
    colors.includes(key) ||
    Object.hasOwn(aliases, key) ||
    patches.some((patch) => patch.slug === key) ||
    samplers.some(p => p.slug === key || p.zones?.some(z => z.slug === key))
  )
}

// Capture and playback must agree on clamping and the gain product.
export const eventSpeed = e => Math.abs(number(e.speed, 1, -16, 16))
export function eventGain(e, defaultGain = 1) {
  const gainSuffix = String(e.s ?? e.sound ?? '').split(':')[2]
  return number(e.velocity, 1, 0, 2) *
    number(e.gain ?? gainSuffix, defaultGain, 0, 4) *
    number(e.amp, 1, 0, 4) *
    number(e.postgain, 1, 0, 4) *
    number(e.distortvol, 1, 0, 4)
}

function midi(value) {
  if (typeof value === 'string') {
    const match = /^([a-g])([#b♭♯]*)(-?\d+)?$/i.exec(value.trim())
    if (match) {
      const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[match[1].toLowerCase()]
      const accidental = [...match[2]].reduce((n, c) => n + ('#♯'.includes(c) ? 1 : -1), 0)
      return clamp(12 * (Number(match[3] ?? 3) + 1) + base + accidental, 0, 135)
    }
  }
  return number(value, 48, 0, 135)
}

// Both the score and the audio graph need the same transposed source rate.
export function eventFrequency(e, rootHz) {
  const speed = eventSpeed(e)
  if (rootHz != null && e.note == null && e.n == null && e.freq == null) return rootHz * speed
  return number(e.freq, 440 * 2 ** ((midi(e.note ?? e.n) - 69) / 12), 1, 22000) * speed
}
