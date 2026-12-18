import { doughEvent } from './recipe.js'

const pages = 64
const rateLimit = 96000
const hash = 'c1f4afab909a816779c76911a4a4f2420663db955d49f3702ca529a420938880'

export async function compileDough(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  if (Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('') !== hash)
    throw Error('Dough audio module does not match the pinned release.')
  // Only the pinned env.memory import descriptor changes. The original
  // build uses shared 3,200-page memory to exchange a large PCM library.
  // Synthesis here is private and single-threaded, with no sample heap.
  const copy = new Uint8Array(bytes).slice()
  copy.set([1,128+pages,0,128+pages,0],176)
  return WebAssembly.compile(copy)
}

export function renderDough(module,recipe,duration,rate) {
  const command = doughEvent(recipe,duration)
  if (!Number.isInteger(rate) || rate < 8000 || rate > rateLimit) throw Error('Use an 8–96 kHz Dough render rate.')
  const memory = new WebAssembly.Memory({initial:pages,maximum:pages})
  const bytes = new Uint8Array(memory.buffer)
  let pointers
  const env = {
    memory,
    js_init(start) {
      const stop = bytes.indexOf(0,start)
      if (stop < start || stop-start > 256) throw Error('Invalid Dough audio buffers.')
      pointers = new URLSearchParams(String.fromCharCode(...bytes.subarray(start,stop)))
    },
    js_panic() { throw Error('Dough stopped. Check the sound and its control values.') },
  }
  const engine = new WebAssembly.Instance(module,{env}).exports
  engine.dough_init(rate,1,1,1,0,1,0)
  bytes.set(new TextEncoder().encode(command),Number(pointers.get('event_input')))
  engine.evaluate_input()
  const block = new Float32Array(memory.buffer,Number(pointers.get('output')),256)
  const frames = Math.ceil((duration + (recipe.params.release ?? 0.01) + .02) * rate)
  const left = new Float32Array(frames), right = new Float32Array(frames)
  for (let from = 0; from < frames; from += 128) {
    engine.dsp()
    const count = Math.min(128, frames-from)
    for (let i = 0; i < count; i++) {
      if (!Number.isFinite(block[2*i]) || !Number.isFinite(block[2*i+1])) throw Error('Dough produced invalid audio.')
      left[from+i] = block[2*i]
      right[from+i] = block[2*i+1]
    }
  }
  return [left,right]
}
