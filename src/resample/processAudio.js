export function processAudio(audio, edit, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./edit.worker.js', import.meta.url), { type:'module' })
    const abort = () => finish(null, signal.reason)
    function finish(data, error) {
      signal.removeEventListener('abort', abort)
      worker.terminate()
      if (error) reject(error)
      else resolve(data)
    }
    worker.onmessage = ({ data }) => finish(data, data.error && Error(data.error))
    worker.onerror = () => finish(null, Error('Could not process audio. Try a shorter selection.'))
    signal.addEventListener('abort', abort, { once:true })
    // Only copied samples are transferred. The original and undo buffers stay live.
    try { worker.postMessage({ audio, edit }, audio.channels.map(c => c.buffer)) }
    catch (error) { finish(null, error) }
  })
}
