import { sha256, verifyWav } from '../platform/media.js'
import { sampleReferences } from '../strudel/sampleReferences.js'
import { sampleContext } from '../visual/sample.js'
import { cdn, manifests, dirt } from '../strudel/defaultSamples.js'
import { lockedRegistry, matchSelection, sampleURL, validateAudio } from '../strudel/sampleMaps.js'
import { checkLocks, sampleKey, selectSamples } from '../strudel/sampleRegistry.js'

const encoder = new TextEncoder()
const hash = text => sha256(encoder.encode(text))

export async function verifyLocks(song) {
  const locks = song.sampleLocks
  if (!locks) return
  checkLocks(locks)
  if (locks.version !== 2) throw Error('Re-pin legacy sample maps in Sample library → Packs.')
  let total = 0
  for (const {map,raw,sourceId,mapDigest,revision} of locks.sources) {
    const text = JSON.stringify(map)
    const size = encoder.encode(raw ?? text).length
    if (size > 4194304 || (total += size) > 12582912) throw Error('Sample maps exceed the project limit.')
    if (await hash(text) !== mapDigest || (raw == null ? mapDigest !== revision :
      await hash(raw) !== revision || JSON.stringify(JSON.parse(raw.replace(/^\uFEFF/,''))) !== text) ||
      (sourceId.startsWith('inline:') && sourceId !== 'inline:'+mapDigest))
      throw Error('Sample manifest checksum mismatch. Restore the original pack.')
  }
  const packs = song.samplePacks
  const allowed = new Map(packs?.sources.map(s=>[sampleURL(s),'']))
  for (const f of packs?.folders ?? []) allowed.set('folder:'+f.id,'')
  if (packs?.defaults) {
    for (const [path,dir] of manifests) allowed.set(cdn+path,dir ? cdn+dir : '')
    allowed.set('inline:'+await hash(JSON.stringify(dirt)),cdn+'Dirt-Samples/')
  }
  for (const {role,sourceId,base} of locks.registrations) {
    if (role !== 'code' && allowed.get(sourceId)!==base)
      throw Error('Pinned sample registration is missing its source or base.')
  }
  const rights = new Map()
  verifySelections(locks,lockedRegistry(song,rights),rights)
}

// The effective registry can include additional maps loaded in this session.
// Validate it after registration, before replacing a working project or graph.
export function verifySelections(locks, registry, rights) {
  const layers = new Map()
  for (const hit of locks.hits) {
    const entry = rights.get(hit.url) ?? registry.get(sampleKey(hit.selector,hit.bank))
    if (!matchSelection(registry,hit) || hit.license !== entry.license || hit.attribution !== entry.attribution)
      throw Error('Pinned '+sampleKey(hit.selector,hit.bank)+' would change. Check the source, variant, root and credits.')
    if (hit.layerVelocity != null) {
      const key = JSON.stringify([hit.selector,hit.bank,hit.variant ?? hit.index,hit.targetHz,hit.layerVelocity])
      if (!layers.has(key)) {
        const choices = selectSamples(entry,hit.selector,hit.bank,hit.variant ?? hit.index,
          { freq:hit.targetHz, velocity:hit.layerVelocity / 127 })
        layers.set(key, new Set(choices.map(choice => choice.url)))
      }
      layers.get(key).delete(hit.url)
    }
  }
  for (const missing of layers.values())
    if (missing.size) throw Error('Incomplete SF2 layers. Pin all the samples for this note again.')
}

// A license string from an imported document is not evidence of permission.
// Automatic eligibility is limited to a known map revision AND its real base.
export function eligible(hit, locks) {
  if (hit.license === 'Local file' || hit.license === 'Redistribution unverified')
    return locks.confirmed.includes(hit.digest)
  return ['CC BY 3.0','CC0','CC BY-SA 4.0','Unlicense'].includes(hit.license) &&
    manifests.some(([path,dir,revision]) => hit.sourceId === cdn+path &&
      hit.revision === revision && hit.url.startsWith(cdn+dir))
}

export function sampleDependencies(song, range) {
  const locks = song.sampleLocks
  const hits = locks?.hits ?? []
  const included = new Set(), external = new Set(), missing = new Set(locks?.detached)
  const attributions = new Set(), excluded = new Set()
  for (const hit of hits) {
    attributions.add(hit.attribution+' · '+hit.license)
    if (locks.version !== 2 || !eligible(hit,locks) || missing.has(hit.digest)) excluded.add(hit.digest)
  }
  for (const hit of hits) {
    if (excluded.has(hit.digest)) external.add(hit.sourceId)
    else included.add(hit.digest)
  }
  const registered = new Set(locks?.registrations?.map(s=>s.sourceId))
  const packs = song.samplePacks
  if (packs?.defaults && !registered.has(cdn+manifests[0][0])) external.add('Strudel defaults')
  for (const spec of packs?.sources ?? []) {
    try { if (!registered.has(sampleURL(spec))) external.add(spec) }
    catch { external.add(spec) }
  }
  for (const folder of packs?.folders ?? []) if (!registered.has('folder:'+folder.id)) external.add(folder.name)
  if (locks && !hits.length) external.add('No audio pinned')
  const context = sampleContext(song)
  for (const p of song.patterns ?? []) {
    if (range && song.mode === 'arrange' &&
      !song.clips.some(c=>c.patternId===p.id && c.start<range.end && c.start+c.length>range.start)) continue
    let choices
    if (p.kind==='code') {
      if (/\b(speak|speech|speechSynthesis)\s*[.(]/.test(p.source)) external.add(p.name+' · uncaptured speech')
      if (/\bsamples\s*\(/.test(p.source) && !hits.length) external.add(p.name+' · unpinned code samples')
      if (!context.registry.size) continue
      const refs = sampleReferences(p.source,locks,context.registry)
      choices = refs.values
      if (refs.uncertain) external.add(p.name+' · cannot verify dynamic sample choices')
    } else choices = p.phrase.events.map(e=>({...e.sample,s:e.sound,note:e.midi}))
    for (const value of choices) {
      try {
        const hit = context.selected(value)
        if (hit && !hit.assetId) external.add(sampleKey(hit.selector,hit.bank)+':'+hit.index+' · unpinned variant')
      } catch {
        external.add(p.name+' · cannot verify sample pitch')
      }
    }
  }
  return {included:[...included], external:[...external], missing:[...missing], attributions:[...attributions]}
}

export function usesPacks(song) {
  return !!(song.sampleLocks || song.samplePacks?.defaults || song.samplePacks?.sources.length ||
    song.samplePacks?.folders.length || song.patterns.some(p=>p.kind==='code' && /\b(samples|speak|speech|speechSynthesis)\s*[.(]/.test(p.source)))
}

// One immutable content store. Keep WAV metadata authoritative when the same
// original is also referenced by a browser-decoded pack hit.
export function originals(song) {
  const refs = new Map(song?.assets?.map(a=>[a.id,a]))
  for (const {digest:id,byteLength,selector:name} of song?.sampleLocks?.hits ?? []) {
    if (refs.has(id) && refs.get(id).byteLength !== byteLength) throw Error('Conflicting sample byte lengths.')
    if (!refs.has(id)) refs.set(id,{id,byteLength,name,format:'sample'})
  }
  for (const id of song?.sampleLocks?.detached ?? []) refs.delete(id)
  return refs
}

export const materialize = async bytes => bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes

export async function verifyOriginal(asset, bytes) {
  if (asset.format === 'wav') return verifyWav(asset,bytes)
  if (!bytes) throw Error('Missing '+asset.name+'. Relink the original file in Sample library → Packs.')
  if (asset.byteLength !== bytes.length || await sha256(bytes) !== asset.id)
    throw Error('Sample checksum does not match. Relink the original file.')
  validateAudio(bytes)
}

export async function relink(song, id, bytes) {
  const locks = song.sampleLocks
  const hit = locks.hits.find(h=>h.digest===id)
  if (!hit) throw Error('Missing sample reference.')
  await verifyOriginal(song.assets.find(a=>a.id===id) ?? {id,byteLength:hit.byteLength}, bytes)
  return { type:'sampleLocks', targetId:song.id, relinkId:id,
    payload:{...locks, detached:locks.detached.filter(d=>d!==id)} }
}
