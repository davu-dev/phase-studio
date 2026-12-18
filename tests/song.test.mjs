import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as project from '../src/project.js'
import { validateSong } from '../src/studio/references.js'
import { runtimePin } from '../src/strudel/profile.js'
import { scoreInput } from '../src/studio/song.js'

const newId = () => crypto.randomUUID()

test('new, starter, audio and imported projects target one pinned Strudel language', () => {
  const fresh = project.createProject('New')
  const studio = project.upgradeStudio(project.withStarter({ projects: [fresh], current: fresh.id }), newId)
  for (const song of [...studio.projects, project.createAudioProject('Audio'),
    project.createStrudelSet('Code', [project.newFile('main', 's("bd")')])]) {
    assert.equal(song.profile, 'strudel')
    assert.equal(song.runtimePin, runtimePin)
    assert.equal(scoreInput(song).runtimePin, runtimePin)
  }
})

test('older saves keep their source and arrangement and never select a different engine', () => {
  const song = project.upgradeStudio(fixture().raw, newId).projects[0]
  song.mode = 'arrange'
  song.clips.push({ id: 'clip', trackId: song.tracks[1].id, patternId: song.patterns[0].id,
    start: 128, length: 3840, offset: 0, clock: 'local', muted: false })
  const { profile, runtimePin: pin, ...untagged } = song
  for (const old of [untagged, { ...untagged, profile: 'phase' }]) {
    const loaded = project.upgradeStudio({ version: 2, projects: [old], current: old.id }, newId)
    assert.deepEqual(loaded.projects[0], song)
    const restored = project.restoreLive({ type: 'phase-project', version: 2, project: old })
    assert.equal(restored.profile, 'strudel')
    assert.equal(restored.runtimePin, runtimePin)
    assert.equal(restored.clips[0].patternId, restored.patterns[0].id)
    assert.equal(restored.clips[0].trackId, restored.tracks[1].id)
    assert.equal(restored.patterns[0].source, song.patterns[0].source)
    assert.equal(restored.tracks[1].volume, song.tracks[1].volume)
  }
  assert.throws(() => validateSong({ ...untagged, profile }), /pin/i)
  assert.throws(() => validateSong({ ...untagged, profile: 'phase', runtimePin: pin }), /pin/i)
})

function fixture() {
  const userSong = project.createProject('Language')
  const raw = project.withStarter({ current: userSong.id, projects: [userSong] })
  const legacy = raw.projects[0]
  legacy.files[1].solo = true
  legacy.files[1].volume = 0.42
  legacy.files[0].code += '// personalized\n'
  legacy.open.reverse()
  return { legacy, raw }
}

test('migration is idempotent and copies remap every link', () => {
  const { legacy, raw } = fixture()
  assert.equal(typeof project.upgradeStudio, 'function')
  const migrated = project.upgradeStudio(raw, newId)
  const song = migrated.projects[0]
  assert.deepEqual(project.upgradeStudio(migrated, newId), migrated)
  assert.equal(migrated.current, raw.current)
  assert.equal(migrated.starterVersion, raw.starterVersion)
  assert.deepEqual(migrated.projects.map(p => p.name), ['Language 2', 'Language'])
  assert.deepEqual(song.clips, [])
  assert.equal(song.mode, 'live')
  assert.deepEqual(project.liveFiles(song).map(f => f.code), legacy.files.map(f => f.code))
  assert.deepEqual(project.liveFiles(song), legacy.files)
  assert.deepEqual(project.mixFiles(song), project.mixFiles(legacy))
  assert.deepEqual(song.open, legacy.open)
  assert.equal(song.loopCycles, 4)
  assert.deepEqual(song.patches, legacy.patches)

  const assetId = 'a'.repeat(64)
  song.assets.push({ id: assetId, name: 'hum', format: 'wav', frames: 4000, channels: 1, sampleRate: 48000 })
  song.instruments.push({ id: 'sampler', slug: 'my_hum', assetId })
  song.tracks[0].instrumentId = 'sampler'
  song.buses.push({ id: 'bus', outputId: 'master' })
  song.tracks[0].outputId = 'bus'
  song.clips.push({ id: 'placement', trackId: song.tracks[1].id, patternId: song.patterns[0].id,
    start: 0, offset: 0, length: 3840, clock: 'local', muted: false })
  song.markers.push({ id: 'intro', name: 'Intro', tick: 0 })
  song.lanes.push({ id: 'fade', targetId: 'bus', parameter: 'volume', points: [{ tick: 0, value: 1, curve: 'hold' }] })
  song.takes.push({ id: 'take', assetId, trackId: song.tracks[0].id, start: 0, offsetFrames: 0, frames: 4000 })
  const backup = JSON.parse(JSON.stringify(project.exportProjectV2(song)))
  const copy = project.restoreProjectV2(backup, newId)
  const again = project.restoreProjectV2(backup, newId)
  for (const group of ['tracks', 'patterns', 'clips', 'patches', 'instruments', 'buses', 'markers', 'lanes', 'takes']) {
    assert.notEqual(copy[group][0].id, song[group][0].id)
    assert.notEqual(copy[group][0].id, again[group][0].id)
  }
  assert.notEqual(copy.id, song.id)
  assert.notEqual(copy.patterns[0].id, song.patterns[0].id)
  assert.equal(copy.clips[0].patternId, copy.patterns[0].id)
  assert.equal(copy.clips[0].trackId, copy.tracks[1].id)
  assert.equal(copy.patterns[0].homeTrackId, copy.tracks[0].id)
  assert.equal(copy.tracks[0].instrumentId, copy.instruments[0].id)
  assert.equal(copy.instruments[0].slug, 'my_hum')
  assert.equal(copy.tracks[0].outputId, copy.buses[0].id)
  assert.equal(copy.lanes[0].targetId, copy.buses[0].id)
  assert.equal(copy.takes[0].trackId, copy.tracks[0].id)
  assert.equal(copy.takes[0].assetId, assetId)
  assert.equal(copy.instruments[0].assetId, assetId)
  assert.deepEqual(copy.assets, song.assets)
  assert.equal(copy.active, copy.patterns[0].id)
  assert.deepEqual(copy.open, [2, 1, 0].map(i => copy.patterns[i].id))
  assert.equal(copy.sound, copy.patches[0].id)
  assert.equal(copy.patches[0].slug, song.patches[0].slug)
})

test('unsupported versions, broken links and invalid positions cannot enter a song', () => {
  const { raw } = fixture()
  assert.throws(() => project.upgradeStudio({ ...raw, version: 3 }, newId), /version/i)
  const song = project.upgradeStudio(raw, newId).projects[0]
  for (const change of [
    p => { p.version = 3 },
    p => { p.active = p.tracks[0].id },
    p => { p.patterns[0].homeTrackId = 'missing' },
    p => { p.tracks[0].outputId = 'missing' },
    p => { p.markers.push({ id: 'marker', tick: Infinity }) },
    p => { p.loop = { start: 0, end: NaN } },
    p => { p.patterns[0].phrase = { length: 10, events: [] } },
  ]) {
    const invalid = structuredClone(song)
    change(invalid)
    assert.throws(() => project.copySong(invalid, newId))
  }
})

test('JSON import rejects documents the Live editor cannot open or safely mix', () => {
  const { raw } = fixture()
  const song = project.upgradeStudio(raw, newId).projects[0]
  for (const change of [
    p => { p.name = {} },
    p => { p.patterns[0].name = '../pattern.js' },
    p => { p.tracks[0].name = '' },
    p => { p.tracks[0].volume = 2 },
    p => { p.tracks[0].pan = NaN },
    p => { delete p.patches[0].oscA },
    p => { p.patches[0].attack = Infinity },
    p => { p.patterns.forEach(pattern => {
      delete pattern.source
      pattern.kind = 'notes'
      pattern.phrase = { length: 960, events: [], source: 's(1)' }
    }) },
    p => { p.patterns[0].source = 'é'.repeat(2000001) },
  ]) {
    const invalid = structuredClone(song)
    change(invalid)
    assert.throws(() => project.restoreProjectV2({ type: 'phase-project', version: 2, project: invalid }, newId))
  }
  song.patches = []
  delete song.sound
  song.open = []
  song.active = null
  song.patterns[0].source = 'not compiled when opened'
  const copy = project.restoreProjectV2(project.exportProjectV2(song), newId)
  assert.deepEqual(copy.open, [])
  assert.equal(copy.active, null)
  assert.equal(copy.patterns[0].source, song.patterns[0].source)
})

test('visual-only Arrange backups restore the phrase and its placement together', () => {
  const { raw } = fixture()
  const song = project.upgradeStudio(raw, newId).projects[1]
  song.mode = 'arrange'
  const pattern = song.patterns[0]
  delete pattern.source
  pattern.kind = 'notes'
  pattern.phrase = { length: 960, events: [{ tick: 0, duration: 120, midi: 60, sound: 'piano', velocity: 0.8 }] }
  song.clips.push({ id: 'placed', trackId: pattern.homeTrackId, patternId: pattern.id,
    start: 3840, length: 960, offset: 0, clock: 'local', muted: false })
  const backup = JSON.parse(JSON.stringify(project.exportProjectV2(song)))
  const copy = project.restoreProjectV2(backup, newId)
  assert.equal(copy.mode, 'arrange')
  assert.deepEqual(copy.patterns[0].phrase, pattern.phrase)
  assert.notEqual(copy.patterns[0].id, pattern.id)
  assert.equal(copy.clips[0].patternId, copy.patterns[0].id)
  assert.equal(copy.clips[0].trackId, copy.tracks[0].id)
  assert.equal(copy.clips[0].start, 3840)
})

test('read-only validation accepts frozen rows without weakening backup isolation', () => {
  const song = project.upgradeStudio(fixture().raw, newId).projects[0]
  Object.freeze(song.patterns[0])
  Object.freeze(song.tracks[0])
  Object.freeze(song)
  assert.equal(validateSong(song), song)
  const backup = project.exportProjectV2(song)
  backup.project.patterns[0].source = 'edited'
  assert.notEqual(song.patterns[0].source, 'edited')
  const broken = { ...song, active: 'gone' }
  assert.throws(() => validateSong(broken), /reference/i)
})

test('both backup versions count UTF-8 bytes across all code files before normalizing line endings', () => {
  const legacy = project.createProject('Boundary')
  legacy.files[0].code = 'é'.repeat(1_999_999)
  legacy.files.push(project.newFile('second.txt', 'ok'))
  for (const version of [1, 2]) {
    const data = project.exportProject(version === 1 ? structuredClone(legacy) :
      project.upgradeStudio({ current: legacy.id, projects: [legacy] }, newId).projects[0])
    assert.doesNotThrow(() => project.restoreLive(data))
    if (version === 1) data.project.files[1].code = 'x\r\n'
    else data.project.patterns[1].source = 'x\r\n'
    assert.throws(() => project.restoreLive(data), /4 MB|code import/i)
  }
})
