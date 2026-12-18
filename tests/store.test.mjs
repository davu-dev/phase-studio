import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createProject, restoreLive, withStarter, upgradeStudio, uid } from '../src/project.js'
import { createStore } from '../src/platform/store.js'
import { memoryStore } from './helpers/memoryStore.mjs'

function legacy() {
  const first = createProject('Night')
  return withStarter({ current: first.id, projects: [first] })
}

test('interrupted migration retries safely and concurrent starts preserve existing IDs', async () => {
  const db = memoryStore()
  const raw = legacy()
  db.interrupt()
  await assert.rejects(createStore(db).start(() => raw), /interrupted/i)
  assert.deepEqual(await createStore(db).list(), [])
  const [a, b] = await Promise.all([1, 2].map(() => createStore(db).start(() => raw)))
  assert.equal(a.studio.current, raw.current)
  assert.equal(a.studio.starterVersion, raw.starterVersion)
  assert.deepEqual(a.studio.projects.map(p => p.name), ['Language', 'Night'])
  assert.deepEqual(b, a)
  assert.deepEqual(await createStore(db).start(() => assert.fail('read v1 again')), a)
})

test('a stale tab cannot overwrite an edit or resurrect a deleted song', async () => {
  const db = memoryStore(), a = createStore(db), b = createStore(db)
  const { studio } = await a.start(legacy)
  const song = studio.projects[0], id = song.id
  const lastGood = { ...song, name: 'Sunrise', revision: 7 }
  await a.save(lastGood, 0, [])
  await assert.rejects(b.save({ ...song, revision: 10 }, 0, []), /conflict/i)
  await assert.rejects(b.save({ ...song, revision: 7 }, 7, []), /revision/i)
  await assert.rejects(b.write([{ id, previousRevision: 0, remove: true }]), /conflict/i)
  assert.deepEqual(await b.load(id), lastGood)
  await a.write([{ id, previousRevision: 7, remove: true }])
  await assert.rejects(b.save({ ...song, revision: 8 }, 7, []), /conflict/i)
  assert.equal(await b.load(id), undefined)
})

test('a competing draft or failed save cannot clear the last recoverable code', async () => {
  const db = memoryStore(), store = createStore(db)
  const { studio } = await store.start(legacy)
  const song = studio.projects[0], id = song.id
  const draft = { projectId: id, targetId: song.active, revision: 0, source: '', token: 'first' }
  await store.write([{ id, previousRevision: 0, draft }])
  await assert.rejects(store.write([{ id, previousRevision: 0, draft: { ...draft, token: 'second' } }]), /conflict/i)
  await assert.rejects(store.save({ ...song, revision: 1 }, 0), /conflict/i)
  const batch = [{ id, previousRevision: 0, previousToken: 'first', song: { ...song, revision: 1 } }]
  db.interrupt()
  await assert.rejects(store.write(batch), /interrupted/i)
  assert.deepEqual((await store.start()).drafts, [draft])
  assert.equal((await store.load(id)).revision, 0)
  await store.write(batch)
  assert.deepEqual((await store.start()).drafts, [])
})

test('ten latest settled checkpoints restore as independent songs and preserve shared bytes', async () => {
  const store = createStore(memoryStore())
  const { studio } = await store.start(legacy)
  const song = studio.projects[0], id = song.id
  const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const asset = { id: hash, frames: 3, sampleRate: 44100, channels: 1 }
  const withAsset = { ...song, revision: 1, assets: [asset] }
  await assert.rejects(store.save(withAsset, 0, []), /asset/i)
  await assert.rejects(store.save(withAsset, 0, [{ id: hash, bytes: new Uint8Array(3) }]), /hash/i)
  assert.equal((await store.load(id)).revision, 0)
  await Promise.all([
    store.save(withAsset, 0, [{ id: hash, bytes: new TextEncoder().encode('abc') }]),
    store.save({ ...song, name: 'Take 2', revision: 2 }, 1),
  ])
  assert.equal((await store.load(id)).revision, 2)
  for (let revision = 3; revision <= 12; revision++)
    await store.save({ ...song, name: 'Take ' + revision, revision }, revision - 1)
  assert.deepEqual((await store.history(id)).map(r => r.revision), [12,11,10,9,8,7,6,5,4,3])
  const copy = await store.restore(id, 3)
  assert.notEqual(copy.id, id)
  assert.notEqual(copy.active, song.active)
  assert.equal(copy.name, 'Take 3')
  assert.equal((await store.load(id)).name, 'Take 12')
  assert.equal(new TextDecoder().decode(await store.readAsset(hash)), 'abc')
})

test('Live restore rejects ambiguous channels, invalid tabs, duplicate selectors and unavailable features', () => {
  const song = upgradeStudio(legacy(), uid).projects[0]
  for (const damage of [
    p => p.patterns[0].homeTrackId = p.patterns[1].homeTrackId,
    p => p.open = [],
    p => p.open.push(p.active),
    p => p.patches[0].slug = p.patches[1].slug,
    p => p.patches[0].slug = 'bd',
    p => p.mode = 'unknown',
    p => {
      p.mode = 'arrange'
      p.loop = { start: 3840, end: 3840 }
    },
    p => p.tracks[0].pan = 1.01,
    p => p.patterns[0].instrumentId = p.patches[0].id,
    p => p.patterns[0].name = p.patterns[1].name,
  ]) {
    const project = structuredClone(song)
    damage(project)
    assert.throws(() => restoreLive({ type: 'phase-project', version: 2, project }))
  }
})

test('a late acknowledgment never clears a newer edit or changes its expected previous revision', async () => {
  const { autosave } = await import('../src/platform/autosave.js')
  const db = memoryStore(), store = createStore(db)
  const initial = await store.start(legacy)
  const current = initial.studio.current
  const snapshot = revision => ({
    ...initial.studio,
    projects: initial.studio.projects.map(song => song.id === current ? { ...song, revision } : song),
  })
  const gate = Promise.withResolvers()
  const states = []
  const queue = autosave(store, initial, value => states.push(value))
  db.read(() => gate.promise)
  queue.stage(snapshot(2), [], true)
  queue.stage(snapshot(12), [], true)
  gate.resolve()
  await queue.flush()
  assert.equal((await store.load(current)).revision, 12)
  assert.deepEqual((await store.history(current)).map(v => v.revision), [12, 2, 0])
  assert.equal(states.slice(0, -1).some(s => s.saved), false)
  assert.ok(states.at(-1).saved)
})

test('an invalid legacy Live layout does not mark migration complete', async () => {
  const store = createStore(memoryStore())
  const raw = legacy()
  raw.projects[0].open = []
  await assert.rejects(store.start(() => raw), /tabs/i)
  assert.deepEqual(await store.list(), [])
})

test('a missing latest checkpoint prevents silently trusting a partial migration', async () => {
  const db = memoryStore(), store = createStore(db)
  const { studio } = await store.start(legacy)
  await db.write(tx => tx.remove('revisions', [studio.current, 0]))
  await assert.rejects(store.start(legacy), /checkpoint/i)
  assert.equal((await store.load(studio.current)).name, 'Night')
})

test('corrupt project data cannot be overwritten by a tab with a matching revision', async () => {
  const db = memoryStore(), store = createStore(db)
  const { studio } = await store.start(legacy)
  const song = studio.projects[0]
  const damaged = { ...song, patterns: null }
  await db.write(tx => tx.put('projects', song.id, damaged))
  await assert.rejects(store.save({ ...song, revision: 1 }, 0), /patterns/)
  assert.deepEqual(await store.load(song.id), damaged)

  const divergent = structuredClone(song)
  divergent.patterns[0].source = 's("rim")'
  await db.write(tx => tx.put('projects', song.id, divergent))
  await assert.rejects(store.start(), /checkpoint/i)
  await assert.rejects(store.save({ ...song, revision: 1 }, 0), /checkpoint/i)
  await assert.rejects(store.write([{ id: song.id, previousRevision: 0, remove: true }]), /checkpoint/i)
  assert.deepEqual(await store.load(song.id), divergent)
})

test('tabs, cursors and sound selection survive reload without changing checkpoint source', async () => {
  const store = createStore(memoryStore())
  const { studio } = await store.start(legacy)
  const song = studio.projects[0], id = song.id
  const active = song.patterns[1].id
  const selection = { active, open: [active], sound: song.patches[1].id }
  const cursor = { version: 1, anchor: 1, head: 2 }
  const pattern = { ...song.patterns[1], cursor }
  await store.write([{ id, previousRevision: 0, selection: {
    ...selection, patterns: [{ ...pattern, source: 'draft' }],
  } }])
  const reopened = (await store.start()).studio.projects[0]
  assert.deepEqual(reopened, { ...song, ...selection, patterns: song.patterns.map(p => p.id === active ? pattern : p) })
  await store.save({ ...reopened, revision: 1 }, 0)
  assert.equal((await store.load(id)).revision, 1)
})

test('a detached asset rejects asynchronously without blocking the next save', async () => {
  const store = createStore(memoryStore())
  const { studio } = await store.start(legacy)
  const song = { ...studio.projects[0], revision: 1 }
  const bytes = new ArrayBuffer(3)
  structuredClone(bytes, { transfer: [bytes] })
  await assert.rejects(store.save(song, 0, [{ id: 'unused', bytes }]), TypeError)
  await store.save(song, 0)
  assert.equal((await store.load(song.id)).revision, 1)
})

test('a late save failure keeps pending edits and drafts but excludes unchanged songs and selections', async () => {
  const { autosave } = await import('../src/platform/autosave.js')
  const initial = await createStore(memoryStore()).start(legacy)
  const [first, second] = initial.studio.projects
  const gate = Promise.withResolvers()
  const queue = autosave({ write: () => gate.promise }, initial, () => {})
  const next = { ...initial.studio, current: first.id, projects: [{ ...first, revision: 1 }, second] }
  queue.stage(next, [])
  const switched = { ...next, current: second.id, projects: [next.projects[0], { ...second, sound: second.patches[1].id }] }
  queue.stage(switched, [])
  const result = queue.flush()
  gate.reject(Error('Quota exceeded'))
  await result
  assert.deepEqual(queue.pendingSongs(), new Set([first.id]))
  queue.stage(switched, [{ projectId: second.id, targetId: second.active, source: 's("sd")', revision: 0, token: 'new' }])
  assert.deepEqual(queue.pendingSongs(), new Set([first.id, second.id]))
})
