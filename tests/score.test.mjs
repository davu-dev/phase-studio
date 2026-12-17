import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileScore } from '../src/studio/score.js'
import { secondsAt, ticksAt } from '../src/studio/time.js'
import { scoreInput } from '../src/studio/song.js'
import { compilePatterns } from '../src/engine-patterns.js'
import { starterParts } from '../src/language.js'
import { trace } from './helpers/trace.mjs'

const pattern = (id, source) => ({ id, name: id + '.strudel', homeTrackId: id + '-home', kind: 'code', source })
const placement = (id, patternId, options) => ({
  id, patternId, trackId: id + '-track', start: 3840, length: 3840, offset: 0, clock: 'local', muted: false, ...options,
})
const arrange = (patterns, clips) => ({ mode: 'arrange', bpm: 120, patterns, clips, assets: [] })

test('one continuous query equals adjacent windows', async () => {
  const song = arrange([
    pattern('lead', 'note("<c3 g3>")'),
    pattern('kick', 's("bd")'),
    pattern('invalid', 'note('),
  ], [
    placement('local', 'lead'), placement('global', 'lead', { clock: 'song' }),
    placement('beat', 'kick', { start: 0, length: 7680 }),
  ])
  const { events } = await compileScore(song)
  assert.equal(secondsAt(3840, 120), 2)
  assert.equal(ticksAt(2, 120), 3840)
  assert.deepEqual(events({start: 0, end: 7680}, false), [
    ...events({start: 0, end: 3840}, false), ...events({start: 3840, end: 7680}, false)
  ])
  const [localFirst, globalFirst, drum] = events({ start: 3840, end: 7680 })
  assert.equal(localFirst.value.note, 'c3')
  assert.equal(globalFirst.value.note, 'g3')
  assert.equal(localFirst.trackId, 'local-track')
  assert.equal(globalFirst.fileId, 'lead')
  assert.equal(drum.value.s, 'bd')
  assert.equal(drum.tick, 3840)
  assert.deepEqual(events({ start: 7680, end: 7800 }, true), [])
})

test('linked and muted placements compile once in pattern order and add their offsets', async t => {
  globalThis.phaseEvaluations = 0
  t.after(() => { delete globalThis.phaseEvaluations })
  const song = arrange([
    pattern('lead', 'globalThis.phaseEvaluations++\nsetcps(1)\nconst part = note("<c3 g3>")\n$: part'),
    pattern('muted', 'const part = 15\nsetcpm(2 * part)\ns("sd")'),
  ], [
    placement('mute', 'muted', { muted: true }),
    placement('a', 'lead', { offset: 3840 }),
    placement('b', 'lead', { offset: 3840, clock: 'song' }),
  ])
  const score = await compileScore(song)
  assert.equal(score.bpm, 120)
  assert.equal(score.tempoFileId, 'muted')
  assert.equal(globalThis.phaseEvaluations, 1)
  const notes = score.events({ start: 3840, end: 4100 })
  assert.deepEqual(notes.map(e => e.value.note), ['g3', 'c3'])
  assert.ok(notes[0].locations.some(({ start, end }) => song.patterns[0].source.slice(start, end) === 'g3'))
})

test('clipped chord resumes once, respecting offsets, gate ends and pitched drum names', async () => {
  const { events } = await compileScore(arrange([
    pattern('lead', 'stack(note("[c3,e3]").clip(.75), s("bd").note("c2"), note("g3").dur(.25))'),
  ], [placement('a', 'lead', { offset: 960, length: 1600 })]))
  const first = events({ start: 3800, end: 4000 })
  assert.deepEqual(first.map(e => [e.value.note, e.tick, e.durationTicks]), [['c3', 3840, 1600], ['e3', 3840, 1600]])
  assert.deepEqual(events({ start: 4000, end: 4200 }), [])
  assert.deepEqual(events({ start: 4000, end: 4200 }, true).map(e => e.durationTicks), [1440, 1440])
})

test('long .clip and .dur may hold past the nominal end of their notes', async () => {
  const { events } = await compileScore(arrange([
    pattern('lead', 'stack(note("c3 ~").clip(1.5), note("d3 ~").duration(1), s("bd ~").clip(2))'),
  ], [placement('a', 'lead', { start: 0 })]))
  const resumed = events({ start: 2400, end: 2700 }, true)
  assert.deepEqual(resumed.map(e => [e.value.note, e.durationTicks]), [['c3', 480], ['d3', 1440]])
  assert.deepEqual(events({ start: 2880, end: 3500 }, true).map(e => e.value.note), ['d3'])
})

test('audio-only placements resume in original frames and stop at media or clip end', async () => {
  const song = arrange([], [{ id: 'take', trackId: 'voice', assetId: 'wav', start: 960, offset: 100, length: 7680 }])
  song.assets.push({ id: 'wav', frames: 44200, sampleRate: 44100, bytes: new Uint8Array(8) })
  song.clips[0].data = new ArrayBuffer(8)
  const input = scoreInput(song)
  assert.deepEqual(input.assets, [{ id: 'wav', frames: 44200, sampleRate: 44100 }])
  assert.ok(!('data' in input.clips[0]))
  const { bpm, events } = await compileScore(input)
  assert.equal(bpm, 120)
  assert.equal(events({ start: 0, end: 1440 })[0].sourceFrame, 100)
  assert.deepEqual(events({ start: 1440, end: 1920 }), [])
  assert.deepEqual(events({ start: 1920, end: 2200 }, true), [{
    trackId: 'voice', clipId: 'take', sourceFrame: 22150, tick: 1920, durationTicks: 960,
    value: { assetId: 'wav' }, locations: [],
  }])
  assert.deepEqual(events({ start: 2880, end: 3000 }, true), [])
})

test('fractional subdivisions remain disjoint across irregular tick windows', async () => {
  const { events } = await compileScore(arrange([pattern('hat', 's("hh*7")')], [placement('a', 'hat', { start: 17 })]))
  const full = events({ start: 17, end: 3857 })
  assert.equal(full.length, 7)
  assert.equal(full[1].tick, 17 + 3840 / 7)
  assert.equal(full[1].durationTicks, 3840 / 7)
  const split = 566
  const left = events({ start: 17, end: split })
  const right = events({ start: split, end: 3857 })
  assert.ok(left.every(e => e.tick < split))
  assert.ok(right.every(e => e.tick >= split))
  assert.deepEqual(full, [...left, ...right])
})

test('combined placements share the 2048 event limit', async () => {
  const clips = Array.from({ length: 33 }, (_, i) => placement('p' + i, 'hat'))
  const patterns = [pattern('hat', 's("hh*64")')]
  const range = { start: 3840, end: 7680 }
  const atLimit = await compileScore(arrange(patterns, clips.slice(0, 32)))
  assert.equal(atLimit.events(range).length, 2048)
  const { events } = await compileScore(arrange(patterns, clips))
  assert.throws(() => events(range), /Too many simultaneous events/)
})

test('Live trace agrees with the legacy deterministic fixtures in seconds, including calculated tempo', async () => {
  for (const parts of [
    starterParts,
    [['drums', 'setcpm(120 / 4)\nconst layer = s("bd*4")\n$: layer\n$: s("~ sd ~ sd")'],
      ['lead', 'const layer = n("0 2 4 6").scale("F3:minor")\n$: layer.s("glass_pluck").clip(.5)']],
    [['main', 'setcps(1)\nstack(s("bd ~ [sd bd] hh*2").bank("tr909"), note("<c3 g3>").s("saw").lpf(900).delay(.2))']],
    [['main', 'stack(note("c3").slow(2), s("bd"))']],
    [['main', 'note("c3").early(0.25)']],
  ]) {
    const patterns = parts.map(([id, source]) => pattern(id, source))
    const legacy = await compilePatterns(parts.map(([id, code]) => ({ id, name: id, code })), 90)
    const expected = legacy.query(0, 4)
    const score = await compileScore({ mode: 'live', bpm: 90, patterns })
    assert.equal(score.bpm, legacy.bpm)
    const events = score.events({ start: 0, end: 15360 })
    assert.deepEqual(trace(events, score.bpm), trace(expected, legacy.bpm))
    assert.ok(events.every(e => e.trackId === e.fileId + '-home' && !('clipId' in e)))
    assert.ok(score.events({ start: 384000, end: 387840 }).length)
  }
})

test('the exact boundary 123/3840 stays on tick 123 even when converted in a larger window', async () => {
  const { events } = await compileScore({ mode: 'live', bpm: 120, patterns: [pattern('hat', 's("~@123 hh@3717")')] })
  const full = events({ start: 0, end: 3840 })
  assert.equal(full[0].tick, 123)
  assert.deepEqual(full, events({ start: 123, end: 3840 }))
  assert.deepEqual(events({ start: 0, end: 123 }), [])
})

test('the score worker reports executed tempo overrides and propagates source diagnostics', async t => {
  const { port1, port2 } = new MessageChannel()
  globalThis.self = globalThis
  t.after(() => {
    port1.close()
    port2.close()
    delete globalThis.onmessage
    delete globalThis.self
    delete globalThis.document
  })
  await import('../src/engine-worker.js')
  self.onmessage({ ports: [port1] })
  const send = data => new Promise(resolve => {
    port2.onmessage = response => resolve(response.data)
    port2.postMessage(data)
  })
  const patterns = [pattern('lead', 'setcps(.5)\nn("0").scale("BadScale")'), pattern('unused', 'setcps(1)')]
  const song = scoreInput(arrange(patterns, [placement('a', 'lead')]))
  assert.deepEqual(await send({ song }), { result: { bpm: 120, tempoFileId: 'lead' } })
  const diagnostic = await send({ range: { start: 3840, end: 7680 } })
  assert.equal(diagnostic.fileId, 'lead')
  assert.match(diagnostic.error, /BadScale/)
})

test('seeks and split offsets keep synth gates without retriggering indexed drums or fallback clicks', async () => {
  const source = `stack(
    n("60").s("sine"), s("pad"), s("gm_flute"), s("my_synth").n(62),
    s("bd").n(1), s("cp").note("c4"), s("missing").n(60), s("silence")
  ).slow(2)`
  const song = arrange([pattern('lead', source)], [
    placement('whole', 'lead', { start: 0, length: 7680 }),
    placement('right', 'lead', { offset: 3840 }),
  ])
  song.patches = [{ slug: 'my_synth', data: new ArrayBuffer(8) }]
  const input = scoreInput(song)
  assert.equal(input.patches, undefined)
  assert.deepEqual(input.patchSlugs, ['my_synth'])
  const expected = ['sine', 'pad', 'gm_flute', 'my_synth']
  for (const data of [song, input]) {
    const { events } = await compileScore(data)
    const right = events({ start: 3840, end: 4000 })
    assert.deepEqual(right.map(e => e.value.s), expected)
    assert.ok(right.every(e => e.clipId === 'right' && e.durationTicks === 3840))
    const held = events({ start: 5760, end: 6000 }, true)
    assert.deepEqual(held.map(e => e.value.s), [...expected, ...expected])
    assert.ok(held.every(e => e.tick === 5760 && e.durationTicks === 1920))
  }
})
