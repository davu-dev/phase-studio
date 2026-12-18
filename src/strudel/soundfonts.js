import { parse } from 'pinned-acorn'
import { waveHeader } from '../engine-encoding.js'
import { sha256 } from '../platform/media.js'
import { validateAudio } from './sampleMaps.js'
import programs from './dsp/gm.json' with { type: 'json' }

const invalid = () => Error('Choose a WebAudioFont preset containing only sample data (.js or .json).')

// Read WebAudioFont's literal format as data. Never import the chosen file,
// evaluate its declaration, call getters, or follow references to more files.
function literal(node, depth = 0) {
  if (!node || depth > 8) throw invalid()
  if (node.type === 'Literal' && !node.regex && !node.bigint) return node.value
  if (node.type === 'UnaryExpression' && node.operator === '-' && typeof node.argument.value === 'number')
    return -node.argument.value
  if (node.type === 'ArrayExpression' && node.elements.length <= 256)
    return node.elements.map((item) => literal(item, depth + 1))
  if (node.type === 'ObjectExpression' && node.properties.length <= 64) {
    const data = Object.create(null)
    for (const item of node.properties) {
      if (item.kind !== 'init' || item.computed || item.method || item.shorthand) throw invalid()
      const key = item.key.name ?? item.key.value
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || Object.hasOwn(data, key)) throw invalid()
      data[key] = literal(item.value, depth + 1)
    }
    return data
  }
  throw invalid()
}

function readPreset(text) {
  // Upstream files include a single console banner before the declaration.
  const trimmed = text.trim().replace(/^console\.log\(['"]load _tone_[\w-]+['"]\);\s*/, '')
  if (trimmed.startsWith('{')) return JSON.parse(trimmed)
  let body
  try {
    body = parse(trimmed, { ecmaVersion: 2022 }).body
  } catch {
    throw invalid()
  }
  const declaration = body[0]
  if (
    body.length !== 1 ||
    declaration.type !== 'VariableDeclaration' ||
    declaration.declarations.length !== 1 ||
    !/^_tone_\w+$/.test(declaration.declarations[0].id.name)
  )
    throw invalid()
  return literal(declaration.declarations[0].init)
}

function sampleFile(zone) {
  const data = atob(zone.file ?? zone.sample)
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  if (zone.file) {
    validateAudio(bytes)
    return new Blob([bytes])
  }
  if (!bytes.length || bytes.length % 2) throw invalid()
  return new Blob([waveHeader(bytes.length / 2, zone.sampleRate, 1), bytes], { type: 'audio/wav' })
}

function keyName(midi) {
  return ['c', 'cs', 'd', 'ds', 'e', 'f', 'fs', 'g', 'gs', 'a', 'as', 'b'][midi % 12] + (Math.floor(midi / 12) - 1)
}

export async function importSoundfont(file, id = crypto.randomUUID()) {
  if (!file || !file.size || file.size > 16 * 1024 ** 2) throw Error('Choose a WebAudioFont preset up to 16 MiB.')
  const bytes = await file.arrayBuffer()
  const preset = readPreset(new TextDecoder().decode(bytes))
  if (!Array.isArray(preset?.zones) || !preset.zones.length || preset.zones.length > 128) throw invalid()
  const program = preset.zones[0].midi
  if (!Number.isInteger(program) || !programs[program])
    throw Error('The preset needs a General MIDI program from 0 to 127.')
  const selector = programs[program]
  const handles = new Map(),
    paths = {},
    zones = {}
  for (const zone of preset.zones) {
    const {
      keyRangeLow: low,
      keyRangeHigh: high,
      originalPitch,
      fineTune = 0,
      coarseTune = 0,
      sampleRate,
      loopStart = 0,
      loopEnd = 0,
    } = zone
    if (
      zone.midi !== program ||
      ![low, high, sampleRate, loopStart, loopEnd].every(Number.isInteger) ||
      ![originalPitch, fineTune, coarseTune].every(Number.isFinite) ||
      low < 0 ||
      high > 127 ||
      low > high ||
      sampleRate < 8000 ||
      sampleRate > 192000 ||
      typeof (zone.file ?? zone.sample) !== 'string'
    )
      throw invalid()
    const root = (originalPitch - coarseTune * 100 - fineTune) / 100
    const key = keyName(Math.min(high, Math.max(low, Math.round(root))))
    if (paths[key]) throw Error('Overlapping SoundFont zones are unsupported. Choose a single preset.')
    const path = 'folder:' + id + '/' + handles.size
    handles.set(path, sampleFile(zone))
    paths[key] = path
    const loop = loopStart > 1 && loopStart < loopEnd
    zones[key] = { low, high, root, start: loop ? loopStart / sampleRate : 0, end: loop ? loopEnd / sampleRate : 0 }
  }
  const map = { [selector]: paths, _soundfont: { digest: await sha256(bytes), zones } }
  return { folder: { id, name: selector, map }, handles }
}
