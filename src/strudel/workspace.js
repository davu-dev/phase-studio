// Fragments carry only the source the musician has reviewed. No project IDs,
// permission grants, device history, URL query parameters or stored samples.
const prefix = '#phase='
const maxSource = 32000
function checkSource(code) {
  if (typeof code !== 'string' || !code.trim() || code.includes('\0') || code.length > maxSource)
    throw Error('Choose a nonempty plain text pattern up to 32,000 characters.')
  return code
}

export function sharedCode(base, file) {
  const url = new URL(base)
  url.search = ''
  url.username = url.password = ''
  url.hash = prefix + encodeURIComponent(checkSource(file.code))
  if (url.href.length > 128000) throw Error('This link is too long. Export the file instead.')
  return url.href
}

export function readSharedCode(hash) {
  if (!hash.startsWith(prefix)) return null
  if (hash.length > 128000) throw Error('This shared pattern is too long.')
  try {
    return checkSource(decodeURIComponent(hash.slice(prefix.length)))
  } catch {
    throw Error('This shared pattern is invalid or incomplete.')
  }
}

function clip(item) {
  const title = typeof item?.title === 'string' && item.title.trim()
  const group = typeof item?.group === 'string' && item.group.trim()
  if (!title || !group || title.length > 80 || group.length > 80)
    throw Error('Enter a title and collection up to 80 characters each.')
  return { title, group, code: checkSource(item.code) }
}

export function readClips(text) {
  if (text.length > 2_000_000) throw Error('Keep your library below 2 MB.')
  const list = JSON.parse(text)
  if (!Array.isArray(list) || list.length > 500) throw Error('Choose a Phase collection with up to 500 patterns.')
  return list.map(clip)
}

export function saveClip(list, item) {
  return readClips(JSON.stringify([clip(item), ...list]))
}

export function renderOptions({ rate = 44100, format = 'wav', channels = 2, polyphony = 128 }, seconds) {
  if (!['wav', 'mp3'].includes(format)) throw Error('Choose WAV or MP3.')
  if (![44100, 48000, 96000].includes(rate) || ![1, 2, 4, 6, 8].includes(channels))
    throw Error('Invalid output sample rate or channel count.')
  if (format === 'mp3' && (rate > 48000 || channels !== 2)) throw Error('Choose stereo at 44.1 or 48 kHz for MP3.')
  if (!Number.isInteger(polyphony) || polyphony < 1 || polyphony > 512) throw Error('Choose 1 to 512 voices.')
  const frames = Math.round(seconds * rate)
  if (!Number.isSafeInteger(frames) || frames < 1 || frames * channels * 4 > 256 * 1024 ** 2)
    throw Error('Choose a shorter range or fewer channels to keep the output buffer below 256 MiB.')
  return { frames, rate, channels, polyphony, orbitChannels: channels > 2 }
}

// A conservative source review, never an evaluation or a claim that computed
// code has no additional dependencies.
export function liveRequirements(song) {
  if (song.profile !== 'strudel') return []
  const text = song.patterns.map((p) => p.source ?? '').join('\n')
  const notes = []
  if (/\b(?:csoundm?|loadcsound|loadorc)\s*\(/i.test(text))
    notes.push('Csound needs live playback. Use Record live mix to keep it in the WAV.')
  if (
    /\b(?:midi|superdirt|mqtt|serial|robot)\s*\(|\.\s*osc\s*\(/i.test(text) ||
    (!/\binitHydra\s*\(/.test(text) && /\bosc\s*\(/.test(text))
  )
    notes.push(
      'MIDI and external outputs are disabled during rendering. Record and import the external instrument’s audio separately.',
    )
  if (/\b(?:slider|mouse[xy]|keyDown|whenKey|midin|midikeys|websocket|gamepad|micLevel|enableMotion)\b/i.test(text))
    notes.push('Offline controls use saved values or defaults. Record the live mix to keep gestures.')
  if (/\binitHydra\s*\(/.test(text))
    notes.push('Hydra requires WebGL. Video is excluded from audio and event exports.')
  return notes
}
