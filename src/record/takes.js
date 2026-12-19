import { ingestWav, maxWavBytes } from '../platform/media.js'
import { appendChunk, readDraft, discardTake, protectDraft } from './drafts.js'

export { listDrafts, discardTake } from './drafts.js'

function overlapWarning(frames) {
  return 'Skipped ' + frames + ' overlapping audio frame' + (frames === 1 ? '' : 's') + ' to preserve timing.'
}

// Keep the full unshifted WAV. Latency correction is a clip edit, so a
// different offset or a different comp never requires re-recording.
export async function assembleTake(meta, blocks, warnings = []) {
  const { frames, channels } = meta
  // WAV stores whole Hz. Keep the device clock unrounded for punch-in and stop.
  const sampleRate = Math.round(meta.sampleRate)
  const stride = channels * 2
  const size = frames * stride + 44
  if (![1, 2].includes(channels) || !Number.isSafeInteger(frames) || frames <= 0 || size > maxWavBytes)
    throw Error('No usable audio recorded. Check the input and record past the count-in.')
  const { waveHeader } = await import('../engine-encoding.js')
  const wav = new Uint8Array(size)
  wav.set(new Uint8Array(waveHeader(frames, sampleRate, channels).buffer))
  let cursor = 0, previous = 0, missing = 0, overlap = 0
  for (const { frame, pcm } of blocks) {
    // Check the view's element type independently of the originating JS realm.
    if (!Number.isSafeInteger(frame) || frame < previous || !ArrayBuffer.isView(pcm) ||
        pcm[Symbol.toStringTag] !== 'Int16Array' || pcm.length % channels)
      throw Error('Damaged recording chunk. Keep the draft for recovery.')
    if (frame >= frames) break
    previous = frame
    // Drafts are ordered by start frame. Keep the first copy of each frame,
    // including when a whole chunk is repeated or the last one runs past Stop.
    const end = Math.min(frames, frame + pcm.length / channels)
    const start = Math.max(frame, cursor)
    overlap += Math.min(start, end) - frame
    if (start >= end) continue
    missing += start - cursor
    const offset = pcm.byteOffset + (start - frame) * stride
    wav.set(new Uint8Array(pcm.buffer, offset, (end - start) * stride), 44 + start * stride)
    cursor = end
  }
  if (!cursor) throw Error('No audio chunks received. Check the input and try again.')
  missing += frames - cursor
  if (overlap) warnings.push(overlapWarning(overlap))
  if (missing) warnings.push('Replaced ' + missing + ' missing frames with silence to preserve timing.')
  return { ...meta, sampleRate, ...await ingestWav(wav, meta.name), warnings }
}

export async function recoverTake(id) {
  const [meta, blocks] = await readDraft(id)
  if (!meta) throw Error('This take is no longer available.')
  return assembleTake(meta, blocks)
}

export function beginTake(input, {
  projectId, trackId, tick, bpm, origin, offsetFrames = 0, channel, name = 'Take.wav', onLimit, arrangeTempoMap,
}) {
  const { context, tap, signal } = input
  signal.throwIfAborted()
  if (channel != null && (!Number.isInteger(channel) || channel < 0 || channel >= input.channels))
    throw Error('Choose a channel available on this input.')
  const channels = channel == null ? input.channels : 1
  const sampleRate = context.sampleRate
  const startFrame = Math.round(origin * sampleRate)
  if (!Number.isSafeInteger(startFrame) || startFrame < 0) throw Error('Invalid recording start.')
  const meta = {
    id: crypto.randomUUID(), projectId, trackId, start: tick, bpm, offsetFrames, sampleRate, channels,
    ...(arrangeTempoMap?.length && { arrangeTempoMap }),
    name: (name.replace(/\.wav$/i, '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim().slice(0, 68) || 'Take') + '.wav',
    created: Date.now(), frames: 0,
  }
  const limit = Math.floor((maxWavBytes - 44) / (2 * channels))
  const node = new AudioWorkletNode(context, 'phase-capture', {
    channelCount: input.channels, channelCountMode: 'explicit',
    processorOptions: { startFrame, channels, channel, limit },
  })
  const warnings = [], unsaved = []
  let tail = Promise.resolve(), stopped = false, timeout, resolve, result, cancelled = false
  let endFrame = startFrame + limit
  const done = new Promise(r => { resolve = r })
  const writes = done.then(() => tail)
  const unlocked = protectDraft(meta.id, writes)
  function interrupt(message) {
    warnings.push(message)
    if (!cancelled) onLimit?.(message)
  }
  function complete() {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
    try { tap.disconnect(node) } catch { /* Input already closed. */ }
    node.disconnect()
    node.port.close()
    resolve()
  }
  function stop(at = context.currentTime) {
    if (stopped || timeout) return
    const time = typeof at === 'number' ? at : context.currentTime
    endFrame = Math.min(endFrame, Math.round(time * sampleRate))
    node.port.postMessage({ endFrame })
    // Suspended audio contexts can no longer flush the last worklet block.
    timeout = setTimeout(() => {
      complete()
      interrupt('Audio stopped responding. Only completed chunks could be kept.')
    }, Math.max(0, time - context.currentTime) * 1000 + 1000)
  }
  node.onprocessorerror = () => {
    complete()
    interrupt('Audio capture interrupted. Check the partial take.')
  }
  node.port.onmessage = ({ data }) => {
    if (data.done) {
      if (data.overlapFrames) warnings.push(overlapWarning(data.overlapFrames))
      complete()
      if (data.limit) interrupt('Reached the 64 MiB WAV limit. Start a new take to continue.')
      return
    }
    if (cancelled) return
    meta.frames = Math.min(endFrame - startFrame, data.frame + data.pcm.length / channels)
    const snapshot = { ...meta }
    // Persist in frame order. If storage fills, keep the tail in memory for
    // the current save attempt without destroying the last durable prefix.
    tail = tail.then(async () => {
      if (cancelled) return
      if (unsaved.length) return unsaved.push(data)
      try { await appendChunk(snapshot, data) }
      catch {
        unsaved.push(data)
        stop()
        interrupt('Could not save more recording chunks. Free storage and save this take before closing.')
      }
    })
  }
  signal.addEventListener('abort', stop, { once: true })
  tap.connect(node)
  node.connect(context.destination)

  async function save() {
    await writes
    await unlocked
    if (cancelled) throw Error('Recording cancelled.')
    const [, blocks] = await readDraft(meta.id)
    meta.frames = Math.min(meta.frames, endFrame - startFrame)
    return assembleTake(meta, blocks.concat(unsaved), warnings)
  }
  return {
    id: meta.id,
    finish(endTime) {
      stop(endTime)
      return result ??= save()
    },
    async cancel() {
      cancelled = true
      stop()
      await writes
      await unlocked
      await discardTake(meta.id)
    },
  }
}
