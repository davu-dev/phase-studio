export function waveHeader(frames, rate, channels, bits = 16) {
  const header = new DataView(new ArrayBuffer(44))
  const text = (offset, value) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i))
  }
  const stride = channels * bits / 8
  const bytes = frames * stride
  text(0, 'RIFF')
  header.setUint32(4, bytes + (bytes % 2) + 36, true)
  text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, bits === 32 ? 3 : 1, true)
  header.setUint16(22, channels, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * stride, true)
  header.setUint16(32, stride, true)
  header.setUint16(34, bits, true)
  text(36, 'data')
  header.setUint32(40, bytes, true)
  return header
}
