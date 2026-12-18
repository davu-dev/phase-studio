export function encodeAudio(buffer, format, normalize, signal, progress) {
  signal.throwIfAborted()
  const rate = buffer.sampleRate
  const data = Array.from({ length:buffer.numberOfChannels }, (_,i)=>buffer.getChannelData(i).slice())
  const worker = new Worker(new URL('../engine-encoder.js', import.meta.url), { type: 'module' })
  let abort
  return new Promise((resolve, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (data.error != null) reject(new Error(data.error))
      else if (data.result) resolve(data.result)
      else progress?.(data.progress)
    }
    worker.onerror = (e) => reject(new Error(e.message || 'Could not load the audio encoder.'))
    worker.postMessage({ data, rate, format, normalize }, data.map(samples=>samples.buffer))
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  })
}
