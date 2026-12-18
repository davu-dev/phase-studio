import { doughEvent } from './recipe.js'

// A queue entry may be shallow-copied when resuming a note. Both copies
// share one claim, which stays local to the host and out of project data.
const prepared = Symbol('prepared Dough note')

function release(entry) {
  if (--entry.owners === 0) entry.release()
}

function take(claim) {
  if (!claim?.entry) return
  const {entry,queued} = claim
  queued.delete(claim)
  claim.queued = null
  claim.entry = null
  return entry
}

export function discardDough(event) {
  const entry = take(event[prepared])
  if (entry) release(entry)
}

export function hasPreparedDough(event) {
  return !!event[prepared]?.entry
}

export function startDough(ctx,event,start,end,onEnded) {
  const entry = take(event[prepared])
  if (!entry) throw Error('The Dough sound must finish loading before playback.')
  // Transfer the queued reference to the source. stop() schedules a future
  // stop, so the voice still owns the PCM until the ended event.
  let node
  try {
    node = ctx.createBufferSource()
    node.buffer = entry.buffer
    node.onended = () => {
      node.onended = null
      release(entry)
      onEnded()
    }
    const offset = event.elapsed ?? 0
    node.start(start,offset)
    const stop = Math.min(start+node.buffer.duration-offset,end+.02)
    node.stop(stop)
    return {node,end:stop,stop:t=>node.stop(Math.min(stop,t))}
  } catch (error) {
    if (node) node.onended = null
    release(entry)
    throw error
  }
}

// Only the generation's loader owns the worker and cached PCM. A captured
// event retains its bounded recipe, never a worker or an AudioBuffer.
export function doughLibrary(ctx, signal, reserve) {
  const cache = new Map()
  const queued = new Set()
  let worker, busy, frameCount = 0
  function close() {
    worker?.terminate()
    worker = undefined
    busy?.(Error('Dough rendering stopped.'))
    for (const claim of queued) release(take(claim))
    for (const entry of cache.values()) release(entry)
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
    if (event[prepared]?.queued === queued && event[prepared].entry?.key === key) return
    discardDough(event)
    if (!cache.has(key)) {
      const [left,right] = await render(recipe,duration)
      signal?.throwIfAborted()
      while (cache.size && (frameCount + left.length > ctx.sampleRate * 60 || cache.size >= 128)) {
        const first = cache.keys().next().value
        const oldest = cache.get(first)
        frameCount -= oldest.buffer.length
        cache.delete(first)
        release(oldest)
      }
      const unreserve = reserve(left.length,2)
      try {
        const buffer = ctx.createBuffer(2,left.length,ctx.sampleRate)
        buffer.copyToChannel(left,0)
        buffer.copyToChannel(right,1)
        cache.set(key,{key,buffer,owners:1,release:unreserve})
        frameCount += left.length
      } catch (error) {
        unreserve()
        throw error
      }
    }
    const entry = cache.get(key)
    entry.owners++
    const claim = {entry,queued}
    queued.add(claim)
    event[prepared] = claim
  }
}
