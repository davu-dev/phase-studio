import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileScore } from '../src/studio/score.js'
import { renderPlan, scheduleWindow, playback } from '../src/studio/transport.js'
import { scoreInput } from '../src/studio/song.js'
import { applyBatch } from '../src/studio/edits.js'
import { splitClip, addClip, clipEdit } from '../src/arrange/placements.js'
import { checkLive, copySong, uid, upgradeStudio, createProject } from '../src/project.js'

const asset = { id: 'a'.repeat(64), name: 'Click.wav', format: 'wav', frames: 192000, sampleRate: 48000, channels: 1 }
const track = { id: 'drums', name: 'Drums', color: '#ace', muted: false, solo: false, volume: 1, pan: 0, outputId: 'master' }
const region = { version: 1, trimFrames: { start: 0, end: 192000 }, loop: false, fadeInTicks: 0, fadeOutTicks: 0 }
const clip = { id: 'cut', trackId: track.id, start: 0, length: 7680, offset: 240, assetId: asset.id, region, clock: 'local', muted: false }
const song = clips => ({ mode: 'arrange', bpm: 120, tracks: [track], patterns: [], clips, assets: [asset] })

test('split and seek preserve a recorded impulse', async () => {
  const [left, right] = splitClip(clip, 960, 'right', asset, 120)
  assert.equal(right.offset, 24240)
  const cut = song([left, right])
  const score = await compileScore(scoreInput(cut))
  const [resumed] = score.events({ start: 1920, end: 2880 }, true)
  assert.equal(resumed.sourceFrame, 48240)
  const eventsAtExclusiveEnd = score.events({ start: 7680, end: 7720 }, true)
  assert.equal(eventsAtExclusiveEnd.length, 0)
  const plan = renderPlan(cut, 120, { start: 1920, end: 3840 })
  const [window] = plan.windows(0, 1920)
  const [scheduled] = scheduleWindow(plan, window, [resumed])
  assert.equal(scheduled.duration, 1)
  assert.equal(plan.frames, 44100)
  assert.equal((60240 - scheduled.sourceFrame) * 44100 / 48000, 11025)
})

test('repeated fractional splits keep the original phase and reset on slip', async () => {
  const wav = { ...asset, sampleRate: 44100 }
  let part = { ...clip, offset: 0 }
  for (let i = 1; i <= 32; i++) [, part] = splitClip(part, i, 'cut-' + i, wav, 120)
  assert.equal(part.offset, 735)
  const score = await compileScore(scoreInput({ ...song([part]), assets: [wav] }))
  assert.equal(score.events({ start: 64, end: 65 }, true)[0].sourceFrame, 1470)
})

test('loop wrap resumes exactly once, one-shots end at the trim and overlaps mix independently', async () => {
  const trimmed = { ...region, trimFrames: { start: 240, end: 12240 } }
  const loop = { ...clip, region: { ...trimmed, loop: true } }
  const mix = song([loop, { ...clip, id: 'once', region: trimmed }, { ...clip, id: 'muted', muted: true }])
  const score = await compileScore(scoreInput(mix))
  assert.deepEqual(score.events({ start: 0, end: 240 }).map(e => e.durationTicks), [7680, 480])
  assert.deepEqual(score.events({ start: 240, end: 1440 }), [])
  const plan = playback(mix, 120, { loop: { start: 600, end: 840 } })
  const events = [...plan.windows(0, 480)].flatMap(w => scheduleWindow(plan, w, score.events(w.range, w.resume)))
  assert.deepEqual(events.map(e => [e.sourceFrame, e.start, e.duration]), [[3240, 0, .125], [3240, .125, .125]])
  const [, right] = splitClip(loop, 600, 'right', asset, 120)
  assert.equal(right.offset, 3240)
  assert.throws(() => splitClip(mix.clips[1], 480, 'bad', asset, 120), /trim|recording/)
})

test('independent channels, empty selection, strict region edits and legacy links survive copy', () => {
  const project = createProject('Empty')
  const live = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  const edit = (s, ...edits) => applyBatch(s, { projectId: s.id, revision: s.revision, edits })
  const empty = checkLive(edit(live, { type: 'mode', targetId: live.id, payload: { mode: 'arrange' } },
    { type: 'remove', targetId: live.active }))
  const placed = checkLive(edit(empty, ...[{ asset }, { track }].map(payload => ({ type: 'add', targetId: empty.id, payload })),
    addClip(empty, clip)))
  const copy = checkLive(copySong(placed, uid))
  assert.equal(copy.active, null)
  assert.deepEqual(copy.open, [])
  assert.equal(copy.clips[0].assetId, asset.id)
  assert.equal(copy.clips[0].trackId, copy.tracks[0].id)
  assert.notEqual(copy.tracks[0].id, track.id)
  assert.deepEqual(copy.clips[0].region, region)
  assert.throws(() => edit(copy, { type: 'mode', targetId: copy.id, payload: { mode: 'live' } }))
  for (const change of [{ version: 2 }, { trimFrames: { start: 0, end: 200000 } }, { loop: 1 },
    { fadeInTicks: -1 }, { fadeOutTicks: NaN }, { origin: { ticks: -1, frame: 0, bpm: 120 } }, { data: true }]) {
    const bad = { region: { ...region, ...change } }
    assert.throws(() => edit(placed, clipEdit(clip, bad)))
    assert.throws(() => copySong({ ...placed, clips: [{ ...clip, ...bad }] }, uid))
  }
  const { region: _, muted, clock, ...legacy } = clip
  assert.deepEqual(checkLive(copySong({ ...placed, clips: [legacy] }, uid)).patterns, [])
})

test('a crossfade spans only the audible overlap and preserves gain across a split and seek', async () => {
  const { crossfade, regionAt } = await import('../src/sampler/regions.js')
  const a = { ...clip, length: 3840 }, b = { ...clip, id: 'other', start: 2880, length: 3840 }
  const [first, second] = crossfade(a, asset, b, asset, 120)
  assert.equal(first.fadeOutTicks, 960)
  assert.equal(second.fadeInTicks, 960)
  const [left, right] = splitClip({ ...a, region: first }, 3360, 'cut2', asset, 120)
  assert.equal(regionAt(left, asset, 3000, 120).fades.at(-1).gain, .5)
  assert.equal(regionAt(right, asset, 3360, 120).fades[0].gain, .5)
  assert.equal(regionAt({ ...b, region: second }, asset, 3360, 120).fades[0].gain, .5)
  assert.equal(regionAt(right, asset, 3840, 120), null)
  assert.throws(() => crossfade(a, asset, { ...b, start: 3840 }, asset, 120))
})

test('slip replaces the split origin and only validated settings enter the worker', async () => {
  const project = createProject('Arrange')
  const live = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  const [, right] = splitClip(clip, 960, 'cut2', asset, 120)
  const data = { ...live, ...song([right]), open: [], active: null }
  const slipped = applyBatch(data, { projectId: live.id, revision: 0, edits: [clipEdit(right, { offset: 400 })] })
  const score = await compileScore(scoreInput(slipped))
  assert.equal(score.events({ start: 960, end: 1080 })[0].sourceFrame, 400)
  assert.equal(right.region.origin.frame, 240)
  right.region.origin.bytes = new Uint8Array(32)
  assert.equal(scoreInput(data).clips[0].region.origin.bytes, undefined)
  assert.throws(() => copySong(data, uid))
})

test('soloing an Arrange-only channel never suppresses the Live home channel or its performance capture', async () => {
  const { mixTracks } = await import('../src/project.js')
  const { recordPerformance } = await import('../src/arrange/performance.js')
  const project = createProject('Live')
  project.files[0].code = 's("bd")'
  const live = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  live.tracks.push({ ...track, solo: true })
  assert.deepEqual(mixTracks(live), [live.tracks[0]])
  const base = copySong({ ...live, mode: 'arrange' }, uid)
  const edits = recordPerformance({ start: 0, end: 3840, base, newId: uid },
    [{ tick: 0, song: live, tracks: live.tracks }])
  assert.equal(edits.filter(e => e.payload.clip).length, 1)
})

test('a mixed score uses the executed BPM for audio and skips silent trim tails at a seek', async () => {
  const { newRegion } = await import('../src/sampler/regions.js')
  const part = newRegion('full', asset, track.id, 0, 120)
  assert.equal(part.length, 7680)
  part.region.trimFrames.end = 48001
  const mix = song([part, { id: 'p', trackId: 'synth', patternId: 'notes', start: 0, length: 3840, offset: 0 }])
  mix.patterns = [{ id: 'notes', kind: 'code', name: 'Lead', source: 'setcps(1)\ns("bd")', homeTrackId: 'synth' }]
  const { bpm, events } = await compileScore(scoreInput(mix))
  assert.equal(bpm, 240)
  const resumed = tick => events({ start: tick, end: tick + 10 }, true).filter(e => e.sourceFrame != null)
  assert.equal(resumed(1920)[0].sourceFrame, 24000)
  assert.equal(resumed(3840)[0].sourceFrame, 48000)
  assert.equal(resumed(3841).length, 0)
})
