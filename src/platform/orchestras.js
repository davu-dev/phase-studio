// An orchestra is executable source. Sample grants, previous evaluations
// and project files cannot grant permission to retrieve or run it.
const maxBytes = 65536
export function orchestraLoader({ ask, fetch, signal }) {
  let requested = false
  return async spec => {
    signal.throwIfAborted()
    if (requested) throw Error('Load only one remote Csound orchestra per run.')
    requested = true
    if (typeof spec !== 'string' || spec.length > 4096 || !/^https:\/\//i.test(spec) || /[\s\\?#]/.test(spec))
      throw Error('Choose an HTTPS orchestra URL without query parameters or fragments.')
    const { href: url, origin, username, password } = new URL(spec)
    if (username || password || url.length > 4096) throw Error('Choose a public orchestra URL without credentials.')
    async function approve(orchestra, text) {
      const allowed = await ask?.({ orchestra, text, url, origin, signal })
      signal.throwIfAborted()
      if (allowed !== true) throw Error('Csound orchestra permission denied.')
    }
    await approve('fetch')
    const abort = AbortSignal.any([signal, AbortSignal.timeout(15000)])
    const response = await fetch(url, {
      signal: abort, mode: 'cors', redirect: 'error', credentials: 'omit',
      referrerPolicy: 'no-referrer', cache: 'no-store',
    })
    const reader = response.body?.getReader()
    let text
    try {
      if (!reader || !response.ok || response.redirected || (response.url && response.url !== url))
        throw Error('Could not load this orchestra. Use its final HTTPS URL.')
      const tooLarge = () => Error('Choose an orchestra up to 64 KiB.')
      if (Number(response.headers.get('content-length')) > maxBytes) throw tooLarge()
      const bytes = new Uint8Array(maxBytes)
      let length = 0
      for (;;) {
        const { value, done } = await reader.read()
        abort.throwIfAborted()
        if (done) break
        if (length + value.byteLength > maxBytes) throw tooLarge()
        bytes.set(value, length)
        length += value.byteLength
      }
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))
      if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(text))
        throw Error('Choose a plain text Csound orchestra.')
    } finally {
      reader?.cancel().catch(() => {})
    }
    await approve('review', text)
    return text
  }
}
