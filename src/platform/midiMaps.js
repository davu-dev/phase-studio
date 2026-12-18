import { midiMapURL, parseMidiMaps } from '../strudel/midiMaps.js'

const limit = 64 * 1024
let version = 0

export async function downloadMidiMaps(env, spec, signal) {
  const url = midiMapURL(spec)
  const abort = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const response = await env.fetch(url, {
    signal: abort, mode: 'cors', redirect: 'error', credentials: 'omit',
    referrerPolicy: 'no-referrer', cache: 'no-store',
  })
  const reader = response.body?.getReader()
  try {
    if (!response.ok || !reader || response.redirected || response.url && response.url !== url)
      throw Error('Could not load MIDI maps. Choose a direct HTTPS address.')
    const bytes = new Uint8Array(limit)
    let size = 0
    const tooLarge = () => Error('Choose a MIDI map file up to 64 KiB.')
    if (Number(response.headers.get('content-length')) > limit) throw tooLarge()
    while (true) {
      const { value, done } = await reader.read()
      abort.throwIfAborted()
      if (done) break
      if (value.length + size > limit) throw tooLarge()
      bytes.set(value, size)
      size += value.length
    }
    const maps = parseMidiMaps(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
    const data = { url, maps, version: ++version }
    return {
      version: data.version,
      snapshot: () => ({ names: Object.keys(maps) }),
      read: () => data,
    }
  } finally {
    reader?.cancel().catch(() => {})
  }
}
