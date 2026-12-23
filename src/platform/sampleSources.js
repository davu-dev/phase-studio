import { resolveWavetable } from '../strudel/wavetable.js'
import { orchestraLoader } from './orchestras.js'
import presets from '../strudel/dsp/presets.json' with { type: 'json' }
import { sampleVoice, onSampleEnded } from '../sampler/voice.js'
import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'
import { sha256, maxWavBytes } from './media.js'
import { shabda, speechRequest, sampleURL, mapEntries, addCredits, validateAudio, matchSelection } from '../strudel/sampleMaps.js'
import { verifyLocks, verifySelections } from '../sampler/dependencies.js'
export { sampleURL, speechRequest } from '../strudel/sampleMaps.js'
import { aliasBanks, sampleKey, checkLocks, checkPacks, selectSamples, zonePitch } from '../strudel/sampleRegistry.js'
import { bundledManifest, cdn, dirt, manifests } from '../strudel/defaultSamples.js'

const MiB = 1024 * 1024
const encoder = new TextEncoder()
// Wavetable position selects a cycle independently of pitch. Other packs
// can select different zones for the same root on a later refresh.
const choiceKey = (hit, entry) => JSON.stringify(entry.wavetable
  ? [hit.selector, hit.bank, hit.index, hit.url]
  : [hit.selector, hit.bank, hit.variant ?? hit.index, hit.rootHz, hit.targetHz, hit.url, hit.layerVelocity])

// SF2 layers form one selection, even when some of their URLs also belong
// to other velocities. Carry or invalidate the complete set together.
function selectionGroups(hits) {
  const groups = new Map()
  for (const [key, hit] of hits) {
    const group = hit.layerVelocity == null ? key :
      JSON.stringify([hit.selector, hit.bank, hit.variant ?? hit.index, hit.targetHz, hit.layerVelocity])
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push([key, hit])
  }
  return groups.values()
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
  const font = json === 'font'
  if (type && type !== 'application/octet-stream' && !(font ? ['text/javascript','application/javascript','text/plain'].includes(type) : json ? ['application/json','text/json','text/plain'].includes(type)
    : type.startsWith('audio/') || type === 'video/mp4' || type === 'application/ogg'))
    throw Error('Invalid sample response type ' + type)
  const limit = font ? 16*MiB : json ? 4*MiB : maxWavBytes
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

function decodeAudio(bytes, ctx) {
  const context = ctx ?? new OfflineAudioContext(1, 1, 44100)
  return context.decodeAudioData(bytes.slice().buffer)
}

export function sampleFolder(files, id = crypto.randomUUID()) {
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
  const reconnectedAt = new Map()
  let active, projectId, serial = 0, lastReconnect = 0
  function begin(song, { signal = new AbortController().signal, readAsset, refresh = false } = {}) {
    signal.throwIfAborted()
    if (projectId && projectId !== song.id) throw Error('Sample host belongs to a different project.')
    projectId = song.id
    const generation = ++serial
    const registry = new Map(), sources = new Map(), hits = new Map(), bytes = new Map(), buffers = new Map()
    const pinned = !refresh && song.sampleLocks
    if (pinned) checkLocks(pinned)
    const maps = new Map([...(!refresh && active ? active.sources.values() : []), ...(pinned?.sources ?? [])].map(s => [s.sourceId,s]))
    const requiredURLs = new Set(pinned?.hits?.map(h=>h.url))
    const saved = new Map([...(!refresh && active ? active.hits.values() : []), ...(pinned?.hits ?? [])].map(h => [h.url,h]))
    const loaded = new Map(), waiting = new Map()
    const rights = new Map()
    let compressed = 0, decoded = 0, requests = 0, registrations = 0, mapBytes = 0
    let currentContext, reserve
    const order = []
    const stage = {registry,sources,hits,bytes,generation}
    function record(reg) {
      const old = order.findIndex(r=>r.sourceId===reg.sourceId && r.base===reg.base && r.role===reg.role)
      if (old !== -1) order.splice(old,1)
      order.push(reg)
    }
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
        if (!allowed) throw Error('Sample permission denied for ' + origin + '. Retry from Sample library → Packs.')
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
    async function downloadFont(program) {
      if (!Number.isInteger(program) || !presets[program]) throw Error('Choose a General MIDI instrument.')
      const file = presets[program] + '.js'
      const bytes = await request('https://felixroos.github.io/webaudiofontdata/sound/' + file, 'font')
      return new File([bytes],file)
    }
    async function source(spec, expected, folder) {
      const remote = typeof spec === 'string'
      const url = remote ? sampleURL(spec) : undefined
      let map, revision, sourceId, size, mapDigest, text = null
      if (remote) {
        sourceId = url
        const cache = sources.get(url) ?? maps.get(url)
        if (cache) {
          map = cache.map
          text = cache.raw ?? null
          revision = cache.revision
          const data = encoder.encode(JSON.stringify(map))
          size = data.length
          mapDigest = await sha256(data)
          if (cache.mapDigest !== mapDigest) throw Error('Sample manifest checksum mismatch. Restore the original pack.')
        } else {
          const bundled = expected && await bundledManifest(url, expected)
          const raw = bundled ? encoder.encode(bundled) : await request(url, true)
          size = raw.length
          revision = await sha256(raw)
          try {
            text = new TextDecoder('utf-8',{ fatal:true,ignoreBOM:true }).decode(raw)
            map = JSON.parse(text.replace(/^\uFEFF/,''))
            if (text === JSON.stringify(map)) text = null
          }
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
      sources.set(sourceId, {sourceId, revision, map, mapDigest, raw:text})
      return { sourceId,revision,map,url }
    }
    async function registerSamples(spec, base, options = {}) {
      signal.throwIfAborted()
      if (++registrations > 128) throw Error('Too many sample registrations.')
      const { sourceId, revision, map, url } = await source(spec, options.expected, options.folder)
      const entries = mapEntries({sourceId,revision,map},base,options.folder)
      if (url?.startsWith(shabda) && !speechRequest(url) && url.endsWith('?strudel=1')) {
        const details = await source(url.replace('?strudel=1','?complete=1'))
        addCredits(rights,details.map)
      }
      record({sourceId,base:base||'',role:options.role ?? 'code'})
      signal.throwIfAborted()
      if (registry.size + entries.length > 16384) throw Error('Too many sample names.')
      for (const entry of entries) registry.set(entry.name,entry)
      return entries
    }
    async function setup() {
      const packs = song.samplePacks
      if (pinned?.version === 2) await verifyLocks(song)
      if (packs) checkPacks(packs)
      if (packs?.defaults) {
        for (const [path,base,expected] of manifests) {
          if (base) await registerSamples(cdn+path, cdn+base, { expected,role:'pack' })
          else {
            aliasBanks(registry, (await source(cdn+path,expected)).map)
            record({sourceId:cdn+path,base:'',role:'aliases'})
          }
        }
        await registerSamples(dirt,cdn+'Dirt-Samples/',{role:'pack'})
      }
      for (const spec of packs?.sources ?? []) await registerSamples(spec,undefined,{role:'pack'})
      for (const folder of packs?.folders ?? []) await registerSamples(folder.map,undefined,{folder,role:'pack'})
      for (const {sourceId,base,role} of song.sampleLocks?.registrations ?? []) {
        if (role !== 'code') continue
        const spec = sourceId.startsWith('inline:') ? song.sampleLocks.sources.find(s=>s.sourceId===sourceId).map : sourceId
        await registerSamples(spec,base)
      }
      verifyRegistry()
    }
    function verifyRegistry() {
      if (pinned?.version === 2) verifySelections(pinned,registry,rights)
    }
    async function load(url) {
      signal.throwIfAborted()
      const pin = saved.get(url)
      let raw
      const required = requiredURLs.has(url)
      if (required && pinned.detached?.includes(pin.digest)) throw Error('Sample offline. Relink '+pin.digest+' in Sample library → Packs.')
      if (pin) raw = (!required && active?.bytes.get(pin.digest)) || await bounded(signal, () => readAsset?.(pin.digest), 20000, 'Reading pinned sample timed out.')
      if (required && !raw) throw Error('Missing pinned audio. Relink '+pin.digest+' in Sample library → Packs.')
      if (!raw && url.startsWith('folder:')) {
        const file = files.get(url)
        if (!file) throw Error('Sample folder offline. Reconnect it in Sample library → Packs.')
        raw = new Uint8Array(await bounded(signal, () => file.arrayBuffer(), 20000, 'Reading sample timed out.'))
      }
      if (!raw) raw = await request(url)
      signal.throwIfAborted()
      if (!(raw instanceof Uint8Array)) raw = new Uint8Array(raw)
      if (!raw.length || raw.length > maxWavBytes) throw Error('Invalid sample size. Maximum 64 MiB.')
      const digest = await sha256(raw)
      if (pin && digest !== pin.digest) throw Error('Sample checksum changed. Relink the pinned audio or review a new version.')
      if (!buffers.has(digest)) {
        if (!bytes.has(digest)) compressed += raw.length
        if (compressed > 256*MiB) throw Error('Sample cache exceeds 256 MiB. Split the project.')
        validateAudio(raw)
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
      const loadIndex = i => loadSelection(entry, selector, bank, i, pitch)
      if (entry.wavetable) return resolveWavetable(entry.zones[0].urls.length, index, pitch, loadIndex)
      return loadIndex(index)
    }
    async function loadSelection(entry, selector, bank, index, pitch) {
      const choices = selectSamples(entry,selector,bank,index,pitch)
      // Stage the entire note before any of its layers can be pinned.
      for (const hit of choices) {
        if ((Number.isFinite(index) || typeof index==='string' && index.length<=128 && !/[\x00-\x1f]/.test(index))
            && index!==hit.index) hit.variant = index
        if (!loaded.has(hit.url)) loaded.set(hit.url,load(hit.url))
        Object.assign(hit, await loaded.get(hit.url), rights.get(hit.url))
        signal.throwIfAborted()
      }
      const [hit] = choices
      // An older transport may finish scheduling its decoded file, but
      // cannot put that choice back into the reconnected folder's cache.
      if ((reconnectedAt.get(hit.sourceId) ?? 0) < generation) {
        for (const choice of choices) hits.set(choiceKey(choice,entry),choice)
      }
      if (hits.size > 4096) throw Error('Too many sample choices. Split this performance.')
      // Keep loop metadata in the pinned manifest instead of duplicating
      // it in the portable hit schema. Return a separate playback copy.
      if (entry.zones[0].soundfont) {
        const layers = choices.map(choice => {
          const zone = entry.zones.find(z => z.urls.includes(choice.url))
          return { ...choice, soundfont:zone.soundfont }
        })
        return layers.length > 1 ? { ...layers[0], layers } : layers[0]
      }
      return hit
    }
    function resetLoadedSounds() {
      signal.throwIfAborted()
      registry.clear()
      sources.clear()
      hits.clear()
      rights.clear()
      order.length = 0
    }
    function snapshot({onlyNew = false} = {}) {
      const choices = new Map()
      const originals = new Map()
      let size = 0
      for (const hit of [...(!refresh && active ? active.hits.values() : []), ...(pinned?.hits ?? []), ...hits.values()]) {
        if (!matchSelection(registry,hit)) continue
        const key = choiceKey(hit,registry.get(sampleKey(hit.selector,hit.bank)))
        choices.set(key,hit)
      }
      const ids = new Set([...choices.values()].map(h=>h.digest))
      const stored = new Set(onlyNew && pinned ? pinned.hits.map(h=>h.digest) : [])
      for (const id of ids) {
        if (stored.has(id)) continue
        const raw = bytes.get(id) ?? active?.bytes.get(id)
        if (raw) {
          size += raw.length
          if (size > 256*MiB) throw Error('Pin smaller groups of samples.')
          originals.set(id,raw)
        }
      }
      return structuredClone({
        sampleLocks:{version:2, sources:[...sources.values()], registrations:order, hits:[...choices.values()],
          confirmed:(pinned?.confirmed ?? []).filter(id=>ids.has(id)),
          detached:(pinned?.detached ?? []).filter(id=>ids.has(id))},
        bytes:originals,
      })
    }
    stage.snapshot = snapshot
    function commit() {
      signal.throwIfAborted()
      if (generation < lastReconnect) throw Error('Sample folder changed. Retry with the reconnected folder.')
      if (!active || active.generation <= generation) {
        if (!refresh && active) for (const group of selectionGroups(active.hits)) {
          const additions = group.filter(([key]) => !hits.has(key))
          if (!additions.length || hits.size + additions.length > 4096) continue
          const copies = new Map()
          const available = additions.every(([,hit]) => {
            if (!matchSelection(registry,hit)) return false
            // The project already owns these bytes. Keep the selection
            // record when another velocity also uses this layer.
            if (requiredURLs.has(hit.url))
              return hit.layerVelocity != null && saved.get(hit.url).digest === hit.digest
            if (bytes.has(hit.digest)) return true
            const raw = active.bytes.get(hit.digest)
            if (!raw) return false
            copies.set(hit.digest,raw)
            return true
          })
          if (!available) continue
          const size = [...copies.values()].reduce((sum,raw) => sum + raw.length,0)
          if (compressed + size > 256*MiB) continue
          compressed += size
          for (const [key,hit] of additions) hits.set(key,hit)
          for (const [digest,raw] of copies) bytes.set(digest,raw)
        }
        active = stage
      }
    }
    function attach(ctx, reserveMemory) {
      currentContext = ctx
      reserve = reserveMemory
    }
    // Include registrations made by code, without retaining the maps or
    // copying decoded audio into the Live capture log.
    const mapSignature = () => JSON.stringify(order.map(r=>[r.sourceId,r.base,r.role,sources.get(r.sourceId).revision]))
    const loadOrc = orchestraLoader({ ask, fetch: get, signal })
    const reviewOrchestra = async text => {
      const allowed = await ask?.({ orchestra:'review', text, url:'Captured Csound orchestra', signal })
      signal.throwIfAborted()
      return allowed
    }
    // Background loads must never open a new permission prompt or defer
    // checks on local media, pinned projects or offline arrangements.
    function canWarm() {
      if (pinned || globalThis.navigator?.onLine===false || !registry.size) return false
      for (const entry of registry.values()) for (const zone of entry.zones) for (const url of zone.urls)
        if (!url.startsWith('https://') || !grants.has(new URL(url).origin) || speechRequest(url)) return false
      return true
    }
    return { generation, registry, buffers, loadOrc, reviewOrchestra, downloadFont, registerSamples, resolveSample, resetLoadedSounds, setup, commit, attach, snapshot, verifyRegistry, mapSignature, canWarm }
  }
  function snapshot(options) {
    if (!active) throw Error('Play or load samples first.')
    return active.snapshot(options)
  }
  function remember(handles) {
    for (const [url,file] of handles) files.set(url,file)
  }
  // Reopen the same per-project slots. Never swap in even one handle
  // until the entire layout and every pinned original have been checked.
  async function reconnectFolder(song, id, selected, signal) {
    const generation = serial
    const saved = song.samplePacks?.folders.find(f=>f.id===id)
    const {folder,handles} = (saved?.map._soundfont || saved?.map._wave) ? selected : sampleFolder(selected,id)
    if (!saved || saved.name!==folder.name || JSON.stringify(saved.map)!==JSON.stringify(folder.map))
      throw Error('Sample folder changed. Select the original folder with the same sounds and variant order.')
    if (projectId && projectId!==song.id) throw Error('Sample host belongs to a different project.')
    await verifyLocks(song)
    const sourceId = 'folder:'+id
    const pinned = new Set()
    for (const hit of song.sampleLocks?.hits ?? []) {
      if (hit.sourceId!==sourceId || pinned.has(hit.url)) continue
      const file = handles.get(hit.url)
      if (!file || file.size!==hit.byteLength ||
          await bounded(signal,async()=>sha256(new Uint8Array(await file.arrayBuffer())),20000,'Reading sample timed out.')!==hit.digest)
        throw Error('Sample checksum changed for '+hit.selector+':'+hit.index+'. Select the original folder.')
      pinned.add(hit.url)
    }
    signal.throwIfAborted()
    if (generation!==serial) throw Error('Playback changed. Reconnect the folder again.')
    projectId = song.id
    lastReconnect = ++serial
    reconnectedAt.set(sourceId,lastReconnect)
    // An unpinned slot may now contain a different file. The next
    // playback must read that file instead of reusing an old hit.
    if (active) for (const group of selectionGroups(active.hits)) {
      if (group.some(([,hit]) => hit.sourceId === sourceId && !pinned.has(hit.url)))
        for (const [key] of group) active.hits.delete(key)
    }
    remember(handles)
  }
  return {
    begin, snapshot,
    clear:()=>{ active = undefined },
    choices:()=>[...(active?.hits.values() ?? [])],
    stats: () => ({ generation:active?.generation, hits:active?.hits.size ?? 0, bytes:[...(active?.bytes.values() ?? [])].reduce((size,b) => size+b.length,0) }),
    list: () => [...(active?.registry.values() ?? [])],
    origins: () => [...grants],
    revoke(origin) {
      grants.delete(origin)
      if (origin === new URL(shabda).origin) speechGrants.clear()
    },
    remember, reconnectFolder,
  }
}

export function previewPack(host, song, entry, zone, index, readAsset, volume, signal, options) {
  return previewSample(async ctx => {
    const run = host.begin(song,{signal,readAsset})
    run.registry.set(entry.name,entry)
    run.attach(ctx)
    const hit = await run.resolveSample(entry.name,'',index,zonePitch(zone))
    return { hit, buffers:run.buffers }
  }, volume, signal, options)
}

export async function previewSample(loadPreview, volume, signal, { onStart, gateLimit, cache, key } = {}) {
  const ctx = liveContext(signal)
  const gain = ctx.createGain()
  let voice
  try {
    const [, sample] = await Promise.all([startTransport(ctx,signal), cache?.get(key) ?? loadPreview(ctx)])
    signal.throwIfAborted()
    const { hit, buffers } = sample
    // Keep up to eight small auditions for quick comparisons in this tab.
    // Never commit them as played samples or retain a large decoded preset.
    if (cache && !cache.has(key) && hit.frames * hit.channels * 4 <= 4 * MiB) {
      if (cache.size === 8) cache.delete(cache.keys().next().value)
      cache.set(key, sample)
    }
    voice = sampleVoice(ctx, buffers.get(hit.assetId), hit, { buffers, gateLimit,
      duration:hit.soundfont || hit.wavetable ? 1.5 : Infinity })
    voice.output.connect(gain).connect(ctx.destination)
    gain.gain.value = volume
    if (gateLimit && voice.length >= gateLimit) {
      const end = ctx.currentTime + gateLimit
      gain.gain.setValueAtTime(volume, end - .04)
      gain.gain.linearRampToValueAtTime(0, end)
    }
    onStart?.()
    await bounded(signal, () => new Promise(resolve => {
      onSampleEnded(voice,resolve)
    }))
  } finally {
    voice?.stop()
    gain.disconnect()
    releaseAudio(signal)
  }
}
