import { sampleRate } from '../studio/transport.js'
import { encodeAudio } from './encode.js'
import { checkWavSize, ingestWav, maxWavBytes } from './media.js'

// Dragged files and some mobile pickers supply an empty or generic MIME type.
const extensions = [
  '.wav', '.wave', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.aif', '.aiff',
  '.mp4', '.m4v', '.mov', '.webm', '.weba', '.ogv', '.mkv', '.avi', '.mpg', '.mpeg', '.3gp',
]
export const recordingAccept = ['audio/*', 'video/*', ...extensions].join(',')

export function isRecording({ name, type }) {
  if (/\.(strudel|m?js|txt|orc|json|zip|m3u8?|pls|mpd)$/i.test(name) || /mpegurl|scpls/i.test(type)) return false
  return /^(audio\/|video\/|application\/ogg$)/i.test(type) ||
    extensions.includes(name.slice(name.lastIndexOf('.')).toLowerCase())
}

export const isWav = file => /\.wave?$/i.test(file.name) || /^audio\/(x-)?wave?$/i.test(file.type)

function wavName(name) {
  const base = name.replace(/\.[^.]*$/, '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim()
  return (base.slice(0, 68).trimEnd() || 'Recording') + '.wav'
}

const tooLong = 'The converted WAV would exceed 64 MiB. Trim the recording or split it into shorter clips.'

// Compressed media can expand to hours of PCM. Reject obviously oversized
// recordings before decoding. Some containers only report a duration on decode.
async function checkDuration(file, signal) {
  const audio = new Audio()
  const url = URL.createObjectURL(file)
  let timeout
  try {
    await new Promise(resolve => {
      timeout = setTimeout(resolve, 3000)
      signal.addEventListener('abort', resolve, { once: true })
      audio.preload = 'metadata'
      audio.onloadedmetadata = audio.onerror = resolve
      audio.src = url
    })
    signal.throwIfAborted()
    if (Number.isFinite(audio.duration) && audio.duration * sampleRate * 2 + 44 > maxWavBytes)
      throw Error(tooLong)
  } finally {
    signal.removeEventListener('abort', audio.onloadedmetadata)
    clearTimeout(timeout)
    audio.onloadedmetadata = audio.onerror = null
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(url)
  }
}

async function decodeTrack(file, signal) {
  // Never give a streaming playlist to the browser's media loader.
  const header = await file.slice(0, 16).text()
  if (header.trimStart().startsWith('#EXTM3U'))
    throw Error('Choose a local recording instead of a playlist.')
  signal.throwIfAborted()
  await checkDuration(file, signal)
  signal.throwIfAborted()
  const source = await file.arrayBuffer()
  signal.throwIfAborted()
  // A fixed offline clock keeps conversion independent of the output device.
  const decoder = new OfflineAudioContext(1, 1, sampleRate)
  const unreadable = 'No readable audio track. Check that the file has sound or try a format this browser supports.'
  try { return await decoder.decodeAudioData(source) }
  catch {
    signal.throwIfAborted()
    if (header.slice(4, 12) !== 'ftypqt  ') throw Error(unreadable)
  }
  // WebKit can reject the QuickTime brand even for MP4-compatible tracks.
  // decodeAudioData detaches its input. Retry on a fresh copy, changing only
  // the major brand in the file-type box and leaving all track offsets intact.
  const copy = await file.arrayBuffer()
  signal.throwIfAborted()
  new Uint8Array(copy, 8, 4).set(new TextEncoder().encode('mp42'))
  try { return await decoder.decodeAudioData(copy) }
  catch { throw Error(unreadable) }
}

async function convert(file, signal) {
  let buffer = await decodeTrack(file, signal)
  signal.throwIfAborted()
  if (44 + buffer.length * Math.min(buffer.numberOfChannels, 2) * 2 > maxWavBytes) throw Error(tooLong)
  if (buffer.numberOfChannels > 2) {
    // Use Web Audio's speaker downmix so surround dialogue reaches both sides.
    const stereo = new OfflineAudioContext(2, buffer.length, sampleRate)
    const player = stereo.createBufferSource()
    player.buffer = buffer
    player.connect(stereo.destination)
    player.start()
    buffer = await stereo.startRendering()
  }
  const wav = await encodeAudio(buffer, 'wav', false, signal)
  return wav.arrayBuffer()
}

export async function ingestRecording(file, signal) {
  signal.throwIfAborted()
  try {
    // Preserve source frames, checksums and strict validation for existing WAVs.
    const wav = isWav(file)
    if (wav) checkWavSize(file.size)
    const bytes = wav ? await file.arrayBuffer() : await convert(file, signal)
    signal.throwIfAborted()
    return await ingestWav(bytes, wav ? file.name : wavName(file.name))
  } catch (error) {
    signal.throwIfAborted()
    const message = error.message.startsWith('Silent mix.') ? 'This audio track is silent.' : error.message
    throw Error(file.name + ' — ' + message)
  }
}
