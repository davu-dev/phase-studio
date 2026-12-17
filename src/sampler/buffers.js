import { decodeWav, verifyWav } from '../platform/media.js'
import { soundKey } from '../synthVoices.js'
import { prepareSample } from './voice.js'
import { sampleSounds } from './instrument.js'

export async function loadBuffer(ctx, asset, readAsset, signal) {
  signal?.throwIfAborted()
  let abort
  const canceled = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal?.addEventListener('abort', abort, { once: true })
  })
  let bytes
  try {
    bytes = await Promise.race([readAsset?.(asset.id), canceled])
    signal?.throwIfAborted()
    await Promise.race([verifyWav(asset, bytes), canceled])
    signal?.throwIfAborted()
  } finally {
    signal?.removeEventListener('abort', abort)
  }
  const { sampleRate, frames, channels, channelData } = decodeWav(bytes)
  const buffer = ctx ? ctx.createBuffer(channels, frames, sampleRate)
    : new AudioBuffer({ numberOfChannels: channels, length: frames, sampleRate })
  channelData.forEach((samples, channel) => buffer.copyToChannel(samples, channel))
  return buffer
}

// Scope decoded audio to the generation, share across tracks and load only
// events reached by the scheduler, including dynamically computed selectors.
export function sampleLibrary(ctx, song, { readAsset, signal, onWarning }) {
  const assets = new Map(song.assets?.map(a => [a.id, a]))
  const instruments = new Map(sampleSounds(song.instruments).map(p => [p.slug, p]))
  const buffers = new Map()
  const ready = new Set()
  let size = 0
  function reserve(frames, channels) {
    size += frames * channels * 4
    if (size > 512 * 1024 * 1024)
      throw Error('This performance exceeds 512 MiB of decoded samples. Trim or split the recordings.')
  }
  async function load(id) {
    if (!buffers.has(id)) {
      const asset = assets.get(id)
      reserve(asset.frames, asset.channels)
      try {
        buffers.set(id, await loadBuffer(ctx, asset, readAsset, signal))
      } catch (cause) {
        signal.throwIfAborted()
        buffers.set(id, null)
        const error = new Error(asset.name + ' is silent. ' + cause.message)
        if (!onWarning) throw error
        onWarning(error)
      }
    }
    return buffers.get(id)
  }
  async function preload(events) {
    for (const event of events) {
      const { value } = event
      if (event.sourceFrame != null) {
        await load(value.assetId)
        signal.throwIfAborted()
        continue
      }
      const p = instruments.get(soundKey(value.s ?? value.sound))
      if (!p || ready.has(p)) continue
      const buffer = await load(p.assetId)
      signal.throwIfAborted()
      if (buffer) {
        const { audio } = prepareSample(ctx, buffer, p)
        if (audio !== buffer) reserve(audio.length, audio.numberOfChannels)
      }
      ready.add(p)
    }
  }
  return { instruments, buffers, preload, load }
}
