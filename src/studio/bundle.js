import { Inflate, strToU8, Zip, ZipPassThrough } from 'fflate'
import { materialize, originals, sampleDependencies, usesPacks, verifyLocks, verifyOriginal } from '../sampler/dependencies.js'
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

const pathFor = asset => asset.format === 'sample' ? 'samples/'+asset.id+'.bin' : assetPath(asset.id)

async function partition(song, project, incomplete) {
  const inventory = [...originals(song).values()]
  const chunks = [[]]
  let size = project.length + maxDirectory
  for (const asset of inventory) {
    if (size + asset.byteLength > maxBundleBytes || chunks.at(-1).length >= maxBundleEntries - 2) {
      chunks.push([])
      size = maxDirectory
    }
    size += asset.byteLength
    chunks.at(-1).push(asset)
  }
  const meta = { type:'phase-bundle', version:2, project:await sha256(project),
    inventory:await sha256(json(inventory.map(pathFor))), count:chunks.length, incomplete }
  return chunks.map((assets,index)=>({
    assets, manifest:{...meta,index,paths:assets.map(pathFor)},
  }))
}

// Plan once, then generate each download individually. A restricted digest
// remains detached in every part, even when imported separately as PCM.
export async function planBundle(input) {
  const { project:song } = exportProjectV2(input)
  await verifyLocks(song)
  const { included,external } = sampleDependencies(song)
  if (song.sampleLocks) song.sampleLocks.detached = [...new Set(song.sampleLocks.hits.map(h=>h.digest))]
    .filter(id=>!included.includes(id))
  const project = checkBackupLimits(song)
  const parts = await partition(song,project,external.length>0)
  return parts.map(({assets,manifest})=>({
    manifest, async pack(readAsset,signal) {
      const {add,finish} = zipWriter(maxBundleBytes)
      add('manifest.json',json(manifest))
      if (!manifest.index) add('project.json',project)
      for (const asset of assets) {
        signal?.throwIfAborted()
        const bytes = await materialize(await readAsset(asset.id))
        await verifyOriginal(asset,bytes)
        add(pathFor(asset),bytes)
      }
      signal?.throwIfAborted()
      return finish()
    },
  }))
}

export async function packSong(input, readAsset, signal) {
  if (usesPacks(input)) {
    const parts = await planBundle(input)
    if (parts.length !== 1) throw Error('Download all '+parts.length+' project parts.')
    return parts[0].pack(readAsset,signal)
  }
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
  const omissions = [], recovered = []
  try {
    checkBundleLimits(data.project)
  } catch (error) {
    omissions.push('Whole-project import unavailable. ' + error.message)
  }
  add('project.json', project)
  const dependencies = sampleDependencies(data.project)
  for (const source of dependencies.external) omissions.push('External or redistribution unverified · '+source)
  let available = maxBundleBytes
  for (const asset of originals(data.project).values()) {
    signal?.throwIfAborted()
    let bytes
    try {
      if (data.project.sampleLocks?.hits.some(h=>h.digest===asset.id) && !dependencies.included.includes(asset.id))
        continue
      if (asset.byteLength > available || recovered.length >= maxBundleEntries-2) throw Error('Recovery limit. Download project parts.')
      bytes = await materialize(await readAsset(asset.id))
      await verifyOriginal(asset,bytes)
    } catch (error) {
      omissions.push('Omitted ' + asset.name + ' (' + asset.id + '). ' + error.message)
      continue
    }
    available -= bytes.length
    add(pathFor(asset), bytes)
    recovered.push(asset.name + ' — ' + pathFor(asset))
  }
  signal?.throwIfAborted()
  add('README.txt', strToU8([
    'Phase recovery files for ' + data.project.name,
    'Extract this ZIP manually. Phase cannot restore it as a project.',
    'project.json contains your edits. Find each code pattern under project.patterns and copy its source.',
    ...omissions, ...recovered,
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
    if (!/^(manifest\.json|project\.json|assets\/[a-f0-9]{64}\.wav|samples\/[a-f0-9]{64}\.bin)$/.test(path))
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

async function legacyBundle(files, signal) {
  const raw = files.get('manifest.json'), project = files.get('project.json')
  if (!raw || !project) throw Error('Incomplete bundle. Missing manifest or project.')
  const meta = JSON.parse(decoder.decode(raw))
  if (meta?.type !== 'phase-bundle' || meta.version !== 1 || !Array.isArray(meta.assets))
    throw Error('Unsupported Phase bundle manifest.')
  if (meta.project !== await sha256(project)) throw Error('Project checksum mismatch.')
  const song = restoreProjectV2(JSON.parse(decoder.decode(project)), () => crypto.randomUUID())
  if (song.sampleLocks) throw Error('Sample locks require a v2 bundle.')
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

export async function unpackSong(input, signal) {
  const blobs = Array.isArray(input) ? input : [input]
  if (!blobs.length || blobs.length > 2048) throw Error('Invalid number of project parts.')
  const parts = new Map()
  let project, digest
  for (const blob of blobs) {
    const files = await expand(blob,signal)
    const raw = files.get('manifest.json')
    if (!raw) throw Error('Incomplete bundle. Missing manifest.')
    const meta = JSON.parse(decoder.decode(raw))
    if (meta?.version === 1 && blobs.length === 1) return legacyBundle(files,signal)
    if (meta?.version !== 2 || meta.type !== 'phase-bundle' || meta.count !== blobs.length ||
        !Number.isSafeInteger(meta.index) || meta.index < 0 || meta.index >= blobs.length ||
        parts.has(meta.index) || (digest && digest !== meta.project) ||
        files.has('project.json') !== (meta.index === 0))
      throw Error('Incomplete or mixed backup. Select each numbered part exactly once.')
    digest = meta.project
    if (!meta.index) project = files.get('project.json')
    files.delete('manifest.json')
    files.delete('project.json')
    const media = new Map()
    for (const [path,bytes] of files) media.set(path,new Blob([bytes]))
    parts.set(meta.index,{meta,media})
  }
  if (!project || await sha256(project) !== digest) throw Error('Project checksum mismatch.')
  const song = restoreProjectV2(JSON.parse(decoder.decode(project)), () => crypto.randomUUID())
  await verifyLocks(song)
  const deps = sampleDependencies(song)
  if (song.sampleLocks?.hits.some(h=>!deps.included.includes(h.digest) && !deps.missing.includes(h.digest)))
    throw Error('Restricted original in bundle.')
  // Earlier v2 writers may have assessed program dependencies differently.
  // Require a consistent boolean in every part, and verify all immutable
  // fields and bytes. Report current dependencies independently on restore.
  const {incomplete} = parts.get(0).meta
  if (typeof incomplete!=='boolean') throw Error('Invalid backup manifest.')
  const expected = await partition(song,project,incomplete)
  if (expected.length !== parts.size) throw Error('Invalid part count.')
  const assets = []
  for (const [index,part] of parts) {
    const chunk = expected[index]
    if (JSON.stringify(part.meta) !== JSON.stringify(chunk.manifest) || part.media.size !== chunk.assets.length)
      throw Error('Mismatched sample inventory.')
    for (const asset of chunk.assets) {
      signal?.throwIfAborted()
      const file = part.media.get(pathFor(asset))
      if (!file) throw Error('Missing '+asset.name+' in bundle.')
      const bytes = await materialize(file)
      await verifyOriginal(asset,bytes)
      assets.push({asset,bytes:asset.format==='sample' ? file : bytes})
    }
  }
  return {song,assets,external:deps.external}
}
