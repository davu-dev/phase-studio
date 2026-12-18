import { recordPerformance } from '../src/arrange/performance.js'
import { copySong, createProject, exportProjectV2, restoreLive, replaceTempo, liveFiles, uid, upgradeStudio } from '../src/project.js'
import { historyFor } from '../src/studio/history.js'
import { scoreInput } from '../src/studio/song.js'
import { performanceTrace } from '../src/visual/capture.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileScore } from '../src/studio/score.js'
import { ticksAt } from '../src/studio/time.js'
import { playback, renderPlan, scheduleWindow } from '../src/studio/transport.js'
import { exportScore, exportPlayed } from '../src/visual/exportScore.js'
import { pitch } from '../src/visual/code.js'

const bar = 3840
const vocal = { id: 'vox', trackId: 'a', assetId: 'recording', start: bar * 3, length: bar, offset: 0 }
const placement = (id, patternId, start, extra = {}) => ({
  id, patternId, trackId: 'a', start, length: bar, clock: 'local', offset: 0, muted: false, ...extra,
})
const source = (id, source) => ({ id, name: id, kind: 'code', homeTrackId: 'a', source })
const song = {
  mode: 'arrange', bpm: 126, tracks: [{ id: 'a', volume: 0.8 }, { id: 'b', volume: 0.8, muted: true }],
  patterns: [
    source('intro', 'setcpm(128/4)\nnote("c4").s("my_hum").gain(.32)'),
    source('verse', 'note("d4 e4").s("keys").gain(.45)'),
    { id: 'fill', name: 'Fill', kind: 'drums', phrase: { length: bar, swing: 0.4, events: [
      { tick: 240, duration: 240, velocity: 0.7, sound: 'bd', rolls: 3 },
      { tick: 1500, duration: 225, velocity: 0.9, sound: 'sn' },
    ] } },
    source('unused', 'throw Error("never")'),
  ],
  clips: [placement('i', 'intro', 0), placement('v1', 'verse', bar),
    placement('v2', 'verse', bar * 2, { offset: 640, clock: 'song' }), vocal,
    placement('f', 'fill', bar * 4)],
  patches: [{ slug: 'my_hum' }], lanes: [],
}
async function scheduled(song, range) {
  const score = await compileScore(song)
  const plan = song.mode === 'live' ? playback(song, score.bpm) : renderPlan(song, score.bpm, range)
  const [window] = plan.windows(0, range.end - range.start)
  return [score.bpm, scheduleWindow(plan, window, score.events(window.range, window.resume))]
}
function drumGate({ duration, gateLimit, value }, natural) {
  return Math.min(natural, gateLimit, value.clip != null || value.duration != null ? Math.max(0.001, duration) : Infinity)
}
async function normalized(song, range) {
  const [bpm, events] = await scheduled(song, range)
  const trace = events.map(e => {
    const { tick, durationTicks, value: v } = e
    const natural = { bd: 0.72, sn: 0.42, hh: 0.18 }[v.s]
    const gate = natural ? +ticksAt(drumGate(e, natural), bpm).toFixed(8) : durationTicks
    return [tick - range.start, gate, v.note == null ? null : pitch(v.note), v.s, v.gain ?? 1]
  })
  return [bpm, trace]
}
async function exported(code, length) {
  return normalized({ mode: 'live', patterns: [source('portable', code)], bpm: 99 }, { start: 0, end: length })
}

test('exported arrangement preserves silence and phase', async () => {
  for (const range of [{ start: 0, end: bar * 5 }, { start: 317, end: bar * 4 + 1599 }]) {
    const report = await exportScore(song, range)
    const compiledExportTrace = await exported(report.code, range.end - range.start)
    // The static exporter never executes arbitrary code. Compare with
    // playback of just the musical files, excluding the throwing fixture.
    const intendedTrace = await normalized({ ...song, patterns: song.patterns.filter(p => p.id !== 'unused'),
      clips: song.clips.filter(c => c !== vocal) }, range)
    assert.deepEqual(compiledExportTrace, intendedTrace)
    assert.ok(report.dependencies.includes('my_hum'))
    assert.ok(report.omissions.some(item => item.clipId === vocal.id))
    assert.equal(report.files.at(-1).code, 'throw Error("never")')
    assert.equal(report.code, (await exportScore(song, range)).code)
  }
})

test('an unplaced Strudel helper sets the composition tempo without contributing notes', async () => {
  const input = { ...song, patterns: [source('lead', 'note("a3").s("triangle")'), source('helper', 'setcpm(108/4)\ns("hh*8")')],
    clips: [placement('part', 'lead', 0)] }
  const range = { start: 0, end: bar }
  for (const tempoSource of [undefined, 'transport']) {
    const project = { ...input, tempoSource }
    const report = await exportScore(project, range)
    assert.equal(report.count, 1)
    assert.equal(report.bpm, tempoSource ? input.bpm : 108)
    assert.deepEqual(await exported(report.code, bar), await normalized(project, range))
  }
})

test('short crash clips stop at their own edges when imported into unbounded Live playback', async () => {
  const input = { ...song, bpm: 120, patterns: [source('cr', 's("crash")')],
    clips: [placement('c1', 'cr', 0, { length: 240 }), placement('c2', 'cr', bar, { length: 240 })] }
  const range = { start: 0, end: bar + 240, pass: 0 }
  const [, original] = await scheduled(input, range)
  assert.deepEqual(original.map(e => e.gateLimit), [0.125, 0.125])
  const trace = performanceTrace()
  for (const e of original) trace.queue(e, e.start, 0)
  trace.advance(3, {})
  for (const report of [await exportScore(input, range), await exportPlayed({ bpm: 120, events: trace.events() }, range)]) {
    assert.deepEqual(report.omissions, [])
    const [, live] = await scheduled({ mode: 'live', bpm: 99, patterns: [source('copy', report.code)] }, range)
    assert.deepEqual(live.map(e => [e.start, e.value.s, drumGate(e, 1.78)]), [[0, 'crash', 0.125], [2, 'crash', 0.125]])
  }
})

test('short drum steps ring naturally until a clip or selection edge intervenes', async () => {
  const input = { ...song, bpm: 120, patterns: [source('k', 's("bd*16")')], clips: [placement('kick', 'k', 0)] }
  const range = { start: 0, end: 1920 }
  const report = await exportScore(input, range)
  const [, live] = await scheduled({ mode: 'live', bpm: 99, patterns: [source('copy', report.code)] }, range)
  assert.equal(live[0].durationTicks, 240)
  assert.deepEqual(live.map(e => drumGate(e, 0.72)), [0.72, 0.72, 0.72, 0.625, 0.5, 0.375, 0.25, 0.125])
})

test('an unrepresentable sub-millisecond cutoff identifies the affected clip', async () => {
  const input = { ...song, bpm: 120, patterns: [source('cr', 's("crash")')],
    clips: [placement('tiny', 'cr', 0, { length: 1 }), placement('full', 'cr', bar)] }
  const report = await exportScore(input, { start: 0, end: bar * 2 })
  assert.equal(report.count, 1)
  assert.equal(report.omissions[0].clipId, 'tiny')
  assert.match(report.omissions[0].reason, /drum.*(gate|cutoff)/i)
})

test('skip computed layers, muted destinations and empty output without evaluating arbitrary sources', async () => {
  const raw = 'globalThis.accidentalExport = true; note("c4")'
  const report = await exportScore({ ...song, patterns: [source('i', raw), source('v', 's("bd")')],
    clips: [placement('a', 'i', 0), placement('b', 'v', 0, { trackId: 'b' })] }, { start: 0, end: bar })
  assert.equal(globalThis.accidentalExport, undefined)
  assert.equal(report.code, '')
  assert.deepEqual(report.omissions.map(o => o.clipId), ['a', 'b'])
  assert.equal(report.files[0].code, raw)
})

test('explicit played export respects pass and stop, including non-grid timing', async () => {
  const trace = { bpm: 119, events: [
    { pass: 0, tick: 25, durationTicks: 50, value: { s: 'bd' } },
    { pass: 1, tick: 31, durationTicks: 900, value: { note: 'd3', s: 'sine', gain: 0.7 } },
  ] }
  const report = await exportPlayed(trace, { pass: 1, start: 11, end: 520 })
  assert.deepEqual(await exported(report.code, 509), [119, [[20, 489, 50, 'sine', 0.7]]])
})

test('off-grid linked patterns retain offsets and snap mutes on the Live grid', async () => {
  const project = createProject('Phase')
  project.files[0].code = 's("bd*16")'
  const first = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  first.patterns[0].cursor = { version: 1, anchor: 0, head: 3 }
  const base = { ...copySong(first, uid), mode: 'arrange' }
  const { tracks } = first
  const edits = recordPerformance({ start: 50, end: 1930, base, newId: uid }, [
    { tick: 50, song: first, tracks },
    { tick: 1210, tracks: [{ ...tracks[0], muted: true }] },
    { tick: 1660, tracks },
  ])
  const take = historyFor(base).dispatch({ projectId: base.id, revision: 0, edits })
  assert.deepEqual(take.patterns.at(-1).cursor, first.patterns[0].cursor)
  const score = await compileScore(take)
  assert.deepEqual(score.events({ start: 0, end: 1880 }, true).map(e => [e.tick, e.value.s]), [
    [190, 'bd'], [430, 'bd'], [670, 'bd'], [910, 'bd'], [1630, 'bd'], [1870, 'bd'],
  ])
  assert.deepEqual(take.clips.map(c => [c.start, c.length, c.offset]), [[0, 1150, 50], [1630, 250, 1680]])
})

test('linked placements preserve phase, mute gaps and last-write gestures in a single undo', () => {
  const project = createProject('Test')
  project.files[0].code = 's("bd")'
  const first = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  const base = { ...copySong(first, uid), mode: 'arrange' }
  const tracks = (volume, muted = false) => [{ ...first.tracks[0], volume, muted }]
  const second = { ...first, revision: 3, tracks: tracks(0.5),
    patches: [{ ...first.patches[0], cutoff: 1125 }, ...first.patches.slice(1)] }
  const edits = recordPerformance({ start: 0, end: 1730, base, newId: uid }, [
    { tick: 0, song: first, tracks: first.tracks },
    { tick: 475, tracks: tracks(0.6, true) },
    { tick: 475, tracks: tracks(0.5, true) },
    { tick: 730, tracks: tracks(0.5) },
    { tick: 1200, song: second, tracks: second.tracks },
    { tick: 1730, tracks: tracks(0.25) },
  ])
  const history = historyFor(base)
  const take = history.dispatch({ projectId: base.id, revision: 0, edits })
  assert.deepEqual(take.clips.map(c => [c.start, c.length, c.offset]), [[0, 480, 0], [720, 1010, 720]])
  assert.ok(take.clips.every(c => c.trackId === base.tracks[0].id))
  assert.deepEqual(take.patterns.map(p => p.source), ['s("bd")'])
  assert.equal(take.tracks.length, 1)
  const restored = restoreLive(exportProjectV2(take))
  const lane = key => restored.lanes.find(l => l.parameter === key)
  assert.equal(lane('volume').targetId, restored.tracks[0].id)
  assert.deepEqual(lane('volume').points.map(p => [p.tick, p.value]), [[0, 0.85], [475, 0.5]])
  assert.equal(lane('cutoff').targetId, restored.patches[0].id)
  assert.equal(lane('cutoff').points.at(-1).value, 1125)
  assert.notEqual(restored.lanes[0].id, take.lanes[0].id)
  const broken = exportProjectV2(take)
  broken.project.lanes[0].points[0].value = 'invalid'
  assert.throws(() => restoreLive(broken))
  assert.equal(history.undo().clips.length, 0)
  assert.equal(history.current.lanes.length, 0)
})

test('composition report rejects octal tempo, injection and durations over ten minutes', async () => {
  const unsupported = ['setcpm(030)\ns("bd")', 's("bd"); globalThis.exportBug=true']
  const score = { ...song, mode: 'live', patterns: unsupported.map((s, i) => source(String(i), s)) }
  const report = await exportScore(score, { start: 0, end: bar })
  assert.equal(report.code, '')
  assert.equal(report.omissions.length, 2)
  assert.equal(globalThis.exportBug, undefined)
  await assert.rejects(exportScore(score, { start: 0, end: bar * 400 }), /10 minutes/)
  const played = await exportPlayed({ bpm: 120, events: [
    { tick: 0, durationTicks: 50, pass: 0, value: { s: "bd'}); globalThis.exportBug = true" } },
  ] }, { pass: 0, start: 0, end: bar })
  assert.equal(played.omissions.length, 1)
  assert.equal(played.code, '')
})

test('linked patterns with competing declarations and muted originals keep the resolved Live tempo', async () => {
  const project = createProject('Tempo')
  project.bpm = 100
  project.files[0].code = 'setcpm(90/4)\nnote("c4")'
  project.files.push({ ...project.files[0], id: uid(), name: 'tempo.strudel', code: 'setcpm(120/4)\ns("bd")' })
  for (const muted of [false, true]) {
    project.files[1].muted = muted
    const first = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
    const base = { ...copySong(first, uid), mode: 'arrange' }
    assert.equal((await compileScore(first)).bpm, 120)
    const range = { start: 0, end: 7680 }
    const edits = recordPerformance({ ...range, bpm: 120, base, newId: uid }, [
      { tick: 0, song: first, tracks: first.tracks },
    ])
    const take = historyFor(base).dispatch({ projectId: base.id, revision: 0, edits })
    const restored = restoreLive(exportProjectV2(take))
    const original = project.files.map(f => f.code)
    assert.deepEqual(restored.patterns.map(p => p.source), original)
    assert.equal((await compileScore(scoreInput(restored))).bpm, 120)
    assert.equal((await compileScore({ ...restored, mode: 'live' })).bpm, 120)
    const report = await exportScore(restored, range)
    assert.equal((await exported(report.code, range.end))[0], 120)
    assert.deepEqual(replaceTempo({ ...restored, files: liveFiles(restored) }, 140).files.map(f => f.code), original)
    assert.equal((await compileScore({ ...restored, bpm: 140 })).bpm, 140)
  }
})

test('played code carries actual transpose and gain or discloses unsupported sound controls', async () => {
  const trace = performanceTrace()
  const score = await compileScore({ mode: 'live', bpm: 120,
    patterns: [source('p', 'stack(note("c4").speed(2).postgain(.25), s("bd").speed(2))')] })
  const range = { start: 0, end: bar, pass: 0 }
  for (const e of score.events(range)) trace.queue(e, 0, 0)
  trace.advance(1, {})
  const report = await exportPlayed({ bpm: 120, events: trace.events() }, range)
  assert.deepEqual(await exported(report.code, bar), [120, [[0, bar, 72, 'triangle', 0.25]]])
  assert.equal(report.omissions.length, 1)
  assert.match(report.omissions[0].reason, /speed/i)
})

test('played export discloses explicit drum gates and retains plain drums and gated notes', async () => {
  const trace = performanceTrace()
  const score = await compileScore({ mode: 'live', bpm: 120,
    patterns: [source('p', 'stack(s("bd").clip(.01), s("crash").duration(.01), s("hh"), note(60).clip(.5))')] })
  const range = { start: 0, end: bar, pass: 0 }
  for (const e of score.events(range)) trace.queue(e, 0, 0)
  trace.advance(1, {})
  const report = await exportPlayed({ bpm: 120, events: trace.events() }, range)
  assert.equal(report.omissions.length, 2)
  for (const omission of report.omissions) {
    assert.equal(omission.fileId, 'p')
    assert.match(omission.reason, /drum gate/i)
  }
  assert.deepEqual(await exported(report.code, bar), [120, [[0, 345.6, null, 'hh', 1], [0, 1920, 60, 'triangle', 1]]])
})

import { addClip, clipEdit, splitClip } from '../src/arrange/placements.js'
import { mixLevel, mixTracks } from '../src/project.js'

function recordedTake() {
  const project = createProject('Performance')
  project.files[0].code = 'throw Error("must not execute captured source")'
  const live = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  live.bpm = 120
  const [home] = live.tracks
  home.volume = 0.6
  live.tracks.push({ ...home, id: uid(), name: 'Arrange only', solo: true })
  const base = copySong({ ...live, mode: 'arrange' }, uid)
  const played = {
    seconds: 2, inputs: [], tempoHistory: [{ seconds: 0, cycle: 0, cps: 0.5 }],
    events: ['bd', 'sd'].map((s, i) => ({
      fileId: live.patterns[0].id, seconds: i, duration: 0.25, cps: 0.5, value: { s },
      whole: ['0', '1'], part: ['0', '1'],
    })),
  }
  const edits = recordPerformance({ start: 0, end: bar, base, newId: uid, played }, [
    { seconds: 0, song: live, tracks: live.tracks },
    { seconds: 0.5, tracks: [{ ...home, volume: 0.3 }, live.tracks[1]] },
    { seconds: 1, song: { ...live, revision: 2, patterns: [{ ...live.patterns[0], source: 's("sd")' }] },
      tracks: [{ ...home, volume: 0.3 }, live.tracks[1]] },
  ])
  return historyFor(base).dispatch({ projectId: base.id, revision: 0, edits })
}

test('an Arrange-only solo left behind in Live cannot silence a played take', () => {
  const take = recordedTake()
  assert.equal(mixLevel(take.tracks[0], mixTracks(take)), 1)
  assert.deepEqual(take.clips[0].performance.mix, [{ seconds: 0, volume: 0.6 }, { seconds: 0.5, volume: 0.3 }])
})

test('repeat, duplicate and split keep played notes and mixer state through restore', async () => {
  const take = recordedTake()
  const [clip] = take.clips
  const [left, right] = splitClip(clip, 1920, uid())
  const edits = [
    clipEdit(clip, { length: left.length }), addClip(take, right),
    addClip(take, { ...clip, id: uid(), start: clip.length }),
    addClip(take, { ...right, id: uid(), start: 9000 }),
  ]
  const edited = historyFor(take).dispatch({ projectId: take.id, revision: take.revision, edits })
  const restored = restoreLive(exportProjectV2(edited))
  assert.deepEqual(restored.clips[0].performance.revisions, [
    { seconds: 0, revision: 0 }, { seconds: 1, revision: 2, source: 's("sd")' },
  ])
  assert.deepEqual(restored.clips.map(c => c.offset), [0, 1920, 0, 1920])
  const score = await compileScore(scoreInput(restored))
  const events = score.events({ start: 0, end: 11000 }, true)
  assert.deepEqual(events.map(e => [e.tick, e.volume ?? e.value.s]), [
    [0, 0.6], [0, 'bd'], [960, 0.3], [1920, 0.3], [1920, 'sd'],
    [3840, 0.6], [3840, 'bd'], [4800, 0.3], [5760, 'sd'], [9000, 0.3], [9000, 'sd'],
  ])
})
