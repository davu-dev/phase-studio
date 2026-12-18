import { maxWavBytes } from '../platform/media.js'
import { asWave } from '../resample/edit.js'

export function copyTrim(buffer, { start, end }) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > buffer.length || end <= start)
    throw Error('Choose a trim inside the recording.')
  const channels = Array.from({ length: buffer.numberOfChannels },
    (_, channel) => buffer.getChannelData(channel).slice(start, end))
  return { rate: buffer.sampleRate, channels }
}

// Derive every display value from the last field the musician actually
// edited. Rounded beat/second labels must never feed back into timing.
export function durationValues(frames, rate, bpm, unit, value) {
  const whole = frames / rate
  const ratio = value / { percent: 100, seconds: whole, beats: whole * bpm / 60 }[unit]
  const seconds = whole * ratio
  return { ratio, percent: ratio * 100, seconds, beats: seconds * bpm / 60, frames: Math.round(frames * ratio) }
}

export function sampleBits(frames, channels) {
  return [32, 24, 16].find(bits => 44 + frames * channels * bits / 8 <= maxWavBytes)
}

export function sampleFile(name, audio, { semitones, ratio }) {
  const bits = sampleBits(audio.channels[0].length, audio.channels.length)
  if (!bits) throw Error('Choose a shorter duration to stay within 64 MiB.')
  if (bits < 32 && audio.channels.some(c => c.some(v => Math.abs(v) > 1)))
    throw Error('The result would clip. Lower the source gain or shorten the duration to fit a float WAV.')
  const shift = semitones ? (semitones > 0 ? '+' : '') + Number(semitones.toFixed(2)) + ' st ' : ''
  const suffix = ' ' + shift + Number((ratio * 100).toFixed(2)) + '%.wav'
  const filename = name.slice(0, 72 - suffix.length).trimEnd() + suffix
  return new File([asWave({ ...audio, bits })], filename, { type: 'audio/wav' })
}
