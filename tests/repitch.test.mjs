import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addClip, clipEdit } from '../src/arrange/placements.js'
import { checkLive, createProject, uid, upgradeStudio } from '../src/project.js'
import { checkRegion, crossfade, newRegion, regionAt, regionMode, resizeRegion, splitRegion } from '../src/sampler/regions.js'
import { gridFor } from '../src/studio/conductor.js'
import { applyBatch } from '../src/studio/edits.js'
import { compileScore } from '../src/studio/score.js'
import { exportProjectV2, restoreProjectV2, scoreInput } from '../src/studio/song.js'

const wav = { id: 'a'.repeat(64), name: 'Stretch.wav', format: 'wav', frames: 96000, sampleRate: 48000, channels: 1 }
const clip = newRegion('source', wav, 'drums', 0, 120)
const resize = (c, n, mode, clock = 120) => ({ ...c, ...resizeRegion(c, wav, clock, n, mode) })
const events = async (c, tempoMap) => (await compileScore(scoreInput({
  mode: 'arrange', bpm: 120, assets: [wav], clips: [c], patterns: [], tempoMap,
}))).events
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)

test('repitch fits one traversal, preserves source and exposes native trim and loop again', async () => {
  const half = resize(clip, 7680, 'repitch')
  assert.equal(regionMode(clip), 'trim')
  assert.equal(half.region.playbackRate, .5)
  assert.equal(regionAt(half, wav, 5760, 120).sourceFrame, 72000)
  assert.equal(regionAt(half, wav, 7680, 120), null)
  const resumed = (await events(half))({ start: 5760, end: 7680 }, true)[0]
  assert.deepEqual([resumed.sourceFrame, resumed.durationTicks], [72000, 1920])
  const double = resize(half, 1920)
  assert.equal(double.region.playbackRate, 2)
  assert.equal(regionAt(double, wav, 960, 120).sourceFrame, 48000)
  assert.equal(regionAt(resize(half, 7680, 'trim'), wav, 5760, 120), null)
  const repeated = resize(half, 7680, 'loop')
  assert.equal(regionMode(repeated), 'loop')
  assert.equal(regionAt(repeated, wav, 5760, 120).sourceFrame, 48000)
  assert.equal(resize(repeated, 7680, 'repitch').region.playbackRate, .5)
})

test('repitch follows the actual cropped span and rebases fractional split origins', () => {
  const original = { ...clip, offset: 100, length: 1920 }
  const slow = resize(original, 3840, 'repitch')
  assert.equal(regionAt(slow, wav, 0, 120).frames, 48000)
  assert.equal(regionAt(slow, wav, 0, 60).frames, 48000)
  assert.equal(regionAt(slow, wav, 1920, 60), null)
  assert.equal(original.region.trimFrames.end, wav.frames)
  const [, right] = splitRegion(slow, 97, 'right', wav, 120)
  assert.equal(right.offset, 1312)
  assert.equal(regionAt(right, wav, 97, 120).fraction, .5)
  const changed = resize(right, 2000)
  checkRegion(changed, wav)
  const value = regionAt(changed, wav, 97, 120)
  approx(value.sourceFrame + value.fraction, 1312.5)
  approx(value.frames, 48100 - 1312.5)
  const normal = resize(changed, 2000, 'trim')
  checkRegion(normal, wav)
  assert.equal(regionAt(normal, wav, 97, 120).fraction, .5)
  assert.equal(regionAt(normal, wav, 98, 120).sourceFrame, 1337)
})

test('tempo maps, seeks, cuts and overlapping fades use source frames at the new speed', async () => {
  const tempoMap = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }]
  const grid = gridFor({ tempoMap })
  const start = newRegion('mapped', wav, 'drums', 0, grid)
  const c = resize(start, 4320, 'repitch', grid)
  assert.equal(c.region.playbackRate, .5)
  assert.equal(regionAt(c, wav, 1440, grid).sourceFrame, 24000)
  const resumed = (await events(c, tempoMap))({ start: 1440, end: 4320 }, true)[0]
  assert.deepEqual([resumed.sourceFrame, resumed.durationTicks], [24000, 2880])
  const next = newRegion('other', wav, 'drums', 3360, grid)
  const [out] = crossfade(c, wav, next, wav, grid)
  assert.equal(out.fadeOutTicks, 960)
  const [left, right] = splitRegion({ ...c, region: out }, 3840, 'right', wav, grid)
  for (const cut of [left, right]) checkRegion(cut, wav)
  assert.equal(regionAt(left, wav, 0, grid).fades.at(-1).gain, .5)
  const last = regionAt(right, wav, 3840, grid)
  assert.equal(last.fades[0].gain, .5)
  assert.equal(last.frames, 12000)
  assert.equal(last.sourceFrame, 84000)
})

test('optional speed survives edits, worker projection and project backup with strict validation', () => {
  const project = createProject('Rate test')
  const song = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  const part = { ...clip, trackId: song.tracks[0].id }
  const apply = (s, ...edits) => applyBatch(s, { projectId: s.id, revision: s.revision, edits })
  const arranged = apply(song, { type: 'mode', targetId: song.id, payload: { mode: 'arrange' } },
    { type: 'add', targetId: song.id, payload: { asset: wav } }, addClip(song, part))
  const pitched = apply(arranged, clipEdit(part, resizeRegion(part, wav, 120, 7680, 'repitch')))
  const copy = checkLive(restoreProjectV2(JSON.parse(JSON.stringify(exportProjectV2(pitched))), uid))
  assert.equal(scoreInput(copy).clips[0].region.playbackRate, .5)
  assert.deepEqual(copy.clips[0].region, pitched.clips[0].region)
  assert.equal('playbackRate' in arranged.clips[0].region, false)
  for (const rate of [null, '1', 0, .1, -1, NaN, Infinity, 9]) {
    const region = { ...part.region, playbackRate: rate }
    assert.throws(() => apply(arranged, clipEdit(part, { region })), /Repitch/)
  }
  assert.throws(() => checkRegion({ ...part, region: { ...part.region, loop: true, playbackRate: 1 } }, wav), /once/)
  assert.throws(() => resize(part, 400, 'repitch'), /Repitch/)
  assert.throws(() => resize(part, 40000, 'repitch'), /Repitch/)
  assert.equal(resize(part, 480, 'repitch').region.playbackRate, 8)
  assert.equal(resize(part, 30720, 'repitch').region.playbackRate, .125)
})
