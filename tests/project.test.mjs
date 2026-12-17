import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createProject,
  uid,
  upgradeStudio,
  withStarter,
  restoreProject,
  exportProject,
  addSound,
  replaceTempo,
  mixFiles,
  newFile,
} from '../src/project.js'
import { newPatch } from '../src/synth.js'
import { compilePatterns } from '../src/engine-patterns.js'

test('Language plays its four-bar hook and all five parts at 128 BPM', async () => {
  const project = withStarter().projects[0]
  const score = await compilePatterns(mixFiles(project), project.bpm)
  assert.equal(project.name, 'Language')
  assert.equal(project.files.length, 5)
  assert.equal(project.loopCycles, 4)
  assert.equal(score.bpm, 128)
  const events = score.query(0, 4)
  const migrated = upgradeStudio({ current: project.id, projects: [project] }, uid)
  const after = await compilePatterns(mixFiles(migrated.projects[0]), migrated.projects[0].bpm)
  assert.deepEqual(after.query(0, 4), events)
  assert.equal(new Set(events.filter(e => e.locations.length).map(e => e.fileId)).size, 5)
  const lead = events.filter((e) => e.value.s === 'sky_lead')
  assert.equal(lead.length, 32)
  assert.deepEqual(
    lead.filter((e, i) => i % 2 === 1).map((e) => e.value.note),
    [
      'f#5',
      'f#5',
      'f#5',
      'f#5',
      'a5',
      'a5',
      'a5',
      'a5',
      'a5',
      'g#5',
      'g#5',
      'g#5',
      'c#6',
      'f#5',
      'f#5',
      'f#5',
    ],
  )
  assert(lead.every((e, i) => e.start === (i * 7.5) / 32))
  assert.deepEqual(
    events.filter((e) => e.value.s === 'clear_keys').map((e) => (e.start * 32) / 7.5),
    [0, 3, 14, 16, 19, 24, 26, 27],
  )
  const next = score.query(4, 8)
  assert.deepEqual(
    next.map((e) => e.value),
    events.map((e) => e.value),
  )
  assert(next.every((event, i) => event.start === events[i].start + 7.5))
  for (const file of project.files) assert(events.some((e) => e.fileId === file.id))
  for (const patch of project.patches) assert(events.some((e) => e.value.s === patch.slug))
  assert.equal(events.filter((e) => e.value.s === 'bd').length, 16)
})
test('tempo updates cover starter syntax and preserve arbitrary calculations', async () => {
  const project = withStarter().projects[0]
  project.files[1].code = 'setcpm(tempo / 4)\ns("bd")'
  const changed = replaceTempo(project, 108)
  assert.match(changed.files[0].code, /setcpm\(108 \/ 4\)/)
  assert.equal(changed.files[1].code, project.files[1].code)
  assert.equal(project.bpm, 128)
})
test('backup restore keeps code, patches, tempo and mix and gives each file its own identity', () => {
  const project = createProject('Dusk', true)
  project.bpm = 130
  project.files[1].solo = true
  project.files[1].volume = 0.52
  project.patches.push(addSound(newPatch('Sub Drift'), project.patches))
  project.sound = project.patches.at(-1).id
  const restored = restoreProject(JSON.parse(JSON.stringify(exportProject(project))), [project])
  assert.equal(restored.name, 'Dusk 2')
  assert.notEqual(restored.id, project.id)
  assert.notEqual(restored.active, project.active)
  assert.equal(restored.bpm, 130)
  assert.equal(restored.loopCycles, 4)
  const removeId = ({ id, ...rest }) => rest
  assert.deepEqual(restored.files.map(removeId), project.files.map(removeId))
  assert.deepEqual(restored.patches.map(removeId), project.patches.map(removeId))
  assert.equal(restored.patches.at(-1).slug, 'sub_drift_2')
  assert.equal(restored.sound, restored.patches.at(-1).id)
  assert.deepEqual(
    mixFiles(restored).map((f) => f.volume),
    [0, 0.52, 0, 0, 0],
  )
})
test('imports disambiguate built-in sounds, preserve long code names, reject unsafe filenames and normalize line endings', () => {
  assert.equal(addSound(newPatch('Piano'), []).slug, 'piano_2')
  const first = newPatch('s'.repeat(64))
  const second = addSound(first, [first])
  assert.equal(second.slug.length, 64)
  assert.notEqual(first.slug, second.slug)
  assert.equal(newFile('track', 'one\r\ntwo').code, 'one\ntwo')
  assert.throws(() => newFile('../bad.js'))
  assert.throws(() => restoreProject({ type: 'phase-project', version: 1, project: {} }))
})

test('existing projects survive the one-time starter addition, including edited demos', () => {
  const old = createProject('Neon Drift')
  old.files[0].code = 's("rim*3")'
  old.patches[0].attack = 1.4
  const next = withStarter({ projects: [old], current: old.id })
  assert.equal(next.current, next.projects[0].id)
  assert.equal(next.projects[0].name, 'Language')
  assert.deepEqual(next.projects[1], old)
  assert.equal(withStarter(next), next)
  const afterRemoval = { ...next, projects: [old], current: old.id }
  assert.deepEqual(withStarter(afterRemoval), afterRemoval)
})
test('a user project with the same name remains selected and a new project is blank', () => {
  const song = createProject('Language')
  const next = withStarter({ projects: [song], current: song.id })
  assert.equal(next.current, song.id)
  assert.equal(next.projects[0].name, 'Language 2')
  assert.equal(song.files[0].code, '')
  assert.equal(song.bpm, 120)
  assert.equal(song.loopCycles, undefined)
})

test('migration preserves legacy backup names at the length limit, including duplicate restores', () => {
  const original = createProject('a'.repeat(72))
  const restored = restoreProject(exportProject(original), [original])
  assert.equal(restored.name, 'a'.repeat(62) + ' 2')
  const studio = upgradeStudio({ current: restored.id, projects: [original, restored] }, uid)
  assert.deepEqual(studio.projects.map(song => song.name), [original.name, restored.name])
  assert.equal(studio.current, restored.id)
})
