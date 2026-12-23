import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readablePhrases, staticMarks } from '../src/arrange/previews.js'
import { uid, upgradeStudio, withStarter } from '../src/project.js'
import { musicalTags } from '../src/musicTags.js'
import { decodeWav } from '../src/platform/media.js'
import { createStore } from '../src/platform/store.js'
import { compEdits } from '../src/record/comp.js'
import { applyBatch } from '../src/studio/edits.js'
import { regionAt, resizeRegion } from '../src/sampler/regions.js'
import { conflicts } from '../src/strudel/profile.js'
import { voices } from '../src/strudel/instruments.js'
import { packSong, unpackSong } from '../src/studio/bundle.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { ticksPerCycle as bar } from '../src/studio/time.js'
import { songEnd } from '../src/studio/transport.js'
import { supportsSound } from '../src/synthVoices.js'
import { nightTransit } from '../src/workspace/nightTransit.js'
import { initialClip, isDemo } from '../src/workspace/start.js'
import { memoryStore } from './helpers/memoryStore.mjs'

test('the landing demo opens four linked bars of built-in triangle chords', async () => {
  const { song } = await nightTransit()
  const selected = initialClip(song)
  const pattern = song.patterns.find(p => p.id === selected.patternId)
  assert.equal(pattern.id, song.active)
  assert.equal(selected.start, 4 * bar)
  assert.equal(pattern.name, 'Simple chords.strudel')
  assert.equal(pattern.kind, 'notes')
  assert.equal(pattern.source, undefined)
  assert.equal(pattern.phrase.length, 4 * bar)
  assert.ok(voices.has('triangle'))
  assert.ok(!song.patches.some(p => p.slug === 'triangle'))
  assert.doesNotMatch(JSON.stringify(song), /glass[ _](chords|keys)/i)
  const triads = [[60, 63, 67], [58, 63, 67], [60, 63, 68], [60, 65, 68]]
  assert.deepEqual(pattern.phrase.events.map(e => [e.tick, e.duration, e.sound, e.midi]),
    triads.flatMap((chord, i) => chord.map(pitch => [i * bar, 14 * bar / 16, 'triangle', pitch])))
  assert.deepEqual(song.clips.filter(c => c.patternId === song.active).map(c => c.start / bar).sort((a,b) => a-b),
    [0, 4, 8, 12])
  assert.ok(isDemo({ ...song, name: 'Night Transit 2' }))
  assert.ok(!isDemo({ ...song, patterns: [{ name: 'Glass chords.strudel' }], tracks: [{ name: 'Glass Keys' }] }))
})

test('Night Transit opens linked Verse chords and all recordings survive a portable backup', async () => {
  const { song, media } = await nightTransit()
  assert.equal(song.name, 'Night Transit')
  assert.equal(song.mode, 'arrange')
  assert.equal(song.bpm, 124)
  assert.equal(songEnd(song), 16 * bar)
  assert.deepEqual(song.markers.map(m => [m.name, m.tick / bar + 1]),
    [['Intro', 1], ['Verse', 5], ['Lift', 9], ['Outro', 13]])
  assert.deepEqual(song.tracks.map(t => t.name),
    ['Pulse Drums', 'Sub Bass', 'Triangle Keys', 'Air Lead', 'Vocal Texture', 'Atmosphere'])
  assert.equal(song.buses[0].name,'Rhythm bus')
  assert.equal(song.lanes[0].points.length,5)
  assert.equal(song.clips.length, 17)
  assert.equal(song.assets.length, 6)
  assert.deepEqual(conflicts(song), [])
  assert.deepEqual(song.patterns.map(p => p.kind), ['drums', 'notes', 'notes', 'notes'])
  for (const { phrase } of song.patterns) {
    for (const event of phrase.events) {
      assert.ok(supportsSound(event.sound, song.patches))
      if (event.midi != null) assert.ok([0, 2, 3, 5, 7, 8, 10].includes(event.midi % 12))
    }
  }
  const originals = new Map(media.map(({ asset, bytes }) => [asset.id, bytes]))
  const bundle = await packSong(song, id => originals.get(id))
  const { song: copy, assets } = await unpackSong(bundle)
  assert.deepEqual(copy.assets, song.assets)
  assert.equal(assets.length, 6)
  for (const { asset, bytes } of assets) assert.deepEqual(bytes, originals.get(asset.id))
  const { song: other } = await nightTransit('Late train')
  assert.equal(other.name, 'Late train')
  for (const project of [song, copy, other]) {
    assert.equal(project.patterns.find(p => p.id === project.active).name, 'Simple chords.strudel')
    assert.ok(project.open.includes(project.active))
    const clips = project.clips.filter(c => c.patternId === project.active)
    assert.equal(clips[0].start, 4 * bar)
    assert.equal(clips[0].length, 4 * bar)
    assert.ok(clips.some(c => c.start === 8 * bar))
  }
  for (const rows of ['patterns', 'clips', 'tracks', 'patches', 'markers', 'folders', 'takes']) {
    const ids = [song, copy, other].flatMap(project => project[rows].map(row => row.id))
    assert.equal(new Set(ids).size, ids.length)
  }
  assert.deepEqual(song.patterns.map(p => p.phrase), other.patterns.map(p => p.phrase))
  assert.notEqual(song.patterns[0].phrase.events, other.patterns[0].phrase.events)
})

test('Every placement has a pre-playback preview matching its compiled score', async () => {
  const { song } = await nightTransit()
  const phrases = readablePhrases(song)
  const score = await compileScore(scoreInput(song))
  assert.ok(Math.abs(score.bpm - song.bpm) < 1e-8)
  const events = score.events({ start: 0, end: songEnd(song) }, false)
  for (const clip of song.clips) {
    const onsets = events.filter(e => e.clipId === clip.id)
    if (clip.assetId) {
      assert.equal(onsets.length, 1)
      assert.equal(onsets[0].value.assetId, clip.assetId)
      assert.equal(onsets[0].tick, clip.start)
      assert.equal(onsets[0].sourceFrame, 0)
      continue
    }
    const marks = staticMarks(clip, phrases.get(clip.patternId))
    assert.ok(marks.length > 0)
    assert.deepEqual(onsets.map(e => e.tick), marks.map(m => m.tick + clip.start))
    assert.ok(onsets.every(e => e.trackId === clip.trackId))
  }
})

test('The four tagged PCM regions play, loop and repitch without modifying the originals', async () => {
  const { song, media } = await nightTransit()
  const clips = song.clips.filter(clip => clip.assetId)
  assert.deepEqual(clips.map(c => [c.start / bar + 1, c.length / bar]), [[5,4], [9,4], [1,8], [9,8]])
  assert.deepEqual(media.slice(0, 4).map(m => m.asset.name), ['Vox take 02.wav', 'Vox phrases.wav', 'Room air.wav', 'Filtered rise.wav'])
  assert.equal(new Set(media.map(m => m.asset.id)).size, 6)
  for (const { asset, bytes } of media.slice(0, 4)) {
    assert.deepEqual(musicalTags(asset), { bpm: 124, key: 'C minor' })
    const clip = clips.find(c => c.assetId === asset.id)
    const { channelData: [samples], sampleRate } = decodeWav(bytes)
    assert.ok(Math.abs(samples.length - sampleRate * clip.length / bar * 240 / song.bpm) <= .5)
    assert.equal(samples[0], 0)
    assert.equal(samples.at(-1), 0)
    const peak = samples.reduce((max, n) => Math.max(max, Math.abs(n)), 0)
    assert.ok(peak > .1 && peak < 1)
    const twice = clip.length * 2
    const speed = resizeRegion(clip, asset, song.bpm, twice, 'repitch')
    assert.ok(Math.abs(speed.region.playbackRate - .5) < .00001)
    const loop = { ...clip, ...resizeRegion(clip, asset, song.bpm, twice, 'loop') }
    assert.ok(regionAt(loop, asset, clip.start + clip.length + bar, song.bpm).loopFrames)
    assert.equal(clip.region.loop, false)
    assert.equal(clip.region.playbackRate, undefined)
  }
})

test('Alternate vocal takes can replace a selection without changing the other layers', async () => {
  const { song } = await nightTransit()
  const active = song.clips.find(c => c.takeId)
  assert.equal(active.takeId, song.takes[1].id)
  for (const take of [song.takes[0], song.takes[2]]) {
    const { edits } = compEdits(song, take.id, { start: 5 * bar, end: 7 * bar })
    const result = applyBatch(song, { projectId: song.id, revision: song.revision, edits })
    const ordered = result.clips.filter(c => c.takeId).sort((a,b) => a.start - b.start)
    assert.deepEqual(ordered.map(c => c.assetId), [active.assetId, take.assetId, active.assetId])
    assert.deepEqual(ordered.map(c => c.length), [bar, 2 * bar, bar])
    assert.deepEqual(result.clips.filter(c => !c.takeId), song.clips.filter(c => !c.takeId))
  }
})

test('First-run installs original WAVs atomically and leaves saved projects alone on reopen', async () => {
  const { song, media } = await nightTransit()
  const studio = upgradeStudio(withStarter(), uid)
  const prepare = async () => ({ ...studio, projects: [song, ...studio.projects], current: song.id, initialMedia: media })
  const db = memoryStore()
  const store = createStore(db)
  const bad = structuredClone(await prepare())
  bad.initialMedia[0].bytes[48] ^= 1
  await assert.rejects(store.start(() => bad), /hash mismatch/i)
  db.interrupt()
  await assert.rejects(store.start(prepare), /interrupted/i)
  assert.deepEqual(await store.list(), [])
  assert.equal(await store.readAsset(media[0].asset.id), undefined)
  const [first, second] = await Promise.all([store.start(prepare), createStore(db).start(prepare)])
  assert.deepEqual(first.studio, second.studio)
  assert.equal(first.studio.current, song.id)
  assert.deepEqual(first.studio.projects.map(p => p.name), ['Night Transit', 'Language'])
  for (const { asset, bytes } of media) assert.deepEqual(await store.readAsset(asset.id), bytes)
  await store.save({ ...song, name: 'My mix', revision: 1 }, 0, [])
  const reopened = await store.start(() => assert.fail('Should not regenerate media'))
  assert.equal(reopened.studio.projects[0].name, 'My mix')
})
