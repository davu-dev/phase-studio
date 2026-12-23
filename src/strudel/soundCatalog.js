import { createSampleHost } from '../platform/sampleSources.js'
import { voices } from './instruments.js'
import { programs } from './programs.js'

const drums = {
  bd:'Kick', sd:'Snare', hh:'Closed hi-hat', oh:'Open hi-hat', cp:'Clap',
  cb:'Cowbell', rim:'Rimshot', cr:'Crash', rd:'Ride', ht:'High tom', mt:'Mid tom',
  lt:'Low tom', sh:'Shaker', tb:'Tambourine', brk:'Break', perc:'Percussion',
  misc:'Miscellaneous', fx:'Effects',
}
const synthAliases = { sine:'sin', triangle:'tri', sawtooth:'saw', square:'sqr', white:'noise' }
const featured = ['sine','bd','sd','hh','piano','supersaw','rolandtr808_bd','rolandtr909_sd','harp','sax','casio','gm-40']

function sampleInfo(entry) {
  const { name, original, sourceId } = entry
  switch (sourceId.split('/').pop()) {
    case 'tidal-drum-machines.json': {
      const [bank, hit] = original.split('_')
      return { group:'Drum machines', bank, hit, detail:drums[hit] || 'Timbale' }
    }
    case 'uzu-drumkit.json': return { group:'Drums', detail:drums[name] + ' · Uzu drumkit' }
    case 'mridangam.json': return { group:'Drums', detail:'Mridangam' }
    case 'piano.json': return { group:'Instruments', detail:'Salamander grand piano' }
    case 'vcsl.json': return { group:'Instruments', detail:'Versilian · VCSL' }
    case 'uzu-wavetables.json': return { group:'Wavetables', detail:'Uzu wavetable' }
    default: return { group:'Dirt', detail:'Dirt Samples' }
  }
}

function variants(count, zone) {
  return Array.from({ length:count }, (_,index) => ({ index, zone, label:':'+index }))
}

function sampleRows(registry) {
  const rows = new Map()
  for (const entry of registry.values()) {
    // The registry shares zones between each drum machine and its aliases.
    // Search either name, but offer the same physical hit only once.
    const existing = rows.get(entry.zones)
    if (existing) {
      existing.alias = entry.name
      continue
    }
    const { name, zones } = entry
    const notes = zones.filter((zone, i) => zones.findIndex(z => z.root === zone.root) === i)
      .sort((a,b) => a.root - b.root)
    const middle = notes.reduce((a,b) => Math.abs(a.root-60) <= Math.abs(b.root-60) ? a : b)
    const pitched = notes.length > 1
    const choices = pitched ? notes.map(zone => ({ zone, label:zone.note, index:0 }))
      : variants(middle.urls.length, middle)
    rows.set(zones, { key:name, name, entry, pitched, choices, initial:notes.indexOf(middle), ...sampleInfo(entry) })
  }
  return [...rows.values()]
}

function synthRows() {
  // "one" is a DC source and "bus" needs an input. Neither is a standalone voice.
  const skip = new Set(['one','bus',...Object.values(synthAliases)])
  return [...voices].filter(name => !skip.has(name)).map(name => {
    const noise = ['white','pink','blue','brown','crackle'].includes(name)
    const kick = ['sbd','goabd'].includes(name)
    const detail = noise ? 'Noise' : kick ? 'Synth kick' : name.startsWith('z') ? 'ZzFX' : 'Oscillator'
    const value = { s:name, ...(!noise && !kick && { note:60 }), ...(name === 'user' && { n:6 }) }
    return { name, key:name, value, group:'Synths', alias:synthAliases[name], detail }
  })
}

// Only the static list is shared across projects, never a host or audio.
let catalog
export async function soundCatalog() {
  if (catalog) return catalog
  const stage = createSampleHost().begin({
    id:'catalog', samplePacks:{ version:1, defaults:true, sources:[], folders:[] },
  })
  const [, { bytebeatCount }] = await Promise.all([stage.setup(), import('./extensions/expressions.js')])
  const rows = [
    ...synthRows(),
    { key:'bytebeat', name:'bytebeat', group:'Synths', detail:'ByteBeat', value:{ s:'bytebeat', note:60 },
      choices:variants(bytebeatCount) },
    ...sampleRows(stage.registry),
    ...programs.map((name, program) => ({
      key:'gm-'+program, name, program, group:'General MIDI', detail:'General MIDI · '+program,
    })),
  ]
  for (const row of rows) {
    const { name, group, detail, alias } = row
    row.search = [name, group, detail, alias, name === 'bd' || row.hit === 'bd' ? 'bass drum' : '']
      .join(' ').toLowerCase().replaceAll('-', '')
  }
  const order = key => featured.includes(key) ? featured.indexOf(key) : featured.length
  catalog = rows.sort((a,b) => order(a.key)-order(b.key))
  return catalog
}

export function filterSounds(rows, query, group, bank) {
  const words = query.toLowerCase().replaceAll('-', '').trim().split(/\s+/)
  return rows.filter(row => (!group || group === row.group) && (!bank || bank === row.bank) &&
    words.every(word => row.search.includes(word)))
}

export function soundCode(row, choice = row.initial) {
  const { zone, index } = row.choices?.[choice ?? 0] ?? {}
  const note = zone?.note?.toLowerCase().replace('#','s') ?? (row.value?.note || row.program != null ? 'c4' : '')
  const sample = (row.hit || row.name) + (index ? ':'+index : '')
  const bank = row.hit ? '.bank("' + row.bank + '")' : ''
  return (note ? 'note("' + note + '").' : '') + 's("' + sample + '")' + bank +
    (row.value?.n ? '.n(' + row.value.n + ')' : '')
}
