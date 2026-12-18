import presets from './dsp/presets.json' with { type: 'json' }
import { cdn, manifests } from './defaultSamples.js'
import { aliasBanks, sampleEntries, sampleKey, selectSamples } from './sampleRegistry.js'

export const shabda = 'https://shabda.ndre.gr/'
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

export function validateAudio(bytes) {
  const tag = String.fromCharCode(...bytes.subarray(0,12))
  if (!/^(RIFF....WAVE|FORM....AIF[FC]|ID3|OggS|fLaC|caff|....ftyp|\.snd|\x1aE\xdf\xa3)/s.test(tag) &&
      !(bytes[0] === 255 && (bytes[1]&224) === 224))
    throw Error('Unrecognized sample audio format.')
}

export function mapEntries({sourceId,revision,map}, base, folder) {
  const url = sourceId.startsWith('inline:') || folder ? null : sampleURL(sourceId)
  const parent = url ? new URL('.',url).href : undefined
  const root = base || map?._base
  const directory = root ? sampleURL(root,true,parent) : parent
  const trusted = manifests.some(([path,dir,digest])=>cdn+path===sourceId && directory===cdn+dir && digest===revision)
  const program = folder && map._soundfont?.download
  const downloaded = Number.isInteger(program) && presets[program]
  const [attribution, license] = downloaded
    ? ['https://felixroos.github.io/webaudiofontdata/sound/' + downloaded + '.js', unknown]
    : (trusted ? licenses.get(sourceId) : null) ?? [folder?.name ??
    (url || directory || 'Inline sample map'), folder ? 'Local file' : unknown]
  return sampleEntries(map, (path, override) => {
    if (folder) {
      if (!path.startsWith(sourceId+'/') || !/^folder:[\da-f-]+\/\d+$/.test(path))
        throw Error('Invalid folder reference.')
      return path
    }
    return address(path, override ? sampleURL(override,true,directory) : directory)
  }, { sourceId, revision, license, attribution })
}

export function addCredits(rights, map) {
  if (!Array.isArray(map)) throw Error('Invalid Shabda credits.')
  for (const row of map) {
    if (row?.url && row.author && row.licensename) rights.set(address(row.url,shabda),{
      attribution: row.author + ' · ' + row.original_url, license: String(row.licensename),
    })
  }
}

// Exchange no grants, files or code. Reconstruct the final registry, including
// aliases and base overrides, even if the registering pattern is unplaced.
export function lockedRegistry(song, rights = new Map()) {
  const registry = new Map()
  const locks = song?.sampleLocks
  if (locks?.version !== 2) return registry
  const sources = new Map(locks.sources.map(s=>[s.sourceId,s]))
  const used = new Set()
  for (const {sourceId,base,role} of locks.registrations) {
    used.add(sourceId)
    const source = sources.get(sourceId)
    if (role === 'aliases') {
      if (!manifests.some(([path,dir,hash])=>!dir && sourceId === cdn+path && hash === source.revision))
        throw Error('Invalid pinned bank aliases.')
      aliasBanks(registry,source.map)
    } else {
      const folder = song.samplePacks?.folders.find(f=>sourceId==='folder:'+f.id)
      if (folder && JSON.stringify(folder.map) !== JSON.stringify(source.map)) throw Error('Sample folder changed.')
      const entries = mapEntries(source,base,folder)
      for (const entry of entries) registry.set(entry.name,entry)
      if (sourceId.startsWith(shabda) && !speechRequest(sourceId) && sourceId.endsWith('?strudel=1')) {
        const credits = sourceId.replace('?strudel=1','?complete=1')
        used.add(credits)
        addCredits(rights,sources.get(credits)?.map)
      }
    }
    if (registry.size > 16384) throw Error('Too many pinned sample names.')
  }
  if (used.size !== sources.size) throw Error('Unused sample manifest.')
  return registry
}

export function matchSelection(registry, hit) {
  const entry = registry.get(sampleKey(hit.selector,hit.bank))
  if (!entry) return false
  const velocity = hit.layerVelocity == null ? undefined : hit.layerVelocity / 127
  const matches = selectSamples(entry,hit.selector,hit.bank,hit.variant ?? hit.index,{freq:hit.targetHz,velocity})
  return matches.some(choice =>
    ['selector','bank','index','sourceId','revision','url','rootHz','layerVelocity'].every(k=>choice[k] === hit[k]))
}
