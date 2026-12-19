import { cleanName } from '../studio/references.js'
import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'

export const maxWavBytes = 64 * 1024 * 1024
const maxDecodedBytes = 128 * 1024 * 1024

export function checkWavSize(size) {
  if (size > maxWavBytes) throw Error('Choose a WAV up to 64 MiB. Trim it or split it into shorter files.')
}

export async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}

// Read source samples directly. decodeAudioData would resample to the
// hardware clock, losing the frame coordinates used in edits and exports.
function wavData(bytes, decode, renderContext) {
  if (!renderContext) checkWavSize(bytes.byteLength)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = i => view.getUint16(i, true)
  const long = i => view.getUint32(i, true)
  const tag = i => String.fromCharCode(...bytes.subarray(i, i + 4))
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || long(4) !== bytes.length - 8)
    throw Error('Invalid or truncated RIFF WAV file.')

  let fmt, data, size
  for (let i = 12; i < bytes.length;) {
    if (i + 8 > bytes.length) throw Error('Truncated WAV chunk header.')
    const type = tag(i), length = long(i + 4)
    i += 8
    if (i + length > bytes.length) throw Error('Invalid WAV chunk length.')
    if (type === 'fmt ') {
      if (fmt || length < 16 || length === 17 || (length > 16 && word(i + 16) > length - 18))
        throw Error('Invalid WAV format chunk.')
      fmt = i
    } else if (type === 'data') {
      if (data || !length) throw Error('Expected one non-empty WAV data chunk.')
      data = i
      size = length
    }
    i += length + (length & 1)
  }
  if (!fmt || !data) throw Error('WAV needs format and sample data.')
  let format = word(fmt)
  const channels = word(fmt + 2), sampleRate = long(fmt + 4), bits = word(fmt + 14)
  if (format === 0xfffe) {
    // WAVE_FORMAT_EXTENSIBLE with the PCM or IEEE float subtype GUID.
    if (long(fmt - 4) < 40 || word(fmt + 16) < 22 || word(fmt + 18) !== bits ||
        long(fmt + 28) !== 0x00100000 || long(fmt + 32) !== 0xaa000080 || long(fmt + 36) !== 0x719b3800)
      throw Error('Unsupported extended WAV format.')
    format = long(fmt + 24)
  }
  if (![1, 2].includes(channels) || !(format === 1 && [16, 24].includes(bits) || format === 3 && bits === 32))
    throw Error('Use a mono or stereo WAV with 16/24-bit PCM or 32-bit float samples.')
  const stride = channels * bits / 8
  if (sampleRate < 8000 || sampleRate > 192000)
    throw Error('Use a WAV sample rate between 8 and 192 kHz.')
  if (word(fmt + 12) !== stride || long(fmt + 8) !== sampleRate * stride || size % stride)
    throw Error('Inconsistent WAV frame length or byte rate.')
  const frames = size / stride
  if (renderContext) {
    if (channels !== 2 || sampleRate !== renderContext.sampleRate || frames * channels * 4 > 256 * 1024 ** 2)
      throw Error('Expected a stereo Csound return at the render sample rate, up to 256 MiB.')
  } else if (frames * channels * 4 > maxDecodedBytes) throw Error('Decoded WAV exceeds 128 MiB. Trim the recording.')
  const info = { sampleRate, frames, channels }
  if (!decode && format !== 3) return info
  if (decode) {
    info.bits = bits
    if (renderContext) info.buffer = renderContext.createBuffer(channels, frames, sampleRate)
    info.channelData = Array.from({ length: channels }, (_, i) => info.buffer?.getChannelData(i) ?? new Float32Array(frames))
  }
  for (let i = data, f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++, i += bits / 8) {
      const sample = bits === 32 ? view.getFloat32(i, true) : bits === 16 ? view.getInt16(i, true) / 32768
        : ((view.getInt8(i + 2) << 16) | word(i)) / 8388608
      if (!Number.isFinite(sample)) throw Error('WAV contains nonfinite samples.')
      if (decode) info.channelData[c][f] = sample
    }
  }
  return info
}

export function decodeWav(bytes) {
  return wavData(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), true)
}

// Internally rendered float WAVs use the Csound return budget. Decode into
// the destination buffer directly, including on browsers without float WAV support.
export function decodeCsoundReturn(bytes, context) {
  return wavData(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), true, context).buffer
}

export async function ingestWav(input, name) {
  checkWavSize(input.byteLength)
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input.slice(0)) : new Uint8Array(input)
  const info = wavData(bytes, false)
  const asset = { id: await sha256(bytes), name: cleanName(name), format: 'wav', ...info, tags: [], byteLength: bytes.length }
  return { asset, bytes }
}

export function checkWavInfo(asset, bytes) {
  const info = wavData(bytes, false)
  if (asset.format !== 'wav' || asset.channels !== info.channels || asset.sampleRate !== info.sampleRate ||
      asset.frames !== info.frames || asset.byteLength !== bytes.length)
    throw Error('WAV metadata does not match the recording.')
}

export async function verifyWav(asset, bytes) {
  if (!bytes) throw Error(asset.name + ' is offline. Relink the original file in Sample library.')
  if (await sha256(bytes) !== asset.id) throw Error('WAV checksum mismatch for ' + asset.name + '. Relink the original.')
  checkWavInfo(asset, bytes)
}

// Storage estimates are optional and approximate. IndexedDB still makes
// the final quota decision when the transaction commits.
export async function checkSpace(bytes) {
  if (!bytes) return
  let available
  try {
    const { quota, usage } = await navigator.storage.estimate()
    available = quota - usage
  } catch { return }
  if (available < bytes)
    throw Error('Not enough browser storage. Free space for ' + Math.ceil(bytes / 1048576) + ' MiB and try again.')
}

export async function previewWav(asset, readAsset, volume, signal) {
  const ctx = liveContext(signal)
  let voice, gain
  try {
    const [, bytes] = await Promise.all([startTransport(ctx, signal), readAsset(asset.id)])
    signal.throwIfAborted()
    await verifyWav(asset, bytes)
    signal.throwIfAborted()
    const { sampleRate, frames, channels, channelData } = decodeWav(bytes)
    const buffer = ctx.createBuffer(channels, frames, sampleRate)
    channelData.forEach((samples, channel) => buffer.copyToChannel(samples, channel))
    voice = ctx.createBufferSource()
    voice.buffer = buffer
    gain = ctx.createGain()
    gain.gain.value = volume
    voice.connect(gain).connect(ctx.destination)
    await new Promise(resolve => {
      voice.onended = resolve
      signal.addEventListener('abort', resolve, { once: true })
      voice.start()
    })
  } finally {
    if (voice?.onended) voice.stop()
    voice?.disconnect()
    gain?.disconnect()
    releaseAudio(signal)
  }
}
