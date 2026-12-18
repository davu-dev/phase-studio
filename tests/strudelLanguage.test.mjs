import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createProject, newFile, upgradeStudio, uid, restoreLive, exportProject } from '../src/project.js'
import { scoreInput } from '../src/studio/song.js'
import { createRuntime, startLanguage } from '../src/strudel/evaluate.js'
import { applyBatch } from '../src/studio/edits.js'

const pin = JSON.parse(readFileSync(new URL('./compat/reference.lock.json', import.meta.url))).commit
const set = [
  {
    id: 'pre',
    name: 'helpers.js',
    source: "const lead = x=>note(x).s('sine')\r\nconst accent = register('accent', (n,p)=>p.gain(n))",
  },
  {
    id: 'main',
    name: 'song.strudel',
    source: 'melody: lead("a3 [c4 e4]").accent(.3)\n_bass: s("bd")\nkeys: chord("C^7 Dm7").voicing()',
  },
]
test('raw sets preserve shared definitions and source', async (t) => {
  const old = createProject('Original')
  old.files = set.map((f) => ({ ...newFile(f.name), id: f.id, code: f.source }))
  old.active = 'main'
  old.open = ['pre', 'main']
  const song = upgradeStudio({ projects: [old], current: old.id }, uid).projects[0]
  assert.equal(song.profile, 'strudel')
  assert.throws(() => applyBatch(song, {
    projectId: old.id,
    revision: 0,
    edits: [{ type: 'profile', targetId: old.id, payload: { profile: 'phase' } }],
  }))
  assert.equal(song.mode, 'live')
  assert.equal(song.runtimePin, pin)
  song.patterns[0].cursor = { version: 1, anchor: 2, head: 5 }
  const copy = restoreLive(exportProject(song))
  assert.equal(copy.profile, 'strudel')
  assert.deepEqual(copy.patterns[0].cursor, song.patterns[0].cursor)
  for (const [i, original] of set.entries()) {
    const restored = copy.patterns[i]
    assert.equal(restored.source, original.source)
    assert.equal(restored.name, original.name)
  }
  assert.equal(scoreInput(copy).runtimePin, pin)
  assert.throws(() => restoreLive(exportProject({ ...song, runtimePin: 'other' })), /pin/i)
  assert.throws(() => restoreLive(exportProject({ ...song, profile: 'typo' })), /profile/i)
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  const actual = await runtime.evaluate(set)
  const reference = { layers: ['melody', 'keys'] }
  assert.deepEqual(actual.layers, reference.layers)
  const lastGood = await runtime.query({ start: 0, end: 1 })
  assert.equal(lastGood.events.length, 12)
  assert.equal(lastGood.events[0][2].gain, 0.3)
  await assert.rejects(runtime.evaluate([...set, { id: 'bad', name: 'oops.js', source: '// foo\n$: note(' }]), {
    fileId: 'bad',
    line: 2,
  })
  const afterFailure = await runtime.query({ start: 0, end: 1 })
  assert.deepEqual(afterFailure.events, lastGood.events)
})

test('new candidates discard registrations and async work without losing the last set', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  await runtime.evaluate("register('customNote', (n,p)=>p.gain(n)); note(60).customNote(2)")
  await assert.rejects(runtime.evaluate('note(60).customNote(2)'), /customNote/)
  assert.equal((await runtime.query({ start: 0.25, end: 0.5 })).events[0][2].gain, 2)
  const superseded = assert.rejects(runtime.evaluate('await new Promise(()=>{})'), { name: 'AbortError' })
  await runtime.evaluate('s("a b c d").stepearly(1)')
  await superseded
  const { events, parts } = await runtime.query({ start: 0.125, end: 0.5 })
  assert.deepEqual(
    events.map((e) => e[2].s),
    ['a', 'd'],
  )
  assert.deepEqual(parts, [
    ['1/4', '1/2'],
    ['1/8', '1/4'],
  ])
})

test('pinned aliases, alternate notation, prelude and reproducible signals', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  const events = async (code) => {
    await runtime.evaluate(code)
    return (await runtime.query({ start: 0, end: 1 })).events.map((e) => e[2])
  }
  assert.equal((await events("s('hh*2')")).length, 1)
  assert.equal((await events('mondolang`s [bd sd] # gain .5`')).length, 2)
  assert.equal((await events("mondi('bd sd').s()")).length, 2)
  assert.equal((await events('await initTidal(); tidal`d1 $ fast 2 $ s "bd sd"`')).length, 4)
  assert.equal((await events('note("c4").piano().ratchet()'))[0].s, 'piano')
  assert.equal((await events('i("0 1 2").tune("hexany15")')).length, 3)
  const code = 'note("c4*8").gain(rand).pan(sine).sometimes(rev)'
  assert.deepEqual(await events(code), await events(code))
})

test('the default runtime uses literal single quotes and shared helpers', async (t) => {
  assert.throws(() => createRuntime('other'), /pin/i)
  const runtime = createRuntime()
  t.after(() => runtime.dispose())
  await runtime.evaluate([{ source: "const hit = s('hh*2')" }, { source: 'drums: hit' }])
  const { events } = await runtime.query({ start: 0, end: 1 })
  assert.deepEqual(events.map(event => event[2].s), ['hh*2'])
})

test('a blank tab never takes the mixer channel of an unlabeled pattern', async (t) => {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  const patterns = [
    { id: 'lead', homeTrackId: 'lead-track', kind: 'code', source: 'note(60)' },
    { id: 'blank', homeTrackId: 'blank-track', kind: 'code', source: '  ' },
  ]
  await session.request({ song: scoreInput({ mode: 'live', bpm: 120, patterns }) })
  const reset = { cycle: 0, seconds: 0, cps: .5 }
  for (const live of [true, false]) {
    const { events } = await session.request({ timing: { reset, seconds: .2, live } })
    assert.deepEqual(events.map(e => [e.fileId, e.trackId]), [['lead', 'lead-track']])
  }
})

test('diagnostics identify a mini syntax error in the second file', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  await assert.rejects(runtime.evaluate([set[0], { ...set[1], source: '// a\n// b\n$: s("[bd")' }]), {
    fileId: 'main',
    line: 3,
  })
})

test('concurrent arcs never steal replies and missing ports fail promptly', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  await runtime.evaluate('note("<a3 g4>")')
  const results = await Promise.all([0, 1].map((start) => runtime.query({ start, end: start + 1 })))
  assert.deepEqual(
    results.map((r) => r.events[0][2].note),
    ['a3', 'g4'],
  )
  await assert.rejects(runtime.evaluate("samples('example'); note(60)"), /sample host/i)
})

test('file markers, diagnostic lines and library pins belong to each source', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  await runtime.evaluate([
    { id: 'notes', name: 'notes.js', source: 'const melody = note("a3 e4")' },
    { id: 'part', name: 'main.js', source: 'lead: melody.s("sine")' },
  ])
  const { events, owners } = await runtime.query({ start: 0, end: 1 })
  assert.deepEqual(owners, [
    { fileId: 'part', layer: 'lead' },
    { fileId: 'part', layer: 'lead' },
  ])
  assert.deepEqual(events[0][3].map((x) => x.fileId).sort(), ['notes', 'part'])
  await assert.rejects(runtime.evaluate([set[0], { ...set[1], source: '// note\n$: missingVoice()' }]), {
    fileId: 'main',
    line: 2,
  })
  await runtime.evaluate('const { edoScale }=await import(\'@strudel/edo\'); edoScale("C:LLsLLL:3:1",n(0))')
  assert.equal((await runtime.query({ start: 0, end: 1 })).events[0][2].edo, 16)
  await assert.rejects(runtime.evaluate("await import('unapproved-library')"), /unapproved-library.*pinned/)
})

test('local names that collide with pinned sounds are previewed before playback', async () => {
  const { conflicts } = await import('../src/strudel/profile.js')
  assert.deepEqual(
    conflicts({ patches: [{ slug: 'gm_trumpet' }], instruments: [{ slug: 'custom_layer', zones: [{ slug: 'bd' }] }] }),
    ['gm_trumpet', 'bd'],
  )
})

test('a failed first query leaves the prior set active', async (t) => {
  const runtime = createRuntime(pin)
  t.after(() => runtime.dispose())
  const arc = { start: 0, end: 1 }
  await runtime.evaluate('note("a3")')
  const last = await runtime.query(arc)
  await runtime.evaluate("note(60).fmap(()=>{throw Error('bad mapping')})")
  await assert.rejects(runtime.query(arc), /bad mapping/)
  assert.deepEqual(await runtime.query(arc), last)
})

test('captured shared revisions cannot overwrite an earlier take layer', async () => {
  const { createStrudelSet, copySong } = await import('../src/project.js')
  const { recordPerformance } = await import('../src/arrange/performance.js')
  const first = createStrudelSet('Take', [newFile('main.strudel', 'lead: note(60)')])
  const second = applyBatch(first, {
    projectId: first.id,
    revision: 0,
    edits: [{ type: 'code', targetId: first.patterns[0].id, payload: { source: 'lead: note(62)' } }],
  })
  const base = { ...copySong(first, uid), mode: 'arrange' }
  const changes = [first, second].map((song, i) => ({ tick: i * 3840, song, tracks: song.tracks }))
  const take = { start: 0, end: 7680, base, bpm: 120, newId: uid }
  assert.throws(() => recordPerformance(take, changes), /Strudel.*revisions.*Create captured phrase/)
  assert.ok(recordPerformance(take, changes.slice(0, 1)).some((e) => e.payload.clip))
})
