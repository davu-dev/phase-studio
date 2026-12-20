import { lockedRegistry } from '../strudel/sampleMaps.js'
import { sampleKey, selectSamples } from '../strudel/sampleRegistry.js'
import { sampleSounds } from '../sampler/instrument.js'
import { mappedVoice } from '../sampler/mapping.js'

export const controls = ['n','bank','begin','end','speed','unit','clip','cut','scut','loop','loopBegin','loopEnd',
  'attack','decay','sustain','release']

export function checkControls(value) {
  if (!value || value.version !== 1 || Object.getPrototypeOf(value) !== Object.prototype)
    throw Error('Invalid visual sample.')
  for (const [key,v] of Object.entries(value)) {
    if (key === 'version') continue
    // A multisample needs independent volume and key velocity. Gain is
    // printed together with velocity, outside the shared sample controls.
    if (key === 'gain' && Number.isFinite(v) && v >= 0 && v <= 4) continue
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

// Compare the effective voice, after pad expansion. Display names and
// sibling pads do not affect playback of the selected slice.
export function localSettings(p) {
  return JSON.stringify([p.rootHz,p.fineCents,p.trimFrames,p.mode,p.reverse,p.normalize,
    p.fadeInFrames,p.fadeOutFrames,p.adsr,p.mode==='sustain' && [p.loopFrames,p.crossfadeFrames],
    ...(p.keymap?.length ? [p.keymap] : []), ...(p.padFx ? [p.padFx] : []),
    ...(p.keepDuration ? ['keepDuration'] : [])])
}

export function sampleContext(song) {
  const registry = lockedRegistry(song)
  const assets = new Map(song?.assets?.map(a=>[a.id,a]))
  const local = new Map(sampleSounds(song?.instruments).map(p=>[p.slug,
    {...p,local:true,sampleRate:assets.get(p.assetId)?.sampleRate, ...(p.keymap?.length && { assets })}]))
  const hits = new Map(song?.sampleLocks?.hits.map(h=>[h.url,h]))
  function selected(value, identity) {
    const s = value.s ?? value.sound
    const key = sampleKey(s,value.bank)
    const entry = registry.get(key)
    if (!entry) {
      const instrument = local.get(key)
      const voice = mappedVoice(instrument, value)
      if (identity && (!voice || identity.revision || voice.assetId!==identity.assetId))
        throw Error('Sample changed. Pin the played samples in Sample library → Packs and play again.')
      if (identity && identity.settings!==localSettings(instrument))
        throw Error('Sample settings changed. Restore the played settings or play again before converting.')
      return voice
    }
    const choices = selectSamples(entry,s,value.bank,value.n,value)
    const [choice] = choices
    // The primary asset alone is insufficient for an offline SF2 note.
    const hit = choices.every(layer => hits.has(layer.url)) ? hits.get(choice.url) : undefined
    if (identity && (!hit || hit.digest!==identity.assetId ||
        ['revision','bank','selector','index','rootHz'].some(k=>choice[k]!==identity[k])))
      throw Error('Played sample changed or unpinned. Pin the played version before converting.')
    return {...choice,entry,assetId:hit?.digest,frames:hit?.frames,sampleRate:hit?.sampleRate}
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
