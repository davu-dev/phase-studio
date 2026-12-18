import { compileDough, renderDough } from './render.js'

let ready
async function load() {
  const response = await fetch(new URL('./dough.wasm',import.meta.url))
  if (!response.ok) throw Error('The bundled Dough module is unavailable. Reopen Phase to restore it.')
  return compileDough(await response.arrayBuffer())
}

self.onmessage = async ({data:{recipe,duration,rate}}) => {
  try {
    ready ??= load()
    const channels = renderDough(await ready,recipe,duration,rate)
    self.postMessage({channels},channels.map(c=>c.buffer))
  } catch (error) { self.postMessage({error:error.message}) }
}
