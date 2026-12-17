import { sampleVoice } from '../sampler/voice.js'
import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { sha256, maxWavBytes, checkSpace } from './media.js'
import { aliasBanks, sampleKey, checkLocks, checkPacks, sampleEntries, selectSample } from '../strudel/sampleRegistry.js'
import { cdn, dirt, manifests } from '../strudel/defaultSamples.js'

const MiB = 1024 * 1024
const encoder = new TextEncoder()
const shabda = 'https://shabda.ndre.gr/'
const licenses = new Map([
  [cdn+'piano.json', ['Alexander Holm · Salamander Grand Piano V3', 'CC BY 3.0']],
  [cdn+'vcsl.json', ['Versilian Community Sample Library', 'CC0']],
  [cdn+'mridangam.json', ['Arthur Carabott · Harishankar V Menon', 'CC BY-SA 4.0']],
  [cdn+'uzu-drumkit.json', ['Uzu drumkit', 'Unlicense']],
])
const unknown = 'Redistribution unverified'
// Use the same decoded route for the disclosure and for deciding if a
// separate per-phrase approval is needed, including escaped path segments.
export function speechRequest(url) {
  const target = new URL(url)
  return target.origin === new URL(shabda).origin &&
    /^\/+speech(?:\/|$)/i.test(decodeURIComponent(target.pathname))
}

function pathCheck(value) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 4096 ||
      /[\\\x00-\x1f]|^\/\/|%(?:2f|5c|25|00)/i.test(value) ||
      /(^|\/)\.\.(\/|$)/.test(value.split('?')[0].replace(/%2e/ig,'.')))
    throw Error('Invalid or unsafe sample path.')
}

function address(value, base) {
  pathCheck(value)
  const url = new URL(value.replaceAll('#','%23'), base)
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || url.href.length > 4096 ||
      [...url.searchParams.keys()].some(k => /token|signature|password|secret|(^|_)key$|authorization/i.test(k)))
    throw Error('Use a public HTTPS sample URL or a loopback server, without credentials.')
  return url.href
}

export function sampleURL(spec, asBase = false, parent) {
  pathCheck(spec)
  if (spec.startsWith('bubo:')) spec = 'github:Bubobubobubobubo/dough-' + spec.slice(5)
  if (spec.startsWith('github:')) {
    const [owner, repo='samples', branch='main', ...folder] = spec.slice(7).replace(/\/$/,'').split('/')
    const parts = [owner, repo, branch, ...folder]
    if (parts.some(part => !part || part === '.' || /[?#]/.test(part))) throw Error('Invalid GitHub sample path.')
    return address('https://raw.githubusercontent.com/' + parts.join('/') + '/' + (asBase ? '' : 'strudel.json'))
  }
  if (spec === 'local:') return 'http://localhost:5432/'
  if (spec.startsWith('shabda:')) {
    if (/[?#/]/.test(spec) || spec.length === 7) throw Error('Invalid Shabda search.')
    return address(shabda + spec.slice(7) + '.json?strudel=1')
  }
  if (spec.startsWith('shabda/speech')) {
    const match = /^shabda\/speech(?:\/([\w-]+)\/([fm]))?:([^/?#]+)$/.exec(spec)
    if (!match) throw Error('Use shabda/speech:words or shabda/speech/fr-FR/m:words.')
    return address(shabda + 'speech/' + match[3] + '.json?gender=' + (match[2] || 'f') +
      '&language=' + (match[1] || 'en-GB') + '&strudel=1')
  }
  return address(spec, parent)
}

async function bounded(signal, task, ms, reason) {
  signal.throwIfAborted()
  const control = new AbortController()
  const abort = () => control.abort(signal.reason)
  signal.addEventListener('abort', abort, { once:true })
  const timeout = ms && setTimeout(() => control.abort(Error(reason)), ms)
  try {
    const stopped = new Promise((_, reject) =>
      control.signal.addEventListener('abort', () => reject(control.signal.reason), { once:true }))
    return await Promise.race([stopped, task(control.signal)])
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

async function readResponse(response, url, json) {
  if (response.redirected || response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400) ||
      (response.url && response.url !== url)) throw Error('Sample redirect refused. Use the final address.')
  if (!response.ok || response.type === 'opaque' || !response.body) throw Error('Sample request failed (HTTP ' + response.status + ').')
  const type = response.headers.get('content-type')?.split(';')[0].toLowerCase()
  if (type && type !== 'application/octet-stream' && !(json ? ['application/json','text/json','text/plain'].includes(type)
    : type.startsWith('audio/') || type === 'video/mp4' || type === 'application/ogg'))
    throw Error('Invalid sample response type ' + type)
  const limit = json ? 4*MiB : maxWavBytes
  const large = () => Error('Sample response exceeds ' + limit / MiB + ' MiB.')
  if (Number(response.headers.get('content-length')) > limit) throw large()
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.length
    if (length > limit) {
      reader.cancel().catch(() => {})
      throw large()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk,offset)
    offset += chunk.length
  }
  return bytes
}

function validateAudio(bytes) {
  const tag = String.fromCharCode(...bytes.subarray(0,12))
  if (!/^(RIFF....WAVE|FORM....AIF[FC]|ID3|OggS|fLaC|caff|....ftyp|\.snd|\x1aE\xdf\xa3)/s.test(tag) &&
      !(bytes[0] === 255 && (bytes[1]&224) === 224))
    throw Error('Unrecognized sample audio format.')
}

function decodeAudio(bytes, ctx) {
  const context = ctx ?? new OfflineAudioContext(1, 1, 44100)
  return context.decodeAudioData(bytes.slice().buffer)
}

export function sampleFolder(files) {
  const id = crypto.randomUUID()
  const map = Object.create(null), handles = new Map()
  let name
  for (const file of [...files].sort((a,b) => a.name.localeCompare(b.name))) {
    if (!/\.(wav|mp3|ogg|opus|webm|flac|aiff?|m4a|aac)$/i.test(file.name)) continue
    const parts = file.webkitRelativePath.split('/')
    if (parts.length < 2 || file.size > maxWavBytes || handles.size >= 16384) throw Error('Use a folder of up to 16,384 sounds, 64 MiB per file.')
    name ??= parts[0]
    const path = 'folder:' + id + '/' + handles.size
    handles.set(path,file)
    ;(map[parts.at(-2)] ??= []).push(path)
  }
  if (!name) throw Error('No supported audio files in this folder.')
  return { folder:{ id, name, map:{...map} }, handles }
}

// One host per project, runtime only. Each evaluation stages its own registry,
// loaded assets and decoded buffers. Keep only successful snapshots after Stop.
export function createSampleHost({ ask, fetch: get = globalThis.fetch, decode = decodeAudio, progress } = {}) {
  const grants = new Set(), speechGrants = new Set(), files = new Map()
  let active, projectId, serial = 0
  function begin(song, { signal = new AbortController().signal, readAsset } = {}) {
    signal.throwIfAborted()
    if (projectId && projectId !== song.id) throw Error('Sample host belongs to a different project.')
    projectId = song.id
    const generation = ++serial
    const registry = new Map(), sources = new Map(), hits = new Map(), bytes = new Map(), buffers = new Map()
    const pinned = song.sampleLocks
    if (pinned) checkLocks(pinned)
    const maps = new Map([...(active?.sources.values() ?? []), ...(pinned?.sources ?? [])].map(s => [s.sourceId,s]))
    const saved = new Map([...(active?.hits.values() ?? []), ...(pinned?.hits ?? [])].map(h => [h.url,h]))
    const loaded = new Map(), waiting = new Map()
    const rights = new Map()
    let compressed = 0, decoded = 0, requests = 0, registrations = 0, mapBytes = 0
    let currentContext, reserve
    const stage = { registry,sources,hits,bytes,generation }
    let concurrent = 0
    async function request(url, json) {
      signal.throwIfAborted()
      if (concurrent >= 4) throw Error('Limit concurrent sample downloads to four.')
      concurrent++
      try {
        return await download(url,json)
      } finally {
        concurrent--
        if (!concurrent && !signal.aborted) progress?.('')
      }
    }
    async function download(url, json) {
      const { origin } = new URL(url)
      const speech = speechRequest(url)
      const permission = speech ? url : origin
      if (!grants.has(origin) || (speech && !speechGrants.has(url))) {
        if (!waiting.has(permission)) {
          const answer = bounded(signal, () => ask?.({ origin, url, signal }))
          waiting.set(permission, answer.finally(() => waiting.delete(permission)))
        }
        const allowed = await waiting.get(permission)
        signal.throwIfAborted()
        if (!allowed) throw Error('Sample permission denied for ' + origin + '. Retry from Samples → Packs.')
        grants.add(origin)
        if (speech) speechGrants.add(url)
      }
      if (++requests > 4096) throw Error('Too many sample requests in one performance.')
      progress?.('Loading ' + url, signal)
      return bounded(signal, async abort => {
        let response
        try {
          response = await get(url, { signal:abort, redirect:'error', mode:'cors', credentials:'omit',
            referrerPolicy:'no-referrer', cache:'no-store' })
        } catch {
          abort.throwIfAborted()
          throw Error('Sample offline or blocked by CORS or redirect at ' + origin + '. Check permissions and retry.')
        }
        try {
          abort.throwIfAborted()
          return await readResponse(response, url, json)
        } catch (cause) {
          // Header/redirect rejection precedes obtaining a reader. A large
          // or never-ending response still needs to release its connection.
          if (!response.body?.locked) response.body?.cancel().catch(() => {})
          throw cause
        }
      }, 20000, 'Sample request timed out at ' + origin)
    }
    async function source(spec, expected, folder) {
      const remote = typeof spec === 'string'
      const url = remote ? sampleURL(spec) : undefined
      let map, revision, sourceId, size, mapDigest
      if (remote) {
        sourceId = url
        const cache = sources.get(url) ?? maps.get(url)
        if (cache) {
          map = cache.map
          revision = cache.revision
          const data = encoder.encode(JSON.stringify(map))
          size = data.length
          mapDigest = await sha256(data)
          if (cache.mapDigest !== mapDigest) throw Error('Sample manifest checksum mismatch. Restore the original pack.')
        } else {
          const raw = await request(url, true)
          size = raw.length
          revision = await sha256(raw)
          try { map = JSON.parse(new TextDecoder('utf-8',{ fatal:true }).decode(raw)) }
          catch { throw Error('Invalid JSON sample manifest from ' + new URL(url).origin) }
          mapDigest = await sha256(encoder.encode(JSON.stringify(map)))
        }
        if (expected && revision !== expected) throw Error('Default Strudel manifest changed. Review its digest before loading.')
      } else {
        map = structuredClone(spec)
        const data = encoder.encode(JSON.stringify(map))
        size = data.length
        revision = mapDigest = await sha256(data)
        sourceId = folder ? 'folder:' + folder.id : 'inline:' + revision
      }
      signal.throwIfAborted()
      if (!sources.has(sourceId)) mapBytes += size
      if (size > 4*MiB || mapBytes > 12*MiB || sources.size >= 256) throw Error('Sample maps exceed the project limit.')
      sources.set(sourceId, {sourceId, revision, map, mapDigest})
      return { sourceId,revision,map,url }
    }
    async function registerSamples(spec, base, options = {}) {
      signal.throwIfAborted()
      if (++registrations > 128) throw Error('Too many sample registrations.')
      const { sourceId, revision, map, url } = await source(spec, options.expected, options.folder)
      const parent = url ? new URL('.',url).href : undefined
      const root = base || map?._base
      const directory = root ? sampleURL(root, true, parent) : parent
      const [attribution, license] = licenses.get(sourceId) ?? [options.folder?.name ??
        (url || directory || 'Inline sample map'), options.folder ? 'Local file' : unknown]
      const entries = sampleEntries(map, (path, override) => {
        if (options.folder) return path
        return address(path, override ? sampleURL(override,true,directory) : directory)
      }, { sourceId, revision, license, attribution })
      if (url?.startsWith(shabda) && !speechRequest(url) && url.endsWith('?strudel=1')) {
        const details = await source(url.replace('?strudel=1','?complete=1'))
        if (!Array.isArray(details.map)) throw Error('Invalid Shabda credits.')
        for (const row of details.map) {
          if (row.url && row.author && row.licensename) rights.set(address(row.url,shabda),{
            attribution: row.author + ' · ' + row.original_url, license: String(row.licensename),
          })
        }
      }
      signal.throwIfAborted()
      if (registry.size + entries.length > 16384) throw Error('Too many sample names.')
      for (const entry of entries) registry.set(entry.name,entry)
      return entries
    }
    async function setup() {
      const packs = song.samplePacks
      if (!packs) return
      checkPacks(packs)
      if (packs.defaults) {
        for (const [path,base,expected] of manifests) {
          if (base) await registerSamples(cdn+path, cdn+base, { expected })
          else aliasBanks(registry, (await source(cdn+path,expected)).map)
        }
        await registerSamples(dirt,cdn+'Dirt-Samples/')
      }
      for (const spec of packs.sources) await registerSamples(spec)
      for (const folder of packs.folders) await registerSamples(folder.map,undefined,{folder})
    }
    async function load(url) {
      signal.throwIfAborted()
      const pin = saved.get(url)
      let raw
      if (pin) raw = active?.bytes.get(pin.digest) ?? await bounded(signal, () => readAsset?.(pin.digest), 20000, 'Reading pinned sample timed out.')
      if (!raw && url.startsWith('folder:')) {
        const file = files.get(url)
        if (!file) throw Error('Sample folder offline. Reconnect it in Samples → Packs.')
        raw = new Uint8Array(await bounded(signal, () => file.arrayBuffer(), 20000, 'Reading sample timed out.'))
      }
      if (!raw) raw = await request(url)
      signal.throwIfAborted()
      if (!(raw instanceof Uint8Array)) raw = new Uint8Array(raw)
      if (!raw.length || raw.length > maxWavBytes) throw Error('Invalid sample size. Maximum 64 MiB.')
      const digest = await sha256(raw)
      if (pin && digest !== pin.digest) throw Error('Sample checksum changed. Relink the pinned audio or review a new version.')
      if (!bytes.has(digest)) {
        compressed += raw.length
        if (compressed > 256*MiB) throw Error('Sample cache exceeds 256 MiB. Split the project.')
        validateAudio(raw)
        await bounded(signal, () => checkSpace(compressed), 5000, 'Sample quota check timed out.')
        signal.throwIfAborted()
        const buffer = await bounded(signal, () => decode(raw,currentContext), 15000, 'Sample decode timed out.')
        signal.throwIfAborted()
        const size = buffer.length * buffer.numberOfChannels * 4
        if (!size || size > 128*MiB || (decoded += size) > 512*MiB) throw Error('Decoded samples exceed 128 MiB per file or 512 MiB total.')
        for (let i=0; i<buffer.numberOfChannels; i++)
          if (!buffer.getChannelData(i).every(Number.isFinite)) throw Error('Sample contains invalid amplitudes.')
        reserve?.(buffer.length,buffer.numberOfChannels)
        bytes.set(digest,raw)
        buffers.set(digest,buffer)
      }
      const { length:frames, numberOfChannels:channels, sampleRate } = buffers.get(digest)
      return { digest, assetId:digest, byteLength:raw.length, frames, channels, sampleRate }
    }
    async function resolveSample(selector, bank, index, pitch) {
      signal.throwIfAborted()
      const entry = registry.get(sampleKey(selector,bank))
      if (!entry) return
      const hit = selectSample(entry,selector,bank,index,pitch)
      if (!loaded.has(hit.url)) loaded.set(hit.url,load(hit.url))
      Object.assign(hit, await loaded.get(hit.url), rights.get(hit.url))
      signal.throwIfAborted()
      hits.set(JSON.stringify([hit.selector,hit.bank,hit.index,hit.rootHz]),hit)
      if (hits.size > 4096) throw Error('Too many sample choices. Split this performance.')
      return hit
    }
    function resetLoadedSounds() {
      signal.throwIfAborted()
      registry.clear()
      sources.clear()
      hits.clear()
      rights.clear()
    }
    function commit() {
      signal.throwIfAborted()
      if (!active || active.generation <= generation) active = stage
    }
    function attach(ctx, reserveMemory) {
      currentContext = ctx
      reserve = reserveMemory
    }
    return { generation, registry, buffers, registerSamples, resolveSample, resetLoadedSounds, setup, commit, attach }
  }
  function snapshot() {
    const sources = [...(active?.sources.values() ?? [])], hits = [...(active?.hits.values() ?? [])]
    return structuredClone({ sampleLocks:{ version:1,sources,hits }, bytes:active?.bytes ?? new Map() })
  }
  return {
    begin, snapshot,
    stats: () => ({ bytes:[...(active?.bytes.values() ?? [])].reduce((size,b) => size+b.length,0) }),
    list: () => [...(active?.registry.values() ?? [])],
    origins: () => [...grants],
    revoke(origin) {
      grants.delete(origin)
      if (origin === new URL(shabda).origin) speechGrants.clear()
    },
    remember: handles => { for (const [url,file] of handles) files.set(url,file) },
  }
}

export async function previewPack(host, song, entry, zone, index, readAsset, volume, signal) {
  const ctx = liveContext(signal)
  const gain = ctx.createGain()
  let voice
  try {
    const run = host.begin(song,{signal,readAsset})
    run.registry.set(entry.name,entry)
    run.attach(ctx)
    const [hit] = await Promise.all([run.resolveSample(entry.name,'',index,zone.root), startTransport(ctx,signal)])
    signal.throwIfAborted()
    voice = sampleVoice(ctx, run.buffers.get(hit.assetId), hit, {})
    voice.output.connect(gain).connect(ctx.destination)
    gain.gain.value = volume
    await bounded(signal, () => new Promise(resolve => {
      voice.source.onended = resolve
    }))
  } finally {
    voice?.stop()
    gain.disconnect()
    releaseAudio(signal)
  }
}
