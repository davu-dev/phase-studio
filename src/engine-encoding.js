import { Mp3Encoder } from '@breezystack/lamejs'

function waveHeader(frames, rate) {
  const header = new DataView(new ArrayBuffer(44))
  const text = (offset, value) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  header.setUint32(4, frames * 4 + 36, true)
  text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true) // PCM
  header.setUint16(22, 2, true) // stereo
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * 4, true)
  header.setUint16(32, 4, true)
  header.setUint16(34, 16, true)
  text(36, 'data')
  header.setUint32(40, frames * 4, true)
  return header
}

export function encodeStereo({ left, right, rate, format }, onProgress) {
  const frames = left.length
  let peak = 0
  for (let i = 0; i < frames; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }
  if (!Number.isFinite(peak)) throw new Error('Invalid samples in the audio output.')
  if (peak < 1e-7) throw new Error('Silent mix. Check muted files, your patterns and the number of cycles.')
  const scale = (32767 * 10 ** (-1 / 20)) / peak
  const mp3 = format === 'mp3' ? new Mp3Encoder(2, rate, 192) : null
  const parts = mp3 ? [] : [waveHeader(frames, rate)]
  const block = 1152 * 16
  let reported = 0
  for (let offset = 0; offset < frames; offset += block) {
    const count = Math.min(block, frames - offset)
    if (mp3) {
      const l = new Int16Array(count)
      const r = new Int16Array(count)
      for (let i = 0; i < count; i++) {
        l[i] = Math.round(left[offset + i] * scale)
        r[i] = Math.round(right[offset + i] * scale)
      }
      parts.push(mp3.encodeBuffer(l, r))
    } else {
      const pcm = new DataView(new ArrayBuffer(count * 4))
      for (let i = 0; i < count; i++) {
        pcm.setInt16(i * 4, Math.round(left[offset + i] * scale), true)
        pcm.setInt16(i * 4 + 2, Math.round(right[offset + i] * scale), true)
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
