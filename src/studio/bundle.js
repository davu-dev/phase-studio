import { Inflate, strToU8, Zip, ZipPassThrough } from 'fflate'
import { maxWavBytes, sha256, verifyWav } from '../platform/media.js'
import { checkBackupLimits, exportProjectV2, maxBackupBytes, restoreProjectV2 } from './song.js'

export const maxBundleBytes = 256 * 1024 * 1024
export const maxBundleEntries = 1024
const maxDirectory = 1024 * 1024
const tooLarge = 'Bundles can expand to 256 MiB. Remove unused recordings or split the project.'
const tooMany = 'Bundles support up to 1,024 entries. Remove unused recordings.'
const assetPath = id => 'assets/' + id + '.wav'
const decoder = new TextDecoder('utf-8', { fatal: true })
const json = value => strToU8(JSON.stringify(value))
const chunkSize = 256 * 1024

function manifest(project, assets) {
  return json({ type: 'phase-bundle', version: 1, project, assets: assets.map(a => a.id) })
}

export function checkBundleLimits(song) {
  if (song.assets.length + 2 > maxBundleEntries) throw Error(tooMany)
  const project = checkBackupLimits(song)
  const size = project.length + manifest('0'.repeat(64), song.assets).length
  if (song.assets.reduce((sum, asset) => sum + asset.byteLength, size) > maxBundleBytes) throw Error(tooLarge)
  return project
}

function zipWriter(limit) {
  const parts = []
  const archive = new Zip((error, data) => {
    if (error) throw error
    parts.push(data)
  })
  let total = 0
  function add(path, bytes) {
    total += bytes.length
    if (total > limit) throw Error(tooLarge)
    const entry = new ZipPassThrough(path)
    archive.add(entry)
    for (let i = 0; i < bytes.length; i += chunkSize)
      entry.push(bytes.subarray(i, i + chunkSize), i + chunkSize >= bytes.length)
  }
  function finish() {
    archive.end()
    return new Blob(parts, { type: 'application/zip' })
  }
  return { add, finish }
}

export async function packSong(input, readAsset, signal) {
  const { project: song } = exportProjectV2(input)
  const project = checkBundleLimits(song)
  const { add, finish } = zipWriter(maxBundleBytes)
  add('manifest.json', manifest(await sha256(project), song.assets))
  add('project.json', project)
  for (const asset of song.assets) {
    signal?.throwIfAborted()
    const bytes = await readAsset(asset.id)
    await verifyWav(asset, bytes)
    add(assetPath(asset.id), bytes)
  }
  return finish()
}

// Emergency export is deliberately separate from the restorable format.
// Keep the user's current text even when it exceeds the import budget.
// Never emit a Phase manifest or include media with an invalid digest.
export async function recoverSong(input, readAsset, signal) {
  const data = exportProjectV2(input)
  const project = json(data)
  const { add, finish } = zipWriter(maxBundleBytes + project.length + maxDirectory)
  const omissions = [], originals = []
  try {
    checkBundleLimits(data.project)
  } catch (error) {
    omissions.push('Whole-project import unavailable. ' + error.message)
  }
  add('project.json', project)
  for (const asset of data.project.assets) {
    signal?.throwIfAborted()
    let bytes
    try {
      bytes = await readAsset(asset.id)
      await verifyWav(asset, bytes)
    } catch (error) {
      omissions.push('Omitted ' + asset.name + ' (' + asset.id + '). ' + error.message)
      continue
    }
    add(assetPath(asset.id), bytes)
    originals.push(asset.name + ' — ' + assetPath(asset.id))
  }
  signal?.throwIfAborted()
  add('README.txt', strToU8([
    'Phase recovery files for ' + data.project.name,
    'Extract this ZIP manually. Phase cannot restore it as a project.',
    'project.json contains your edits. Find each code pattern under project.patterns and copy its source.',
    ...omissions, ...originals,
  ].join('\n')))
  return { blob: finish(), omissions }
}

function header(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { word: i => view.getUint16(i, true), long: i => view.getUint32(i, true) }
}

function read(blob, start, size) {
  return blob.slice(start, start + size).arrayBuffer().then(buffer => new Uint8Array(buffer))
}

// Only accept Phase's single-disk, comment-free ZIP layout. Bound each
// compressed stream using the directory: arbitrary PCM can contain ZIP
// signatures, so scanning for a data descriptor inside a WAV is unsafe.
async function directory(blob) {
  if (blob.size < 22) throw Error('Truncated ZIP.')
  if (blob.size > maxBundleBytes + maxDirectory) throw Error(tooLarge)
  const end = header(await read(blob, blob.size - 22, 22))
  const count = end.word(10), length = end.long(12), start = end.long(16)
  if (end.long(0) !== 0x06054b50 || end.long(4) || end.word(8) !== count || end.word(20) ||
      start + length + 22 !== blob.size || length > maxDirectory)
    throw Error('Invalid or truncated ZIP directory.')
  if (count > maxBundleEntries) throw Error(tooMany)
  const bytes = await read(blob, start, length)
  const { word, long } = header(bytes)
  const entries = new Map()
  let i = 0, total = 0
  for (let n = 0; n < count; n++) {
    if (i + 46 > bytes.length || long(i) !== 0x02014b50) throw Error('Truncated ZIP entry.')
    const pathLength = word(i + 28)
    const path = decoder.decode(bytes.subarray(i + 46, i + 46 + pathLength))
    if (entries.has(path)) throw Error('Duplicate ZIP entry.')
    if (!/^(manifest\.json|project\.json|assets\/[a-f0-9]{64}\.wav)$/.test(path))
      throw Error('Unexpected bundle path.')
    const flags = word(i + 8), method = word(i + 10)
    if (flags & ~0x80e || ![0, 8].includes(method)) throw Error('Unsupported ZIP entry.')
    const compressed = long(i + 20), size = long(i + 24)
    total += size
    if (total > maxBundleBytes) throw Error(tooLarge)
    if (size > (path === 'project.json' ? maxBackupBytes : path === 'manifest.json' ? maxDirectory : maxWavBytes))
      throw Error('Bundle entry exceeds its size limit. Use up to 64 MiB per WAV and 32 MB of project JSON.')
    entries.set(path, { path, flags, method, compressed, size, offset: long(i + 42), crc: long(i + 16) })
    i += 46 + pathLength + word(i + 30) + word(i + 32)
  }
  if (i !== length) throw Error('Invalid ZIP directory length.')
  return { entries, start }
}

async function expand(blob, signal) {
  const { entries, start } = await directory(blob)
  const files = new Map()
  let next = 0, expanded = 0
  for (const { path, flags, method, compressed, size, offset, crc } of entries.values()) {
    signal?.throwIfAborted()
    if (offset !== next) throw Error('Overlapping or unexpected ZIP entry.')
    const local = await read(blob, offset, 30 + path.length)
    const { word, long } = header(local)
    if (local.length !== 30 + path.length || long(0) !== 0x04034b50 || (word(6) & ~8) !== (flags & ~8) ||
        word(8) !== method || word(26) !== path.length || decoder.decode(local.subarray(30)) !== path)
      throw Error('Invalid ZIP path or header.')
    const from = offset + local.length + word(28)
    // fflate sets the data descriptor flag only on the local header.
    const descriptor = word(6) & 8
    next = from + compressed + (descriptor ? 16 : 0)
    if (next > start) throw Error('Invalid ZIP length.')
    const sizes = descriptor ? header(await read(blob, next - 16, 16)) : header(local.subarray(10))
    if ((descriptor && sizes.long(0) !== 0x08074b50) || sizes.long(4) !== crc ||
        sizes.long(8) !== compressed || sizes.long(12) !== size) throw Error('ZIP checksum or length mismatch.')

    const bytes = new Uint8Array(size)
    let used = 0
    // fflate's pass-through computes CRC-32 incrementally on the actual
    // bytes. Verify it even for the manifest, which has no parent digest.
    const checksum = new ZipPassThrough(path)
    checksum.ondata = (error, chunk, final) => {
      if (error) throw error
      if (final && checksum.crc >>> 0 !== crc) throw Error('ZIP checksum mismatch.')
      bytes.set(chunk, used)
      used += chunk.length
    }
    function accept(data) {
      expanded += data.length
      if (expanded > maxBundleBytes || used + data.length > size) throw Error('Expanded ZIP size exceeds its limit.')
      checksum.push(data, used + data.length === size)
    }
    const inflate = method === 8 && new Inflate(accept)
    for (let i = 0; i < compressed; i += chunkSize) {
      signal?.throwIfAborted()
      const chunk = await read(blob, from + i, Math.min(chunkSize, compressed - i))
      if (!inflate) accept(chunk)
      // Keep the maximum output before each size check small, even for
      // highly compressed input whose declared length cannot be trusted.
      else for (let j = 0; j < chunk.length; j += 4096)
        inflate.push(chunk.subarray(j, j + 4096), i + j + 4096 >= compressed)
    }
    if (used !== size) throw Error('Expanded ZIP length mismatch.')
    files.set(path, bytes)
  }
  if (next !== start) throw Error('Unexpected ZIP entry.')
  return files
}

export async function unpackSong(blob, signal) {
  const files = await expand(blob, signal)
  const raw = files.get('manifest.json'), project = files.get('project.json')
  if (!raw || !project) throw Error('Incomplete bundle. Missing manifest or project.')
  const meta = JSON.parse(decoder.decode(raw))
  if (meta?.type !== 'phase-bundle' || meta.version !== 1 || !Array.isArray(meta.assets))
    throw Error('Unsupported Phase bundle manifest.')
  if (meta.project !== await sha256(project)) throw Error('Project checksum mismatch.')
  const song = restoreProjectV2(JSON.parse(decoder.decode(project)), () => crypto.randomUUID())
  if (files.size !== song.assets.length + 2 || meta.assets.length !== song.assets.length)
    throw Error('Incomplete bundle. Missing or extra media.')
  const assets = []
  for (const asset of song.assets) {
    signal?.throwIfAborted()
    const bytes = files.get(assetPath(asset.id))
    if (!bytes || meta.assets[assets.length] !== asset.id) throw Error('Missing or mismatched media in bundle.')
    await verifyWav(asset, bytes)
    assets.push({ asset, bytes })
  }
  return { song, assets }
}
