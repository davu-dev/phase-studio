import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { maxWavBytes } from './media.js'

// Only a deliberate discovery click asks for the microphone permission
// needed to name audio interfaces. Do not leave that default source open.
export async function listReturnInputs(env, signal) {
  const media = env.navigator?.mediaDevices
  if (!media?.getUserMedia) throw Error('Audio returns need microphone access on HTTPS or localhost.')
  const probe = await media.getUserMedia({ audio: true, video: false })
  const tracks = probe.getTracks()
  // Enumeration can wait indefinitely for a visible document. Release the
  // temporary stream immediately on Stop, including during that wait.
  function release() {
    for (const track of tracks.splice(0)) track.stop()
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', release, { once: true })
    const ports = await media.enumerateDevices?.()
    signal.throwIfAborted()
    const choices = (ports ?? []).filter((port) => port.kind === 'audioinput' && port.deviceId)
      .map((port, index) => ({ id: port.deviceId, name: port.label || 'Input ' + (index + 1) }))
    if (!choices.length) choices.push({ id: '', name: 'Browser default input' })
    return { snapshot: () => ({ choices }) }
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}

async function returnFile(blob, rate) {
  // At high sample rates the worklet's PCM cap excludes the header.
  // Keep whole frames and a valid header within the sample library limit.
  if (blob.size > maxWavBytes) {
    const { waveHeader } = await import('../engine-encoding.js')
    const header = waveHeader((maxWavBytes - 44) / 4, rate, 2)
    blob = new Blob([header, blob.slice(44, maxWavBytes)])
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  return new File([blob], 'External return ' + stamp + '.wav', { type: 'audio/wav' })
}

export async function recordReturn(env, id, signal, changed, lost, notice) {
  const context = liveContext(signal, { input: true })
  let stream, take, file, finishing = false, released = false
  function release() {
    for (const track of stream?.getTracks() ?? []) track.stop()
    stream = undefined
    if (released) return
    released = true
    releaseAudio(signal)
  }
  function finish() {
    if (finishing || file) return
    finishing = true
    take?.finish()
    release()
    changed()
  }
  try {
    // Stop can arrive while the browser's permission prompt is pending.
    // Release the session immediately, then close any late stream below.
    signal.addEventListener('abort', finish, { once: true })
    await startTransport(context, signal)
    signal.throwIfAborted()
    stream = await env.navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        ...(id && { deviceId: { exact: id } }),
        channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      },
    })
    signal.throwIfAborted()
    const [track] = stream.getAudioTracks()
    if (!track || track.readyState === 'ended') throw Error('Audio return disconnected.')
    track.addEventListener('ended', () => {
      finish()
      notice('Audio return disconnected. Check the partial recording.')
    }, { signal })
    const source = context.createMediaStreamSource(stream)
    const { startPrint } = await import('../strudel/print.js')
    // The existing PCM print worklet sends no input signal to the speakers.
    // Keep this stream entirely separate from the live mix and worker inputs.
    take = await startPrint(source, () => !signal.aborted && !finishing)
    if (finishing) take.finish()
    take.result.then(async (blob) => {
      release()
      if (signal.aborted) return
      file = await returnFile(blob, context.sampleRate)
      if (!signal.aborted) changed()
    }).catch((error) => {
      release()
      if (!signal.aborted) lost(error.message)
    })
    return {
      finish,
      close: finish,
      snapshot: () => ({
        recording: !finishing && !file, recorded: !!file,
        duration: file ? (file.size - 44) / (context.sampleRate * 4) : 0,
      }),
      file: () => file,
      save: (importFile) => importFile(file, signal),
    }
  } catch (error) {
    release()
    throw error
  }
}
