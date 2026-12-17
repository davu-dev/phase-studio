import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { createProject, exportProjectV2, restoreLive, uid, upgradeStudio } from '../src/project.js'
import { createStore } from '../src/platform/store.js'
import { autosave } from '../src/platform/autosave.js'
import { historyFor } from '../src/studio/history.js'
import { memoryStore } from './helpers/memoryStore.mjs'
import { decodeWav, ingestWav } from '../src/platform/media.js'
import { packSong, recoverSong, unpackSong } from '../src/studio/bundle.js'

function wav({ channels = 1, rate = 44100, bits = 16, frames = 16 } = {}) {
  const stride = bits / 8 * channels
  const size = frames * stride
  const b = Buffer.alloc(44 + size + size % 2)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(bits === 32 ? 3 : 1, 20)
  b.writeUInt16LE(channels, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * stride, 28)
  b.writeUInt16LE(stride, 32)
  b.writeUInt16LE(bits, 34)
  b.write('data', 36)
  b.writeUInt32LE(size, 40)
  const impulse = 44 + 3 * stride
  if (bits === 32) b.writeFloatLE(-0.5, impulse)
  else b.writeIntLE(-(2 ** (bits - 2)), impulse, bits / 8)
  return b
}

function legacy() {
  const project = createProject('Voice')
  return { current: project.id, projects: [project] }
}
function fixture(asset) {
  const song = upgradeStudio(legacy(), uid).projects[0]
  song.assets = [asset]
  return song
}
const zip = entries => new Blob([zipSync(entries)])
const entriesOf = async blob => unzipSync(new Uint8Array(await blob.arrayBuffer()))

test('duplicate audio deduplicates but restored songs are independent', async () => {
  const bytes = wav({ channels: 2, rate: 48000 })
  const first = await ingestWav(bytes, 'voice.wav')
  const second = await ingestWav(bytes, 'renamed.wav')
  assert.equal(first.asset.id, second.asset.id)
  const original = fixture(first.asset)
  original.mode = 'arrange'
  const source = { trackId: original.tracks[0].id, assetId: first.asset.id, start: 0 }
  original.clips = ['a', 'b'].map(id => ({ ...source, id, length: 2, offset: 0 }))
  original.takes = ['c', 'd'].map(id => ({ ...source, id, frames: 16, offsetFrames: 0 }))
  const bundle = await packSong(original, id => id === first.asset.id && first.bytes)
  const restored = await unpackSong(bundle)
  const again = await unpackSong(bundle)
  assert.equal(restored.assets.length, 1)
  assert.notEqual(restored.song.id, original.id)
  assert.notEqual(restored.song.id, again.song.id)
  assert.deepEqual(restored.song.assets, original.assets)
  assert.deepEqual(Buffer.from(restored.assets[0].bytes), bytes)
  assert.equal(decodeWav(restored.assets[0].bytes).channelData[0][3], -0.5)
  assert.equal(new Set([...restored.song.takes, ...again.song.takes].map(t => t.id)).size, 4)
  for (const row of [...restored.song.clips, ...restored.song.takes]) {
    assert.equal(row.assetId, first.asset.id)
    assert.equal(row.trackId, restored.song.tracks[0].id)
  }
  assert.throws(() => restoreLive(exportProjectV2(fixture(first.asset))), /bundle|phase.zip/i)
  const entries = await entriesOf(bundle)
  entries['assets/' + first.asset.id + '.wav'][44] ^= 1
  const corrupt = zip(entries)
  await assert.rejects(unpackSong(corrupt), /checksum/i)
})

test('PCM and float retain original rates, channels, frame count and content independent of the input buffer', async () => {
  for (const bits of [16, 24, 32]) for (const channels of [1, 2]) for (const rate of [44100, 48000]) {
    const b = wav({ bits, channels, rate, frames: 17 })
    const { asset, bytes } = await ingestWav(b, 'test.wav')
    b.fill(0)
    assert.equal(asset.sampleRate, rate)
    assert.equal(asset.channels, channels)
    assert.equal(asset.frames, 17)
    assert.equal(asset.format, 'wav')
    const decoded = decodeWav(bytes)
    assert.equal(decoded.channelData[0][3], -0.5)
    if (channels === 2) assert.deepEqual(decoded.channelData[1], new Float32Array(17))
  }
})

test('malformed lengths, partial frames, invalid formats and nonfinite data never become playable', async () => {
  for (const change of [
    b => b.write('nope'), b => b.write('nope', 8), b => b.writeUInt32LE(8, 4),
    b => b.writeUInt32LE(10, 16), b => b.writeUInt32LE(1e6, 40), b => b.writeUInt32LE(63, 40),
    b => b.writeUInt16LE(7, 20), b => b.writeUInt16LE(3, 22), b => b.writeUInt32LE(0, 24),
    b => b.writeUInt32LE(27, 28), b => b.writeUInt16LE(7, 32), b => b.writeUInt16LE(8, 34),
    b => b.writeFloatLE(NaN, 44), b => b.writeFloatLE(Infinity, b.length - 4),
  ]) {
    const b = wav({ bits: 32 })
    change(b)
    await assert.rejects(ingestWav(b, 'broken.wav'), /wav|format|frames|finite|length/i)
  }
  await assert.rejects(ingestWav(wav().subarray(0, -2), 'cut.wav'), /wav|length/i)
  await assert.rejects(ingestWav(new Uint8Array(64 * 1024 * 1024 + 1), 'large.wav'), /64 MiB/)
})

test('bundles reject traversal, duplicates, mismatched project metadata, missing files and truncation', async () => {
  const { asset, bytes } = await ingestWav(wav(), 'one.wav')
  const song = fixture(asset)
  const good = await packSong(song, () => bytes)
  const entries = await entriesOf(good)
  await assert.rejects(unpackSong(good.slice(0, -1)), /zip|truncated/i)
  await assert.rejects(unpackSong(zip({ ...entries, '../x': bytes })), /path|entry/i)
  const dupe = zipSync({ ...entries, 'project.jsox': entries['project.json'] })
  for (let i = 0; i <= dupe.length - 12; ++i)
    if (Buffer.from(dupe.subarray(i, i + 12)).toString() === 'project.jsox') dupe[i + 11] = 110
  await assert.rejects(unpackSong(new Blob([dupe])), /duplicate/i)
  await assert.rejects(unpackSong(zip({ ...entries, 'project.json': strToU8('{}') })), /checksum/i)
  const missing = { ...entries }
  delete missing['assets/' + asset.id + '.wav']
  await assert.rejects(unpackSong(zip(missing)), /missing|incomplete/i)
  await assert.rejects(packSong(song, () => undefined), /offline|relink/i)
  for (const changes of [{ frames: 20 }, { channels: 2 }, { sampleRate: 48000 }, { bytes: [42] }, { tags: [{}] }]) {
    await assert.rejects(packSong(fixture({ ...asset, ...changes }), () => bytes))
  }
})

test('forged ZIP sizes cannot bypass streaming expansion checks', async () => {
  const b = zipSync({ 'manifest.json': new Uint8Array(1_000_000) })
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  v.setUint32(22, 8, true)
  v.setUint32(v.getUint32(b.length - 6, true) + 24, 8, true)
  await assert.rejects(unpackSong(new Blob([b])), /size|limit|length|large/i)
})

test('pending audio survives rollback and undo, conflicts cannot leak bytes and shared assets survive deletion', async () => {
  const db = memoryStore(), store = createStore(db)
  const initial = await store.start(legacy)
  const song = initial.studio.projects[0], h = historyFor(song)
  const first = await ingestWav(wav(), 'first.wav')
  const second = await ingestWav(wav({ bits: 24 }), 'second.wav')
  const withAudio = h.dispatch({ projectId: song.id, revision: 0,
    edits: [{ type: 'add', targetId: song.id, payload: { asset: first.asset } }] })
  const queue = autosave(store, initial, () => {})
  const snapshot = song => ({ ...initial.studio, projects: [song] })
  db.interrupt()
  queue.stage(snapshot(withAudio), [], false, false, [first])
  await queue.flush()
  assert.equal(await store.readAsset(first.asset.id), undefined)
  assert.deepEqual(await store.load(song.id), song)
  const recovery = await unpackSong(await packSong(withAudio, queue.readAsset))
  assert.deepEqual(recovery.assets[0].bytes, first.bytes)
  queue.stage(snapshot(h.undo()), [], true)
  await queue.flush()
  queue.stage(snapshot(h.redo()), [], true)
  await queue.flush()
  assert.deepEqual(await store.readAsset(first.asset.id), first.bytes)
  await assert.rejects(createStore(db).save({ ...song, revision: 1, assets: [second.asset] }, 0, [second]), /conflict/i)
  assert.equal(await store.readAsset(second.asset.id), undefined)
  await store.save(recovery.song, undefined)
  await store.write([{ id: song.id, previousRevision: 3, remove: true }], recovery.song.id)
  assert.deepEqual(await store.readAsset(first.asset.id), first.bytes)
  assert.deepEqual((await store.start()).studio.projects, [recovery.song])
})

test('archive checksum covers the manifest and WAV data that looks like a ZIP descriptor survives intact', async () => {
  const b = wav()
  b.writeUInt32LE(0x08074b50, 48)
  const { asset, bytes } = await ingestWav(b, 'descriptor.wav')
  const bundle = await packSong(fixture(asset), () => bytes)
  const restored = await unpackSong(bundle)
  assert.deepEqual(restored.assets[0].bytes, bytes)
  const raw = Buffer.from(zipSync(await entriesOf(bundle)))
  const directory = raw.readUInt32LE(raw.length - 6)
  // A forged CRC in both headers escapes a directory-only check.
  raw[14] ^= 1
  raw[directory + 16] ^= 1
  await assert.rejects(unpackSong(new Blob([raw])), /checksum/i)
})

test('a matching project checksum cannot hide forged source frame counts', async () => {
  const { asset, bytes } = await ingestWav(wav(), 'original.wav')
  const song = fixture(asset)
  const bundle = await packSong(song, () => bytes)
  const entries = await entriesOf(bundle)
  const data = JSON.parse(new TextDecoder().decode(entries['project.json']))
  data.project.assets[0].frames = 12
  entries['project.json'] = strToU8(JSON.stringify(data))
  const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']))
  manifest.project = Buffer.from(await crypto.subtle.digest('SHA-256', entries['project.json'])).toString('hex')
  entries['manifest.json'] = strToU8(JSON.stringify(manifest))
  await assert.rejects(unpackSong(zip(entries)), /metadata/i)
})

for (const failure of ['missing', 'corrupted']) {
  test('restore as copy rejects ' + failure + ' checkpoint audio until the original is relinked', async () => {
    const db = memoryStore(), store = createStore(db)
    const initial = await store.start(legacy)
    const song = initial.studio.projects[0]
    const recording = await ingestWav(wav(), 'take.wav')
    const withAudio = { ...song, revision: 1, assets: [recording.asset] }
    await store.save(withAudio, 0, [recording])
    const latest = { ...withAudio, revision: 2, name: 'Working version' }
    await store.save(latest, 1)
    const damaged = recording.bytes.slice()
    damaged[44] ^= 1
    const hash = recording.asset.id
    await db.write(tx => failure === 'missing' ? tx.remove('assets', hash) : tx.put('assets', hash, damaged))
    await assert.rejects(store.restore(song.id, 1), failure === 'missing' ? /offline/i : /checksum/i)
    const { studio } = await store.start()
    assert.deepEqual(studio.projects, [latest])
    assert.equal(studio.current, song.id)
    await store.write([{ id: song.id, previousRevision: 2, selection: latest }], undefined, [recording])
    const copy = await store.restore(song.id, 1)
    assert.notEqual(copy.id, song.id)
    assert.equal(copy.name, withAudio.name)
    assert.deepEqual(copy.assets, [recording.asset])
    await store.save(copy, undefined)
    const exported = await unpackSong(await packSong(copy, store.readAsset))
    assert.deepEqual(exported.assets[0].bytes, recording.bytes)
  })
}

test('partial recovery keeps oversized source and verified originals, labels omissions and cannot pass as a complete bundle', async () => {
  const offline = await ingestWav(wav(), 'offline.wav')
  const corrupted = await ingestWav(wav({ channels: 2 }), 'changed.wav')
  const available = await ingestWav(wav({ bits: 24 }), 'good.wav')
  const song = fixture(offline.asset)
  song.assets.push(corrupted.asset, available.asset)
  song.patterns[0].source = 'a'.repeat(4_000_001)
  const read = id => id === offline.asset.id ? undefined : available.bytes
  await assert.rejects(packSong(song, read), /4 MB/i)
  const { blob, omissions } = await recoverSong(song, read)
  const entries = await entriesOf(blob)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(entries['project.json'])), exportProjectV2(song))
  assert.deepEqual(entries['assets/' + available.asset.id + '.wav'], available.bytes)
  assert.equal(Object.keys(entries).filter(key => key.endsWith('.wav')).length, 1)
  const note = new TextDecoder().decode(entries['README.txt'])
  for (const text of [/offline.wav/, /changed.wav/, /4 MB/, /checksum/]) {
    assert.match(note, text)
    assert.match(omissions.join('\n'), text)
  }
  await assert.rejects(unpackSong(blob))
})
