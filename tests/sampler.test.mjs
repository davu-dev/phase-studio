import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addSound, checkLive, copySong, createProject, uid, upgradeStudio } from '../src/project.js'
import { estimateRoot } from '../src/sampler/pitch.js'
import { sampleRateRatio, sampleVoice } from '../src/sampler/voice.js'
import { newInstrument, sampleSounds, sliceZones } from '../src/sampler/instrument.js'
import { applyBatch } from '../src/studio/edits.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { supportsSound } from '../src/synth.js'

const wave = (hz, rate = 48000) => Float32Array.from({ length: rate }, (_, i) => Math.sin(2 * Math.PI * hz * i / rate))
const asset = { id: 'a'.repeat(64), format: 'wav', name: 'My Hum.wav', sampleRate: 48000, frames: 48000, channels: 1 }

test('single hum, chord and tail · reject silence, noise and changing pitches', () => {
  const silence = new Float32Array(48000)
  const hum = wave(220)
  hum.fill(0, 36000)
  let seed = 123
  const noise = Float32Array.from(silence, (_, i) => i < 1900 ? (seed = seed * 16807 % 2147483647) / 1073741824 - 1 : 0)
  hum.set(noise.subarray(0, 1900))
  const root = estimateRoot(hum, 48000)
  assert.ok(Math.abs(root.hz - 220) < 1)
  assert.ok(root.confidence >= 0.85)
  assert.equal(estimateRoot(silence, 48000), null)
  assert.equal(estimateRoot(noise, 48000), null)
  assert.ok(Math.abs(estimateRoot(wave(440, 44100), 44100).hz - 440) < 1)
  hum.set(wave(330).subarray(0, 24000), 24000)
  assert.ok((estimateRoot(hum, 48000)?.confidence ?? 0) < 0.85)
  assert.equal(sampleRateRatio(440, 220, 0), 2)
  assert.equal(sampleRateRatio(220, 220, 50), 2 ** (50 / 1200))
})

function makeSong() {
  const project = createProject('Session')
  const song = upgradeStudio({ current: project.id, projects: [project] }, uid).projects[0]
  const instrument = newInstrument(asset, 'My Hum', 'my_hum', 220, uid())
  instrument.zones = sliceZones(instrument, 4, [])
  song.patterns[0].source = 'note("[a3,c4,e4]").s("my_hum")'
  return applyBatch(song, { projectId: song.id, revision: 0, edits: [
    { type: 'add', targetId: song.id, payload: { asset } },
    { type: 'add', targetId: song.id, payload: { instrument } },
  ], selection: { sound: instrument.id } })
}

test('selector, recording and slice links survive edits and independent copies', () => {
  const song = checkLive(makeSong())
  const [hum] = song.instruments
  const edit = (payload, type = 'instrument', targetId = hum.id) =>
    applyBatch(song, { projectId: song.id, revision: song.revision, edits: [{ type, targetId, payload }] })
  const renamed = edit({ name: 'Warm' }, 'rename')
  assert.equal(renamed.instruments[0].slug, 'my_hum')
  const copy = copySong(renamed, uid)
  assert.notEqual(copy.instruments[0].id, hum.id)
  assert.equal(copy.instruments[0].id, copy.sound)
  assert.deepEqual(copy.instruments[0].zones, hum.zones)
  assert.equal(copy.instruments[0].zones[3].trimFrames.start, 36000)
  const sounds = sampleSounds(copy.instruments)
  assert.ok(supportsSound('my_hum', [], copy.instruments))
  assert.ok(supportsSound('my_hum_1', sounds))
  assert.equal(addSound({ ...song.patches[0], slug: 'my_hum' }, sounds).slug, 'my_hum_5')
  assert.throws(() => edit(undefined, 'remove', asset.id))
  assert.throws(() => edit({ slug: 'other' }))
  assert.equal(edit({ fineCents: -17 }).instruments[0].fineCents, -17)
  for (const fields of [
    { rootHz: 0 }, { fineCents: NaN }, { assetId: 'missing' }, { adsr: { ...hum.adsr, attack: -1 } },
    { trimFrames: { start: 1, end: 48001 } }, { loopFrames: { start: -1, end: 500 } },
    { crossfadeFrames: 24001 }, { zones: [{ ...hum.zones[0], assetId: 'missing' }] },
    { zones: [{ ...hum.zones[0], trimFrames: { start: 1, end: 48001 } }] },
    { zones: [{ ...hum.zones[0], slug: 'my_hum' }] },
  ]) {
    assert.throws(() => edit(fields))
    assert.throws(() => copySong({ ...song, instruments: [{ ...hum, ...fields }] }, uid))
  }
  for (const slug of ['bd', 'gm_flute', song.patches[0].slug])
    assert.throws(() => copySong({ ...song, instruments: [{ ...hum, slug }] }, uid))
})

test('Live and Arrange resume a held sampled chord at the elapsed source time', async () => {
  const song = makeSong()
  song.instruments[0].mode = 'sustain'
  const [{ id: patternId, homeTrackId: trackId }] = song.patterns
  song.clips.push({ id: 'placed', patternId, trackId, start: 0, offset: 0, length: 3840 })
  for (const mode of ['live', 'arrange']) {
    const input = scoreInput({ ...song, mode })
    assert.equal(input.instruments[0].slug, 'my_hum')
    assert.equal(input.assets[0].sampleRate, 48000)
    const score = await compileScore(input)
    const activeVoices = score.events({ start: 480, end: 960 }, true)
    assert.equal(activeVoices.length, 3)
    assert.deepEqual(activeVoices.map(v => v.value.note), ['a3', 'c4', 'e4'])
    assert.ok(activeVoices.every(v => v.elapsed === 0.25))
  }
})

test('Stop cancels pending media reads before any buffer or late warning can escape', async () => {
  const { sampleLibrary } = await import('../src/sampler/buffers.js')
  const controller = new AbortController()
  const warnings = []
  let finish
  const library = sampleLibrary(null, makeSong(), {
    signal: controller.signal, readAsset: () => new Promise(resolve => { finish = resolve }),
    onWarning: error => warnings.push(error.message),
  })
  const pending = library.preload([{ value: { s: 'my_hum' } }])
  controller.abort()
  const status = await Promise.race([pending.catch(e => e.name), new Promise(resolve => setTimeout(resolve, 50, 'late'))])
  finish()
  assert.equal(status, 'AbortError')
  assert.equal(library.buffers.size, 0)
  assert.deepEqual(warnings, [])
})

test('ungated one-shots resume after the Strudel step, respecting pitch, trim, pads and clip ends', async () => {
  const song = makeSong()
  const p = song.patterns[0]
  async function at(source, start = 1440) {
    p.source = source
    const score = await compileScore(scoreInput(song))
    return score.events({ start, end: start + 1 }, true)
  }
  const played = await at('s("my_hum ~ ~ ~")')
  assert.deepEqual(played.map(e => [e.elapsed, e.durationTicks]), [[.75, 480]])
  assert.deepEqual(await at('s("my_hum ~ ~ ~")', 1920), [])
  assert.deepEqual(await at('s("my_hum ~ ~ ~").clip(.5)'), [])
  assert.deepEqual(await at('note("a4 ~ ~ ~").s("my_hum")'), [])
  assert.equal((await at('note("a2 ~ ~ ~").s("my_hum")'))[0].durationTicks, 2400)
  assert.deepEqual(await at('s("my_hum_2")', 480), [])
  assert.equal((await at('s("my_hum_2 ~ ~ ~").speed(.25)'))[0].durationTicks, 480)
  song.instruments[0].trimFrames = { start: 12000, end: 36000 }
  assert.equal((await at('note("a2 ~ ~ ~").s("my_hum")'))[0].durationTicks, 480)
  song.instruments[0].fineCents = -100
  const [fine] = await at('note("a2 ~ ~ ~").s("my_hum")')
  assert.ok(Math.abs(fine.durationTicks - (1920 * 2 ** (100 / 1200) - 1440)) < .01)
  song.mode = 'arrange'
  song.clips = [{ id: 'clip', patternId: p.id, trackId: p.homeTrackId, start: 0, length: 1560, offset: 0 }]
  assert.equal((await at('note("a2 ~ ~ ~").s("my_hum")'))[0].durationTicks, 120)
})

test('a synth patch cannot masquerade as a sampler when restored or copied', () => {
  const song = makeSong()
  song.patches[0].assetId = asset.id
  assert.throws(() => checkLive(copySong(song, uid)), /patch/i)
})
