import { lockedRegistry } from '../strudel/sampleMaps.js'
import { sampleKey, selectSample } from '../strudel/sampleRegistry.js'

export const controls = ['n','bank','begin','end','speed','unit','clip','cut','scut','loop','loopBegin','loopEnd',
  'attack','decay','sustain','release']

export function checkControls(value) {
  if (!value || value.version !== 1 || Object.getPrototypeOf(value) !== Object.prototype)
    throw Error('Invalid visual sample.')
  for (const [key,v] of Object.entries(value)) {
    if (key === 'version') continue
    if (controls.includes(key)) {
      if (key==='bank' || key==='unit' || (['n','cut','scut'].includes(key) && typeof v==='string')) {
        if (typeof v==='string' && /^[A-Za-z0-9][\w-]{0,95}$/.test(v)) continue
      } else if (Number.isFinite(v)) continue
    }
    throw Error('Unsupported sample control “'+key+'”.')
  }
  return value
}

export function sampleControls(value, measured = false) {
  const sample = {version:1}
  for (const key of controls) if (value[key] != null)
    sample[key] = measured && key==='clip' ? 1 : value[key]
  return checkControls(sample)
}

export function controlText(sample) {
  if (!sample) return ''
  checkControls(sample)
  return controls.filter(k=>k in sample).map(k=>'.'+k+'('+JSON.stringify(sample[k])+')').join('')
}

export function sampleContext(song) {
  const registry = lockedRegistry(song)
  const local = new Map()
  for (const p of song?.instruments ?? []) for (const sound of [p,...(p.zones ?? [])])
    local.set(sound.slug,sound.assetId)
  const hits = new Map(song?.sampleLocks?.hits.map(h=>[h.url,h]))
  function selected(value, identity) {
    const s = value.s ?? value.sound
    const key = sampleKey(s,value.bank)
    const entry = registry.get(key)
    if (!entry) {
      const assetId = local.get(key)
      if (identity && (!assetId || identity.revision || assetId!==identity.assetId))
        throw Error('Sample changed. Pin the played samples in Samples → Packs and play again.')
      return assetId && {assetId,local:true}
    }
    const choice = selectSample(entry,s,value.bank,value.n,value)
    const hit = hits.get(choice.url)
    if (identity && (!hit || hit.digest!==identity.assetId ||
        ['revision','bank','selector','index','rootHz'].some(k=>choice[k]!==identity[k])))
      throw Error('Played sample changed or unpinned. Pin the played version before converting.')
    return {...choice,entry,assetId:hit?.digest}
  }
  return {registry,local,selected}
}

export function packOptions(registry) {
  const names = new Set(), banks = new Set()
  for (const {name,original} of registry.values()) {
    if (/^[a-z][a-z0-9_]{0,95}$/.test(name)) names.add(name)
    const pair = /^([a-z0-9][\w-]{0,95})_([a-z][a-z0-9]{0,95})$/i.exec(original ?? name)
    if (pair && sampleKey(pair[2],pair[1]) === name) {
      banks.add(pair[1])
      names.add(pair[2].toLowerCase())
    }
  }
  return { names:[...names], banks:[...banks] }
}
