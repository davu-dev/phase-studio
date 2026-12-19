import { ingestWav } from '../platform/media.js'
import { waveHeader } from '../platform/waveHeader.js'

// Render ordinary PCM originals once, without an audio device or network.
// One phase per oscillator keeps pitch continuous through vibrato and glides.
const rate = 24000
const tau = Math.PI * 2
const frequency = midi => 440 * 2 ** ((midi - 69) / 12)
const sine = phase => Math.sin(tau * phase)

function voice(pitches, chopped = false) {
  const cycles = pitches.map(note => frequency(note) / rate)
  let phase = 0, breath = 0
  return (beat, t, noise) => {
    const note = Math.floor(beat / 2)
    const part = beat / 2 - note
    const segment = chopped && note % 2 ? (beat % 1) : part
    const swell = Math.sin(Math.PI * segment)
    const envelope = chopped ? swell * swell : swell * (.65 + .35 * swell)
    phase += cycles[note] * (1 + .003 * sine(5.2 * t) - .02 * Math.max(0, 1 - segment * 8))
    breath += .38 * (noise - breath)
    // Move the emphasis from a rounded vowel to a brighter, open vowel.
    const open = .5 + .5 * sine(beat / 4)
    const vowel = .22 * sine(phase) + (.16 - .1 * open) * sine(2 * phase) +
      (.07 + .16 * open) * sine(3 * phase) + .05 * sine(5 * phase) + .025 * sine(9 * phase)
    return envelope * (vowel + .09 * breath)
  }
}

function atmosphere(rise) {
  const root = frequency(48)
  const third = frequency(51)
  const fifth = frequency(55)
  let low = 0, high = 0
  return (beat, t, noise) => {
    const position = (beat % 16) / 16
    const sweep = rise ? position * position : .05
    const swell = .5 - .5 * sine(beat / 4 + .25)
    low += (.035 + .65 * sweep + .08 * swell) * (noise - low)
    high += .012 * (low - high)
    const pad = .15 * sine(t * root) + .095 * sine(t * (root + .45)) +
      .085 * sine(t * third) + .13 * sine(t * fifth) + .04 * sine(2 * t * fifth)
    const air = (low - high) * (.18 + .28 * sweep)
    // Each four-bar rise resolves before the next section.
    const shape = rise ? (.18 + .82 * position) * Math.min(1, (1 - position) * 18) : 1
    return (pad + air) * shape * (.24 + .76 * swell)
  }
}

async function recording(name, bpm, bars, synth, seed) {
  const frames = Math.round(bars * 240 * rate / bpm)
  const bytes = new Uint8Array(44 + 2 * frames)
  bytes.set(new Uint8Array(waveHeader(frames, rate, 1).buffer))
  const pcm = new DataView(bytes.buffer, 44)
  for (let i = 0; i < frames; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    const sample = synth(i * bars * 4 / frames, i / rate, seed / 2147483648)
    const fade = Math.min(1, i / 240, (frames - 1 - i) / 240)
    pcm.setInt16(2 * i, Math.round(32767 * fade * sample), true)
  }
  const original = await ingestWav(bytes, name + '.wav')
  original.asset.tags = [bpm + ' BPM', 'C minor', 'Synthesized']
  return original
}

export async function nightRecordings(bpm) {
  return Promise.all([
    recording('Vox take 02', bpm, 4, voice([60, 63, 55, 58, 60, 67, 63, 55]), 11),
    recording('Vox phrases', bpm, 4, voice([72, 70, 67, 63, 65, 68, 67, 63], true), 12),
    recording('Room air', bpm, 8, atmosphere(false), 13),
    recording('Filtered rise', bpm, 8, atmosphere(true), 14),
    recording('Vox take 01', bpm, 4, voice([55, 58, 55, 53, 51, 58, 55, 53]), 15),
    recording('Vox take 03', bpm, 4, voice([67, 70, 62, 65, 63, 70, 68, 65]), 16),
  ])
}
