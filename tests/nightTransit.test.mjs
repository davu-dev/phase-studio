import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readablePhrases, staticMarks } from '../src/arrange/previews.js'
import { exportProject, restoreLive } from '../src/project.js'
import { conflicts } from '../src/strudel/profile.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { ticksPerCycle as bar } from '../src/studio/time.js'
import { songEnd } from '../src/studio/transport.js'
import { supportsSound } from '../src/synthVoices.js'
import { nightTransit } from '../src/workspace/nightTransit.js'

test('Night Transit opens the linked Verse chords in a self-contained 16-bar arrangement', () => {
  const song = nightTransit()
  assert.equal(song.name, 'Night Transit')
  assert.equal(song.mode, 'arrange')
  assert.equal(song.bpm, 124)
  assert.equal(songEnd(song), 16 * bar)
  assert.deepEqual(song.markers.map(m => [m.name, m.tick / bar + 1]),
    [['Intro', 1], ['Verse', 5], ['Lift', 9], ['Outro', 13]])
  assert.deepEqual(song.tracks.map(t => t.name),
    ['Pulse Drums', 'Sub Bass', 'Glass Keys', 'Air Lead', 'Vocal Texture', 'Atmosphere'])
  assert.equal(song.clips.length, 17)
  assert.equal(song.assets.length, 0)
  assert.deepEqual(conflicts(song), [])
  assert.deepEqual(song.patterns.map(p => p.kind), ['drums', 'notes', 'notes', 'notes', 'notes', 'notes'])
  for (const { phrase } of song.patterns) {
    for (const event of phrase.events) {
      assert.ok(supportsSound(event.sound, song.patches))
      if (event.midi != null) assert.ok([0, 2, 3, 5, 7, 8, 10].includes(event.midi % 12))
    }
  }
  const copy = restoreLive(JSON.parse(JSON.stringify(exportProject(song))))
  const other = nightTransit('Late train')
  assert.equal(other.name, 'Late train')
  for (const project of [song, copy, other]) {
    assert.equal(project.patterns.find(p => p.id === project.active).name, 'Glass chords.strudel')
    assert.ok(project.open.includes(project.active))
    const clips = project.clips.filter(c => c.patternId === project.active)
    assert.equal(clips[0].start, 4 * bar)
    assert.equal(clips[0].length, 4 * bar)
    assert.ok(clips.some(c => c.start === 8 * bar))
  }
  for (const rows of ['patterns', 'clips', 'tracks', 'patches', 'markers', 'folders']) {
    const ids = [song, copy, other].flatMap(project => project[rows].map(row => row.id))
    assert.equal(new Set(ids).size, ids.length)
  }
  assert.deepEqual(song.patterns.map(p => p.phrase), other.patterns.map(p => p.phrase))
  assert.notEqual(song.patterns[0].phrase.events, other.patterns[0].phrase.events)
})

test('Every placement has a pre-playback preview matching its compiled score', async () => {
  const song = nightTransit()
  const phrases = readablePhrases(song)
  const score = await compileScore(scoreInput(song))
  assert.ok(Math.abs(score.bpm - song.bpm) < 1e-8)
  const events = score.events({ start: 0, end: songEnd(song) }, false)
  for (const clip of song.clips) {
    const marks = staticMarks(clip, phrases.get(clip.patternId))
    const onsets = events.filter(e => e.clipId === clip.id)
    assert.ok(marks.length > 0)
    assert.deepEqual(onsets.map(e => e.tick), marks.map(m => m.tick + clip.start))
    assert.ok(onsets.every(e => e.trackId === clip.trackId))
  }
})
