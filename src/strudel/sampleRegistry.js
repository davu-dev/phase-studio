// A descriptor owns URLs and pitch zones, never host handles or audio.
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const string = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\x00-\x1f]/.test(value)
const object = value => value && Object.getPrototypeOf(value) === Object.prototype
const shape = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k))

export const sampleKey = (name, bank) =>
  String(bank && name ? bank + '_' + name : name).toLowerCase().replace(/\s+/g, '_')

function midi(note) {
  if (Number.isFinite(note)) return note
  const match = /^([a-gA-G])([#bsf]*)(-?\d+)?$/.exec(note)
  if (!match) throw Error('Invalid sample note ' + note)
  const offset = [...match[2]].reduce((n, a) => n + ('#s'.includes(a) ? 1 : -1), 0)
  return (Number(match[3] ?? 3) + 1) * 12 + 'c d ef g a b'.indexOf(match[1].toLowerCase()) + offset
}
const hz = n => 440 * 2 ** ((n-69)/12)

function validRegion(region, layered) {
  const base = ['low','high','root','start','end']
  if (shape(region,base)) return true
  return layered && shape(region,[...base,'velocityLow','velocityHigh','gain','pan']) &&
    Number.isInteger(region.velocityLow) && Number.isInteger(region.velocityHigh) &&
    region.velocityLow >= 0 && region.velocityLow <= region.velocityHigh && region.velocityHigh <= 127 &&
    region.gain >= 0 && region.gain <= 1 && Math.abs(region.pan) <= 1
}

export function zonePitch(zone) {
  const region = zone.soundfont
  if (region?.velocityLow == null) return zone.root
  return { note:zone.root, velocity:Math.max(region.velocityLow,Math.min(90,region.velocityHigh))/127 }
}

export function sampleEntries(map, resolve, meta) {
  if (!object(map)) throw Error('Expected a Strudel sample map.')
  const font = map._soundfont
  const layered = font?.layered === true
  if (font && (!hash(font.digest) || !object(font.zones) ||
      meta && !meta.sourceId?.startsWith('folder:'))) throw Error('Invalid local SoundFont map.')
  let count = 0
  const entries = []
  for (const [name, spec] of Object.entries(map)) {
    if (name.startsWith('_')) continue
    if (!string(name) || !name.trim() || name.length > 256) throw Error('Invalid sample name.')
    const zones = []
    const add = (value, note) => {
      const paths = Array.isArray(value) ? value : [value]
      const root = note == null ? 36 : midi(layered ? note.replace(/:\d+$/, '') : note)
      count += paths.length
      if (!paths.length || !paths.every(string) || !Number.isFinite(root) || Math.abs(root) > 256)
        throw Error('Invalid sample map for ' + name)
      if (count > 16384) throw Error('Sample map exceeds 16,384 paths.')
      const zone = { note, root, urls: paths.map(path => resolve(path, spec._base)) }
      if (font) {
        const region = font.zones[note]
        if (!validRegion(region,layered) || !Object.values(region).every(Number.isFinite) ||
            region.low < 0 || region.low > root || region.high < root || region.high > 127 ||
            Math.abs(region.root) > 256 || region.start < 0 || region.start > region.end || region.end > 600 ||
            paths.length !== 1) throw Error('Invalid SoundFont zone.')
        zone.soundfont = region
      }
      zones.push(zone)
    }
    if (object(spec)) {
      for (const [note, value] of Object.entries(spec)) if (!note.startsWith('_')) add(value, note)
    } else add(spec)
    if (!zones.length) throw Error('Missing sample zones for ' + name)
    const wavetable = map._wave?.kind === 'table' && meta?.sourceId?.startsWith('folder:')
    entries.push({ ...meta, ...(layered && { layered }), ...(wavetable && { wavetable:true }), name: sampleKey(name), original:name, zones })
  }
  if (!entries.length) throw Error('Sample map contains no sounds.')
  return entries
}

export function aliasBanks(registry, map) {
  if (!object(map)) throw Error('Invalid bank aliases.')
  const lookup = new Map(Object.entries(map).map(([name,value]) => [sampleKey(name), [value].flat()]))
  const aliases = []
  for (const [name, entry] of registry) {
    const [bank, sound] = name.split('_')
    if (!sound) continue
    for (const alias of lookup.get(bank) ?? []) {
      if (!string(alias) || aliases.length >= 16384) throw Error('Invalid bank aliases.')
      aliases.push({ ...entry, name: sampleKey(sound, alias), original:alias+'_'+sound })
    }
  }
  for (const entry of aliases) registry.set(entry.name, entry)
}

export function selectSamples(entry, selector, bank, n, pitch = {}) {
  const { freq, note } = typeof pitch === 'object' ? pitch : { note: pitch }
  const font = entry.zones[0].soundfont
  const target = typeof freq === 'number' ? 69 + 12*Math.log2(freq/440) : midi(note ?? (font ? 48 : 36))
  if (!Number.isFinite(target) || Math.abs(target) > 256) throw Error('Invalid sample pitch.')
  const inRange = ({soundfont:z}) => z.low <= target + 1e-8 && target < z.high + 1 - 1e-8
  let selected, layerVelocity
  if (entry.layered) {
    layerVelocity = pitch.velocity == null ? 90 : Math.round(127 * Math.min(1, Math.max(0, +pitch.velocity)))
    selected = entry.zones.filter(zone => inRange(zone) &&
      (zone.soundfont.velocityLow ?? 0) <= layerVelocity && layerVelocity <= (zone.soundfont.velocityHigh ?? 127))
    if (selected.length > 64) throw Error('SF2 exceeds 64 simultaneous layers for this note.')
    if (!selected.length) throw Error('No SoundFont zone for this pitch and velocity.')
  } else {
    const nearest = font ? entry.zones.find(inRange)
      : entry.zones.reduce((a,b) => Math.abs(a.root-target) <= Math.abs(b.root-target) ? a : b)
    if (!nearest) throw Error('No SoundFont zone for this pitch.')
    selected = [nearest]
  }
  return selected.map(zone => {
    const size = zone.urls.length
    const index = ((Number.isFinite(+n) ? Math.round(+n) : 0) % size + size) % size
    return {
      selector: sampleKey(selector), bank: bank ? sampleKey(bank) : '', index, rootHz: hz(zone.soundfont?.root ?? zone.root),
      targetHz: hz(target), url: zone.urls[index], sourceId: entry.sourceId, revision: entry.revision,
      license: entry.license, attribution: entry.attribution, ...(entry.layered && { layerVelocity }),
    }
  })
}

export function selectSample(...args) {
  return selectSamples(...args)[0]
}

export function checkPacks(packs) {
  if (!shape(packs, ['version','defaults','sources','folders']) || packs.version !== 1 ||
      typeof packs.defaults !== 'boolean' || !Array.isArray(packs.sources) || packs.sources.length > 64 ||
      !packs.sources.every(string) || !Array.isArray(packs.folders) || packs.folders.length > 32)
    throw Error('Invalid sample packs.')
  for (const folder of packs.folders) {
    if (!shape(folder,['id','name','map']) || !/^[a-f0-9-]{36}$/.test(folder.id) || !string(folder.name))
      throw Error('Invalid sample folder.')
    sampleEntries(folder.map, path => {
      if (!path.startsWith('folder:' + folder.id + '/') || !/^folder:[\da-f-]+\/\d+$/.test(path))
        throw Error('Invalid folder reference.')
    })
  }
}

export function checkLocks(locks) {
  const fail = () => { throw Error('Invalid sample locks.') }
  const v2 = locks?.version === 2
  if (!shape(locks, ['version','sources','hits', ...(v2 ? ['registrations','confirmed','detached'] : [])]) ||
      (!v2 && locks.version !== 1) ||
      !Array.isArray(locks.sources) || !Array.isArray(locks.hits) ||
      locks.hits.length > 4096 || locks.sources.length > 256) fail()
  const ids = new Map()
  for (const source of locks.sources) {
    if (!shape(source,['sourceId','revision','map','mapDigest',...(v2 ? ['raw'] : [])]) || !string(source.sourceId) ||
        (v2 && source.raw !== null && typeof source.raw !== 'string') || !hash(source.revision) || !hash(source.mapDigest) || ids.has(source.sourceId) || !(object(source.map) || Array.isArray(source.map))) fail()
    ids.set(source.sourceId,source.revision)
  }
  const digests = new Map()
  for (const hit of locks.hits) {
    if (!shape(hit,['selector','bank','index','rootHz','targetHz','url','sourceId','revision','license','attribution',
        'digest','assetId','byteLength','sampleRate','frames','channels',...(v2 && hit?.variant!=null ? ['variant'] : []),
        ...(v2 && hit?.layerVelocity!=null ? ['layerVelocity'] : [])]) ||
        (hit.layerVelocity!=null && (!Number.isInteger(hit.layerVelocity) || hit.layerVelocity<0 || hit.layerVelocity>127)) ||
        (hit.variant!=null && !Number.isFinite(hit.variant) && !(string(hit.variant) && hit.variant.length<=128)) ||
        ids.get(hit.sourceId) !== hit.revision || !hash(hit.revision) || !hash(hit.digest) || hit.digest !== hit.assetId ||
        (digests.has(hit.url) && digests.get(hit.url) !== hit.digest) ||
        ![hit.url,hit.selector,hit.attribution,hit.license].every(string) || !(hit.bank === '' || string(hit.bank)) ||
        !Number.isSafeInteger(hit.index) || hit.index < 0 ||
        ![hit.targetHz,hit.rootHz].every(v => Number.isFinite(v) && v > 0) ||
        ![hit.byteLength,hit.sampleRate,hit.frames,hit.channels].every(v => Number.isSafeInteger(v) && v > 0) ||
        hit.byteLength > 64*1024*1024 || hit.frames*hit.channels > 32*1024*1024) fail()
    digests.set(hit.url,hit.digest)
  }
  if (!v2) return
  if (!Array.isArray(locks.registrations) || locks.registrations.length > 128) fail()
  for (const reg of locks.registrations) {
    if (!shape(reg,['sourceId','base','role']) || !ids.has(reg.sourceId) ||
        !(reg.base === '' || string(reg.base)) || !['pack','code','aliases'].includes(reg.role)) fail()
  }
  const hashes = new Set(digests.values())
  for (const list of [locks.confirmed, locks.detached])
    if (!Array.isArray(list) || list.length > hashes.size || new Set(list).size !== list.length ||
        !list.every(id => hashes.has(id))) fail()
}
