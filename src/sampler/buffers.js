import { impulseLibrary } from '../strudel/impulses.js'
import { extensionLibrary } from '../strudel/extensions/audio.js'
import { hasExtension } from '../strudel/extensions/metadata.js'
import { voices } from '../strudel/instruments.js'
import { localSelectors } from '../strudel/profile.js'
import { modeledKit } from '../synthDrums.js'
import { decodeWav, verifyWav } from '../platform/media.js'
import { eventGain, soundKey, supportsSound } from '../synthVoices.js'
import { preparePlayback } from './voice.js'
import { prepareWavetable } from '../strudel/wavetable.js'
import { planSample } from '../strudel/samplePlayback.js'
import { sampleSounds } from './instrument.js'
import { mappedVoice } from './mapping.js'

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
export function sampleLibrary(ctx, song, { readAsset, signal, onWarning, samples }) {
  const assets = new Map(song.assets?.map(a => [a.id, a]))
  const locals = localSelectors(song)
  const instruments = new Map(sampleSounds(song.instruments).map(p => [p.slug,
    p.keymap?.length ? { ...p, assets } : p]))
  const buffers = new Map()
  const groups = new Map()
  let size = 0
  function reserve(frames, channels) {
    let bytes = frames * channels * 4
    if (size + bytes > 512 * 1024 * 1024)
      throw Error('This performance exceeds 512 MiB of decoded samples. Trim or split the recordings.')
    size += bytes
    // Ordinary samples live for the generation. Evictable buffers can
    // return their share once the cache and all voices have let go.
    return () => {
      size -= bytes
      bytes = 0
    }
  }
  async function load(id) {
    if (!buffers.has(id)) {
      const asset = assets.get(id)
      const release = reserve(asset.frames, asset.channels)
      try {
        buffers.set(id, await loadBuffer(ctx, asset, readAsset, signal))
      } catch (cause) {
        release()
        signal.throwIfAborted()
        buffers.set(id, null)
        const error = new Error(asset.name + ' is silent. ' + cause.message)
        if (!onWarning) throw error
        onWarning(error)
      }
    }
    return buffers.get(id)
  }
  const impulses = impulseLibrary(ctx, samples, instruments, load, reserve)
  const prepareExtension = extensionLibrary(ctx,signal,reserve)
  samples?.attach(ctx, reserve)
  function plan(event, atEntry = false) {
    const sample = event.sample ?? mappedVoice(instruments.get(soundKey(event.value.s ?? event.value.sound)), event.value)
    const buffer = (event.sample ? samples.buffers : buffers).get(sample.assetId)
    if (!buffer) return
    const clock = { sampleRate:buffer.sampleRate }
    if (atEntry) {
      clock.elapsed = event.entryElapsed ?? 0
      clock.gateLimit = Infinity
    }
    const playback = planSample(event, instruments, clock)
    if (playback && !atEntry) {
      if (playback.layers) {
        for (const part of playback.layers)
          preparePlayback(ctx, samples.buffers.get(part.assetId), sample.layers[part.index], part, reserve)
      } else preparePlayback(ctx, buffer, sample, playback, reserve)
    }
    return playback
  }
  async function preload(events) {
    for (const event of events) {
      if (event.silent) continue
      const { value } = event
      if (event.sourceFrame != null) {
        await load(value.assetId)
        signal.throwIfAborted()
        continue
      }
      if (value.ir != null || value.FX) {
        try { await impulses.preload(value) }
        catch (error) { throw Object.assign(error, {fileId:event.fileId}) }
      }
      if (hasExtension(value)) {
        try { await prepareExtension(event) }
        catch (error) { throw Object.assign(error, {fileId:event.fileId}) }
        if (value._phaseExtension) continue
      }
      const sound = value.s ?? value.sound
      if (sound == null || Number(value.speed) === 0) continue
      const [selector, suffix] = String(sound).split(':')
      try {
        // Project patches and instruments override plain selectors.
        // An explicit bank still names a pack.
        if (samples && (value.bank || (samples.registry.size && !locals.has(soundKey(selector))))) {
          const hit = await samples.resolveSample(selector, value.bank, value.n ?? suffix, value)
          if (hit) {
            // Fixed wavetable positions need no extra processor.
            if (hit.scan) {
              await prepareWavetable(ctx)
              signal.throwIfAborted()
            }
            event.sample = hit
            // A local WAV with identical bytes retains its original sample
            // rate and frame coordinates even when the pack uses host decode.
            if (!assets.has(hit.assetId)) buffers.set(hit.assetId, samples.buffers.get(hit.assetId))
          } else if (value.bank ? !modeledKit(value.bank, soundKey(selector)) :
            !voices.has(soundKey(selector)) &&
              !supportsSound(selector, song.patches, song.instruments)) {
            throw Error('Sample is missing. Check the bank, name and pack in Sample library → Packs.')
          }
        }
        if (!event.sample) {
          const p = mappedVoice(instruments.get(soundKey(sound)), value)
          if (!p) continue
          await load(p.assetId)
          signal.throwIfAborted()
        }
        const audible = eventGain(value, event.sample ? .8 : 1) > 0
        event.samplePlan = audible && !event.chokeOnly ? plan(event) : undefined
        if (audible && (value.cut ?? value.scut) != null) {
          // A skipped onset cannot choke another voice. For a completed
          // hit check its original gate and source position without
          // allocating another edited or reversed buffer.
          event.canChoke = !!event.samplePlan || !!(event.elapsed && plan(event, true))
        }
      } catch (cause) {
        signal.throwIfAborted()
        const name = value.bank ? value.bank + '_' + selector : selector
        throw Object.assign(Error(name + ': ' + cause.message), { fileId: event.fileId })
      }
    }
  }
  return { instruments, buffers, reserve, packBuffers:samples?.buffers, impulses, preload, load, groups, plan }
}
