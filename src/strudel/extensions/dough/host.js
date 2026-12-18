import { doughEvent } from './recipe.js'

// Only the generation's loader owns the worker and cached PCM. A captured
// event retains its bounded recipe, never a worker or an AudioBuffer.
export function doughLibrary(ctx, signal, reserve) {
  const cache = new Map()
  let worker, busy, frameCount = 0
  function close() {
    worker?.terminate()
    worker = undefined
    busy?.(Error('Dough rendering stopped.'))
    cache.clear()
    frameCount = 0
  }
  function render(recipe,duration) {
    signal?.throwIfAborted()
    if (busy) throw Error('Unexpected concurrent Dough render.')
    if (!worker) {
      worker = new Worker(new URL('./worker.js', import.meta.url),{type:'module'})
      signal?.addEventListener('abort',close,{once:true})
    }
    return new Promise((resolve,reject) => {
      const timeout = setTimeout(() => {
        finish(Error('Dough render timed out. Shorten the sound.'))
        close()
      },4000)
      function finish(error,result) {
        clearTimeout(timeout)
        busy = undefined
        if (worker) worker.onmessage = worker.onerror = null
        if (error) reject(error)
        else resolve(result)
      }
      busy = finish
      worker.onerror = e => finish(Error(e.message || 'Unable to load the Dough worker.'))
      worker.onmessage = ({data}) => finish(data.error && Error(data.error),data.channels)
      worker.postMessage({recipe,duration,rate:ctx.sampleRate})
    })
  }
  return async function prepare(event) {
    const recipe = event.value._phaseExtension
    const duration = event.duration + (event.elapsed ?? 0)
    const key = doughEvent(recipe,duration)
    if (!cache.has(key)) {
      const [left,right] = await render(recipe,duration)
      signal?.throwIfAborted()
      reserve(left.length,2)
      const buffer = ctx.createBuffer(2,left.length,ctx.sampleRate)
      buffer.copyToChannel(left,0)
      buffer.copyToChannel(right,1)
      frameCount += left.length
      while (cache.size && (frameCount > ctx.sampleRate * 60 || cache.size >= 128)) {
        const first = cache.keys().next().value
        frameCount -= cache.get(first).length
        cache.delete(first)
      }
      cache.set(key,buffer)
    }
    event.extensionBuffer = cache.get(key)
  }
}
