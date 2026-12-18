import { eventFrequency } from '../synthVoices.js'

export function matchZone(keymap, midi, velocity127 = 127) {
  return keymap?.find(zone => zone.low <= midi && midi <= zone.high &&
    zone.minVelocity <= velocity127 && velocity127 <= zone.maxVelocity)
}

// One immutable voice per instrument/zone keeps edited buffers reusable
// across repetitions and chords. A bare sample selector plays its original.
const voices = new WeakMap()
export function mappedVoice(p, value, targetHz) {
  if (!p?.keymap?.length || (targetHz == null && value.note == null && value.freq == null)) return p
  const hz = targetHz ?? eventFrequency({ note: value.note, freq: value.freq })
  const key = Math.round(69 + 12 * Math.log2(hz / 440))
  const velocity = Math.max(1, Math.min(127, Math.round((value.velocity ?? 1) * 127)))
  const zone = matchZone(p.keymap, key, velocity)
  if (!zone) return p
  if (!voices.has(p)) voices.set(p, new WeakMap())
  const cache = voices.get(p)
  if (cache.has(zone)) return cache.get(zone)
  const asset = p.assets?.get(zone.assetId)
  if (!asset) throw Error('Relink the mapped recording before playing this note.')
  const { frames, sampleRate } = asset
  const voice = {
    ...p, keymap: undefined, zones: [], assetId: asset.id, asset, sampleRate,
    buffer: asset.id === p.assetId ? p.buffer : undefined,
    rootHz: zone.rootHz,
    trimFrames: { start: 0, end: frames }, loopFrames: { start: 0, end: frames },
    fadeInFrames: Math.min(p.fadeInFrames ?? 0, frames),
    fadeOutFrames: Math.min(p.fadeOutFrames ?? 0, frames),
    crossfadeFrames: Math.min(p.crossfadeFrames ?? 0, Math.floor(frames / 2)),
  }
  cache.set(zone, voice)
  return voice
}
