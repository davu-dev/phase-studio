import { Mp3Encoder } from '@breezystack/lamejs'

export function waveHeader(frames, rate, channels) {
  const header = new DataView(new ArrayBuffer(44))
  const text = (offset, value) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i))
  }
  const stride = channels * 2
  text(0, 'RIFF')
  header.setUint32(4, frames * stride + 36, true)
  text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, channels, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * stride, true)
  header.setUint16(32, stride, true)
  header.setUint16(34, 16, true)
  text(36, 'data')
  header.setUint32(40, frames * stride, true)
  return header
}

// The two-buffer form is also used by sample and recording clients.
export function encodeStereo({ left, right, data = [left, right], rate, format, normalize = true }, onProgress) {
  const frames = data[0].length
  const channels = data.length
  if (format === 'mp3' && channels !== 2) throw Error('MP3 requires a stereo mix.')
  let peak = 0
  for (const samples of data) {
    if (samples.length !== frames) throw Error('Mismatched audio channel lengths.')
    for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(samples[i]))
  }
  if (!Number.isFinite(peak)) throw new Error('Invalid samples in the audio output.')
  if (peak < 1e-7) throw new Error('Silent mix. Check muted files, your patterns and the number of cycles.')
  const scale = normalize ? (32767 * 10 ** (-1 / 20)) / peak : 32767
  const sample = v => Math.max(-32768, Math.min(32767, Math.round(v * scale)))
  const mp3 = format === 'mp3' ? new Mp3Encoder(2, rate, 192) : null
  const parts = mp3 ? [] : [waveHeader(frames, rate, channels)]
  const block = 1152 * 16
  let reported = 0
  for (let offset = 0; offset < frames; offset += block) {
    const count = Math.min(block, frames - offset)
    if (mp3) {
      const l = new Int16Array(count)
      const r = new Int16Array(count)
      for (let i = 0; i < count; i++) {
        l[i] = sample(data[0][offset + i])
        r[i] = sample(data[1][offset + i])
      }
      parts.push(mp3.encodeBuffer(l, r))
    } else {
      const pcm = new DataView(new ArrayBuffer(count * channels * 2))
      for (let i = 0; i < count; i++) {
        for (let channel = 0; channel < channels; channel++)
          pcm.setInt16((i * channels + channel) * 2, sample(data[channel][offset + i]), true)
      }
      parts.push(pcm)
    }
    if (offset / frames - reported >= 0.01) {
      reported = offset / frames
      onProgress?.(reported)
    }
  }
  if (mp3) parts.push(mp3.flush())
  return new Blob(parts, { type: mp3 ? 'audio/mpeg' : 'audio/wav' })
}
