import { materialize, originals, verifyOriginal, verifyLocks } from '../sampler/dependencies.js'
import { checkLive, copySong, loadStudio, uid, upgradeStudio } from '../project.js'
import { validateSong } from '../studio/references.js'
import { indexedDb } from './indexedDb.js'
import { checkWavInfo, sha256 } from './media.js'

function conflict(id) {
  throw Object.assign(Error('Save conflict. Another tab changed this project or its draft.'), { conflict: id })
}

function checkDraft(song, draft) {
  if (!song || typeof draft.token !== 'string' || !draft.token || draft.projectId !== song.id || draft.revision !== song.revision ||
      typeof draft.source !== 'string' || !song.patterns.some(p => p.id === draft.targetId && p.kind === 'code'))
    throw Error('Invalid or outdated draft.')
}

async function checkAssets(assets, changes) {
  const refs = new Map()
  for (const { song, selection } of changes) {
    for (const [id,asset] of originals(song || selection)) if (refs.get(id)?.format !== 'wav') refs.set(id,asset)
  }
  for (const { id, bytes:raw } of assets) {
    const bytes = await materialize(raw)
    if (await sha256(bytes) !== id) throw Error('Asset hash mismatch.')
    const asset = refs.get(id)
    if (!asset) throw Error('Unreferenced asset bytes.')
    if (asset.format === 'wav') checkWavInfo(asset, bytes)
    if (asset.format === 'sample') await verifyOriginal(asset,bytes)
  }
}

async function checkpoint(tx, song, previous) {
  validateSong(song)
  const known = originals(previous)
  for (const asset of originals(song).values()) {
    // A missing recording remains relinkable. Do not block unrelated
    // edits when its reference was already present at the last checkpoint.
    const prior = known.get(asset.id)
    if (prior && ['format', 'channels', 'frames', 'sampleRate', 'byteLength'].every(k => prior[k] === asset[k]))
      continue
    const bytes = await tx.get('assets', asset.id)
    if (!bytes) throw Error('Missing asset bytes. Relink ' + (asset.name || 'the original recording') + '.')
    if (asset.format === 'wav') checkWavInfo(asset, bytes)
  }
  await tx.put('projects', song.id, song)
  const key = [song.id, song.revision]
  await tx.put('revisions', key, { song, savedAt: Date.now() })
  const keys = await tx.revisions(song.id)
  for (const old of keys.slice(0, -10)) await tx.remove('revisions', old)
  // No asset collection here. Undo, takes and other projects can still use them.
}

function checkMetadata(meta) {
  if (meta?.version !== 2 || !Array.isArray(meta.ids) || !meta.ids.includes(meta.current) ||
      new Set(meta.ids).size !== meta.ids.length) throw Error('Invalid project index.')
  return meta
}

async function readVersion(tx, id, revision) {
  const row = await tx.get('revisions', [id, revision])
  if (row?.song?.id !== id || row.song.revision !== revision) throw Error('Missing checkpoint.')
  validateSong(row.song)
  return row
}

// Compare the plain document without serializing potentially large sources.
function sameValue(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
}

function content({ active, open, sound, patterns, ...song }) {
  // Caret movement, like tab selection, does not create a musical revision.
  return { ...song, patterns: patterns.map(({ cursor, ...pattern }) => pattern) }
}

async function verifyCheckpoint(tx, song) {
  const row = await readVersion(tx, song.id, song.revision)
  if (!sameValue(content(song), content(row.song))) throw Error('Project differs from its saved checkpoint.')
}

async function readStudio(tx) {
  const { current, starterVersion, ids } = checkMetadata(await tx.get('metadata', 'studio'))
  const rows = await tx.all('projects')
  const songs = new Map(rows.map(song => [song.id, validateSong(song)]))
  if (rows.length !== ids.length || ids.some(id => !songs.has(id))) throw Error('Incomplete project storage.')
  for (const song of rows) await verifyCheckpoint(tx, song)
  const drafts = await tx.all('drafts')
  for (const draft of drafts) {
    const song = songs.get(draft.projectId)
    checkDraft(song, draft)
    // A different tab may have selected a different file at the same revision.
    song.active = draft.targetId
    if (!song.open.includes(song.active)) song.open.push(song.active)
  }
  const studio = { version: 2, current, starterVersion, projects: ids.map(id => songs.get(id)) }
  return { studio, drafts }
}

async function applyChange(tx, meta, change) {
  const { id, previousRevision, previousToken, song, selection, draft, remove } = change
  const before = await tx.get('projects', id)
  if (before?.revision !== previousRevision || !!before !== meta.ids.includes(id)) conflict(id)
  if (before && validateSong(before).id !== id) throw Error('Invalid project storage key.')
  const pending = await tx.get('drafts', id)
  if (pending) checkDraft(before, pending)
  if (pending?.token !== previousToken) conflict(id)
  if (before && (song || selection || remove)) await verifyCheckpoint(tx, before)
  if (remove) {
    if (!before) conflict(id)
    meta.ids = meta.ids.filter(key => key !== id)
    for (const key of await tx.revisions(id)) await tx.remove('revisions', key)
    await tx.remove('projects', id)
  } else if (song) {
    if (song.id !== id || (before && song.revision <= previousRevision)) throw Error('Invalid save revision.')
    await checkpoint(tx, song, before)
    if (!before) meta.ids.push(id)
  } else if (selection) {
    const { active, open, sound } = selection
    // Only copy editor positions from the selection, never a draft source.
    const cursors = new Map(selection.patterns?.filter(p => p.cursor).map(p => [p.id, p.cursor]))
    const patterns = before.patterns.map(p => cursors.has(p.id) ? { ...p, cursor: cursors.get(p.id) } : p)
    await tx.put('projects', id, validateSong({ ...before, active, open, sound, patterns }))
  }
  if (draft) {
    checkDraft(song || before, draft)
    await tx.put('drafts', id, draft)
  } else if (pending && (remove || song || draft === null)) {
    await tx.remove('drafts', id)
  }
}

export function createStore(db) {
  async function start(legacy = loadStudio) {
    // Existing libraries never need to synthesize the first-run recordings.
    // Prepare and verify new media outside IndexedDB. Web Crypto can yield
    // long enough for an open transaction to commit before the first write.
    const existing = await db.read(async tx => {
      if (await tx.get('metadata', 'studio') !== undefined) return readStudio(tx)
    })
    if (existing) return existing
    const raw = await legacy()
    const { projects, current, starterVersion } = upgradeStudio(raw, uid)
    if (raw.version !== 2) projects.forEach(checkLive)
    const assets = (raw.initialMedia ?? []).map(({ asset, bytes }) => ({ id: asset.id, bytes: bytes.slice() }))
    if (assets.length) await checkAssets(assets, projects.map(song => ({ song })))
    // Another tab may have finished first. Check again and install the
    // originals, checkpoints and migration marker in one atomic transaction.
    await db.write(async tx => {
      if (await tx.get('metadata', 'studio') !== undefined) return
      for (const table of ['metadata', 'projects', 'drafts', 'revisions', 'assets'])
        if ((await tx.keys(table)).length) throw Error('Missing migration marker.')
      for (const asset of assets) await tx.put('assets', asset.id, asset.bytes)
      for (const song of projects) await checkpoint(tx, song)
      await tx.put('metadata', 'studio', { version: 2, current, starterVersion, ids: projects.map(p => p.id) })
    })
    return db.read(readStudio)
  }

  // Reserve order before hashing. Copy the bytes immediately so a caller
  // may reuse its buffer while earlier saves are still pending.
  let tail = Promise.resolve()
  async function write(changes, current, assets = []) {
    const copies = assets.map(({ id, asset, bytes }) => ({
      id: id ?? asset?.id, bytes: bytes instanceof Blob ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes.slice(0)) : new Uint8Array(bytes),
    }))
    const result = tail.then(() => persist(changes, current, copies))
    tail = result.catch(() => {})
    return result
  }

  async function persist(changes, current, assets) {
    for (const {song} of changes) if (song?.sampleLocks) await verifyLocks(song)
    if (assets.length) await checkAssets(assets, changes)
    return db.write(async tx => {
      const meta = checkMetadata(await tx.get('metadata', 'studio'))
      for (const asset of assets) await tx.put('assets', asset.id, asset.bytes)
      const oldCurrent = meta.current
      for (const change of changes) await applyChange(tx, meta, change)
      if (current !== undefined) {
        if (!meta.ids.includes(current)) conflict(current)
        meta.current = current
      }
      if (meta.current !== oldCurrent || changes.some(c => c.remove || c.previousRevision === undefined))
        await tx.put('metadata', 'studio', checkMetadata(meta))
    })
  }

  const stored = db.readAsset ?? (hash => db.read(tx => tx.get('assets', hash)))
  const readAsset = async id => materialize(await stored(id))
  async function restore(id, revision, signal) {
    const { song } = await db.read(tx => readVersion(tx, id, revision))
    // Hash outside the transaction, one original at a time. Only restore
    // verifies all media eagerly so the working project can still relink it.
    await verifyLocks(song)
    for (const asset of originals(song).values()) {
      signal?.throwIfAborted()
      await verifyOriginal(asset, await readAsset(asset.id))
    }
    signal?.throwIfAborted()
    return copySong(song, uid)
  }

  return {
    start, write, readAsset, restore, close: db.close,
    load: id => db.read(tx => tx.get('projects', id)),
    list: () => db.read(tx => tx.all('projects')),
    save: (song, previousRevision, assets) => write([{ id: song.id, previousRevision, song }], undefined, assets),
    history: id => db.read(async tx => {
      const versions = []
      for (const [, revision] of (await tx.revisions(id)).reverse()) {
        const { song, savedAt } = await readVersion(tx, id, revision)
        versions.push({ revision, savedAt, name: song.name, bpm: song.bpm })
      }
      return versions
    }),
  }
}

export async function openStore() {
  return createStore(await indexedDb())
}
