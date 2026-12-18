// Validate in the language worker and again at the network boundary. Consent
// is for the displayed address only. Never give this address to a decoder.
export function visualURL(value) {
  const invalid = () => Error('Use an HTTPS media address without credentials, spaces or fragments.')
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    !/^https:\/\/[^/]/i.test(value) ||
    /[\s\\#\x00-\x1f\x7f]/.test(value) ||
    !URL.canParse(value)
  )
    throw invalid()
  const url = new URL(value)
  if (url.username || url.password || url.href.length > 4096) throw invalid()
  return url.href
}

const formats = {
  image: {
    'image/png': (b) => b[0] === 137 && at(b, 1, 'PNG\r\n\x1a\n'),
    'image/jpeg': (b) => b[0] === 255 && b[1] === 216 && b[2] === 255,
    'image/webp': (b) => at(b, 0, 'RIFF') && at(b, 8, 'WEBP'),
    'image/gif': (b) => at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a'),
  },
  video: {
    'video/webm': (b) => at(b, 0, '\x1a\x45\xdf\xa3'),
    'video/mp4': (b) => at(b, 4, 'ftyp'),
  },
}

function at(bytes, start, header) {
  return header.split('').every((c, i) => c.charCodeAt(0) === bytes[start + i])
}

async function download(env, kind, url, signal) {
  let response
  try {
    response = await env.fetch(url, {
      signal,
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
  } catch {
    signal.throwIfAborted()
    throw Error('Media unavailable. Check CORS, redirects and your connection.')
  }
  const reader = response.body?.getReader()
  try {
    signal.throwIfAborted()
    if (!reader || !response.ok || response.redirected || (response.url && response.url !== url))
      throw Error('Media unavailable. Use a direct link without redirects.')
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (!Object.hasOwn(formats[kind], type))
      throw Error(
        kind === 'image' ? 'Choose a PNG, JPEG, WebP or GIF image type.' : 'Choose a WebM or MP4 video type.',
      )
    const limit = kind === 'image' ? 8 : 32
    const tooLarge = () => Error('Choose a file up to ' + limit + ' MiB.')
    if (Number(response.headers.get('content-length')) > limit * 1048576) throw tooLarge()
    const chunks = []
    let length = 0
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if ((length += value.byteLength) > limit * 1048576) throw tooLarge()
      chunks.push(value)
    }
    const blob = new Blob(chunks, { type })
    const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
    if (!formats[kind][type](header)) throw Error('Invalid media file. Check its format.')
    return blob
  } finally {
    reader?.cancel().catch(() => {})
  }
}

function checkSize(width, height) {
  if (!width || !height || width * height > 16777216 || Math.max(width, height) > 8192)
    throw Error('Choose media up to 16 megapixels and 8192 pixels per side.')
}

// Check intrinsic size before requesting pixels or starting playback. Recheck
// in draw() because a video can change resolution during the performance.
async function metadata(source, video, url, signal) {
  const loaded = video ? 'onloadedmetadata' : 'onload'
  let abort
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      source[loaded] = resolve
      source.onerror = () => reject(Error('Could not read media. Check the file and browser codec support.'))
      source.src = url
    })
    signal.throwIfAborted()
    if (video) checkSize(source.videoWidth, source.videoHeight)
    else checkSize(source.naturalWidth, source.naturalHeight)
  } finally {
    signal.removeEventListener('abort', abort)
    source[loaded] = source.onerror = null
  }
}

// Only called from an explicit click. Own the download, muted decoder and
// temporary URL until Stop, interruption, a decoder failure or scene change.
export async function openRemoteMedia(kind, address, signal, failed, env = globalThis) {
  signal.throwIfAborted()
  if (!['video', 'image'].includes(kind)) throw Error('Choose a Hydra image or video.')
  const video = kind === 'video'
  const url = visualURL(address)
  const timer = new AbortController()
  const deadline = setTimeout(() => timer.abort(Error('Media timed out. Try a smaller file.')), 20000)
  const loading = AbortSignal.any([signal, timer.signal])
  let source, objectURL
  function close() {
    if (!objectURL) return
    source.onerror = null
    if (video) source.pause()
    source.removeAttribute('src')
    if (video) source.load()
    env.URL.revokeObjectURL(objectURL)
    objectURL = undefined
  }
  try {
    const blob = await download(env, kind, url, loading)
    loading.throwIfAborted()
    source = env.document.createElement(video ? 'video' : 'img')
    if (video) {
      source.preload = 'metadata'
      source.loop = true
      source.muted = true
      source.playsInline = true
    }
    objectURL = env.URL.createObjectURL(blob)
    loading.addEventListener('abort', close, { once: true })
    await metadata(source, video, objectURL, loading)
    try {
      if (video) await source.play()
      else await source.decode()
    } catch {
      loading.throwIfAborted()
      throw Error('Could not decode the ' + kind + '. Check the file and browser codec support.')
    }
    loading.throwIfAborted()
    source.onerror = () => failed('The media decoder stopped. Try another file.')
    const canvas = env.document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw Error('Media drawing is unavailable.')
    function draw(time) {
      if (!objectURL || (video && source.readyState < 2)) return
      const width = video ? source.videoWidth : source.naturalWidth
      const height = video ? source.videoHeight : source.naturalHeight
      checkSize(width, height)
      if (video && Number.isFinite(time) && Number.isFinite(source.duration) && source.duration > 0) {
        const position = time % source.duration
        if (!source.seeking && Math.abs(source.currentTime - position) > 0.2) source.currentTime = position
      }
      const scale = Math.min(1, 960 / width, 540 / height)
      const w = Math.max(1, Math.floor(width * scale))
      const h = Math.max(1, Math.floor(height * scale))
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
      context.clearRect(0, 0, w, h)
      context.drawImage(source, 0, 0, w, h)
      return canvas
    }
    draw()
    return draw
  } catch (error) {
    close()
    loading.throwIfAborted()
    throw error
  } finally {
    clearTimeout(deadline)
  }
}
