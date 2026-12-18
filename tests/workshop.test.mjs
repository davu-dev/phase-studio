import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newDesign, engine, effect, checkDesign, playDefaults } from '../src/workshop/model.js'
import { newPatch, validatePatch } from '../src/synthPatches.js'
import { embed, decode, synthesize, rate } from '../src/workshop/engines.js'
import { extractSignals, macroValues } from '../src/workshop/rack.js'
import { weights, layer, eventEngine } from '../src/workshop/layers.js'
import { snapshot, restore, vary } from '../src/workshop/variation.js'
import { vocal } from '../src/workshop/vocals.js'
import { estimateRoot } from '../src/sampler/pitch.js'
import { notesFor, velocityFor, arp, player, asPhrase, noteRecorder } from '../src/workshop/performance.js'
import { labLessons, lessonKit } from '../src/workshop/lessons.js'
import { createStrudelSet, newFile, checkLive } from '../src/project.js'
import { scoreInput, copySong } from '../src/studio/song.js'
import { compileScore } from '../src/studio/score.js'
import { playedValue } from '../src/visual/capture.js'

const tone = (hz = 220, n = rate / 2) =>
  Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((2 * Math.PI * i * hz) / rate))
const buffer = pcm => ({ sampleRate: rate, length: pcm.length, getChannelData: () => pcm })
const patch = () => ({ ...newPatch('Beacon'), design: newDesign() })
const peak = a => a.reduce((p, x) => Math.max(Math.abs(x), p), 0)

test('six bundled lessons compile after copying the project, with independent source files and paths', async () => {
  assert.equal(labLessons.length, 6)
  for (const example of labLessons) {
    const { media, ...kit } = await lessonKit(example)
    const files = [example, ...example.layers].map((f, i) => newFile(f.name, f.code, i))
    const song = checkLive({ ...createStrudelSet(example.title, files), ...kit })
    const copy = copySong(song, () => crypto.randomUUID())
    const score = await compileScore(scoreInput(copy))
    const events = score.events({ start: 0, end: 3840 }, true).map(e => e.value)
    assert.equal(media.length, copy.assets.length)
    assert.ok(events.some(e => e.s === (kit.patches?.[0].slug ?? 'choir_1')))
    assert.match(copy.patterns[0].source, /\/\/ A · [^]+\/\/ B · [^]+\/\/ C · /)
    if (example.title === 'Pulse garden') {
      const e = events.find(e => e.labMacro === 'heat')
      assert.equal(macroValues(kit.patches[0].design, e)[0], 0.1)
    }
    if (example.title === 'Four corners') assert.ok(events.some(e => e.labX === 0.6))
    if (example.title === 'Cloud strings')
      assert.ok(events.some(e => e.labParam === 'size' && e.labAmount === 100))
    if (example.title === 'Rain machine') assert.ok(events.some(e => e.labSeed === 17))
    if (example.title === 'Night steps') assert.ok(events.some(e => e.labGlide === 0.042))
  }
})

test('portable design validation rejects broken routes, out-of-range controls, unsafe macros and recursive snapshots', () => {
  const p = patch()
  p.design.rack = [effect('delay', 1)]
  const old = validatePatch(p)
  p.design.rack[0].time = 0.88
  assert.notEqual(old.design.rack[0].time, p.design.rack[0].time)
  for (const breakIt of [
    d => d.routes.push({ target: '2.mix', source: 'm0', amount: 1 }),
    d => d.routes.push({ target: '1.mix', source: 'pitch', amount: 1 }),
    d => d.rack.push(effect('chorus', 1)),
    d => (d.macros[0].name = 'color")'),
    d => (d.macros[1].name = 'color'),
    d => (d.x = NaN),
    d => (d.play.steps = '123'),
    d => (d.engine = engine('spectral', { data: '!!!', root: 220, name: 'A' })),
    d => (d.engine = engine('sample', { data: 'AAAA', root: 220, name: 'A' })),
    d => (d.layers = [layer('Bad', { synth: patch() })]),
    d => (d.snapshots = [{ name: 'Recursive', patch: { ...p, design: { ...p.design, snapshots: [] } } }]),
  ]) {
    const edited = structuredClone(p)
    breakIt(edited.design)
    assert.throws(() => validatePatch(edited), /Sound Lab/)
  }
  assert.throws(() => checkDesign({ ...newDesign(), engine: engine('additive') }))
  assert.throws(() => playedValue({ s: 'beacon', note: 60, labX: 0 }, [p]), /automation/)
  assert.throws(() => playedValue({ s: 'vox_1', macro1: 0.3 }, [], {}), /automation/)
})

test('extracted dynamics, rhythm and pitch reflect the selected source', () => {
  const pcm = tone(220, rate * 2)
  pcm.fill(0, 0, rate)
  const { dynamics, rhythm, pitch } = extractSignals(buffer(pcm))
  assert.equal(dynamics[0], 0)
  assert.ok(dynamics[20] > 0.95 && pitch[20] > 0.95)
  assert.equal(rhythm[16], 1)
  assert.ok(rhythm[17] < 0.04)
  const d = newDesign()
  assert.deepEqual(macroValues(d, { labMacro: 'edge', labValue: 1.5, macro2: 0.7 }), [0, 0.7, 1, 0])
})

test('per-note engine controls stay within the editor ranges and leave the patch intact', () => {
  const drum = engine('drum')
  const hit = eventEngine(drum, { labParam: 'hz', labAmount: 750, labSeed: 5 })
  assert.equal(hit.hz, 560)
  assert.equal(hit.seed, 5)
  assert.equal(drum.hz, 60)
  assert.equal(eventEngine(drum, { labParam: 'type', labAmount: 1 }), drum)
})

test('hybrid corner weights, key ranges and velocity gates are independent', () => {
  const d = newDesign()
  d.layers = Array.from({ length: 4 }, () => layer('Tone', { engine: engine('physical') }))
  assert.deepEqual(weights(d, { labX: 0, labY: 1 }, 220), [0, 0, 0.8, 0])
  assert.deepEqual(weights(d, {}, 220), [0.4, 0.4, 0.4, 0.4])
  d.layers[1].high = 56
  d.layers[2].min = 80
  d.layers[3].enabled = false
  assert.deepEqual(weights(d, { velocity: 0.5 }, 220), [0.4, 0, 0, 0])
})

test('engine renders are bounded, portable and deterministic across sample sources and exciters', () => {
  const s = embed(buffer(tone(220, rate * 3)), 'Vowel.wav')
  assert.equal(decode(s).length, rate * 2)
  for (const type of ['granular', 'spectral', 'sample', 'additive', 'physical', 'drum', 'texture']) {
    const e = engine(type, ['granular', 'spectral', 'sample', 'physical'].includes(type) ? s : undefined)
    const waves = synthesize(e)
    for (const a of waves) assert.ok(peak(a) > 0.1 && peak(a) <= 1, type)
    assert.deepEqual(waves, synthesize(structuredClone(e)))
    if (waves.length === 2) assert.notDeepEqual(waves[0], waves[1])
  }
  const e = engine('physical', s)
  assert.notDeepEqual(synthesize(e), synthesize({ ...e, exciter: 'Recording', resonator: 'Tube' }))
  const drum = engine('drum')
  assert.equal(peak(synthesize({ ...drum, attack: 0, noise: 0, body: 0 })[0]), 0)
})

test('seeded variation locks, donor interpolation and history recall preserve the original patch', () => {
  const p = patch(),
    other = patch()
  p.design.engine = engine('drum')
  other.cutoff = 800
  const params = { seed: 22, amount: 0.3, locks: ['engine.hz', 'drive'] }
  const a = vary(p, params)
  assert.deepEqual(a, vary(p, params))
  assert.equal(a.design.engine.hz, p.design.engine.hz)
  assert.notEqual(a.design.engine.seed, p.design.engine.seed)
  assert.equal(a.drive, p.drive)
  assert.equal(vary(p, { ...params, other, amount: 0, blend: 1 }).cutoff, 800)
  p.design.snapshots = [{ name: 'Before', patch: snapshot(p) }]
  const change = { ...a, design: { ...a.design, snapshots: p.design.snapshots } }
  const recalled = restore(change, p.design.snapshots[0])
  assert.deepEqual(snapshot(recalled), snapshot(p))
  assert.doesNotThrow(() => validatePatch(recalled))
})

test('pitch and formants can move independently and correction respects the selected scale', () => {
  const process = (hz, options) => {
    const original = tone(hz)
    const {
      channels: [out],
    } = vocal({ rate, channels: [original] }, options)
    assert.equal(out.length, original.length)
    assert.deepEqual(original, tone(hz))
    assert.notDeepEqual(out, original)
    return estimateRoot(out, rate)?.hz
  }
  assert.ok(Math.abs(process(220, { mode: 'shift', pitch: 7 }) - 329.63) < 3)
  assert.ok(Math.abs(process(220, { mode: 'shift', formant: -3 }) - 220) < 2)
  assert.ok(Math.abs(process(231, { mode: 'correct', key: 9, scale: 'Minor' }) - 220) < 3)
})

test('the vocal tools keep stereo alignment and apply reversible, tempo-based edits', () => {
  const input = tone()
  for (const mode of [
    'harmony',
    'double',
    'choir',
    'vocoder',
    'morph',
    'freeze',
    'stutter',
    'retrigger',
    'vowel',
    'breath',
    'consonant',
  ]) {
    const edit = { mode, pitch: 7, formant: 6, carrier: 110, bpm: 120, division: 4, repeats: 2 }
    const { channels } = vocal({ rate, channels: [input, input] }, edit)
    for (const out of channels) {
      assert.equal(out.length, input.length)
      assert.ok(peak(out) <= 1, mode)
      if (!['breath', 'consonant'].includes(mode)) assert.ok(peak(out) > 0.01, mode)
    }
    if (mode === 'stutter') assert.deepEqual(channels[0].slice(0, 3000), channels[0].slice(3000, 6000))
    assert.deepEqual(vocal({ rate, channels: [input] }, { ...edit, mix: 0 }).channels[0], input)
  }
})

test('scale lock, chord, arpeggio rests and velocity curves are reflected in the note take', () => {
  const p = { ...playDefaults, scale: 'Major', chord: 'Major', order: 'Up', steps: 'X-x', octaves: 2 }
  const notes = notesFor(p, 61)
  assert.deepEqual(notes, [60, 64, 67])
  assert.equal(arp(p, notes, 0).accent, 1)
  assert.equal(arp(p, notes, 1), null)
  assert.equal(arp(p, notes, 3).midi, 72)
  assert.equal(velocityFor({ ...p, curve: 'Hard' }, 0.5), 0.25)
  let time = 1200
  const recording = noteRecorder(() => time)
  const end = recording.add(60, 0.8, 120)
  time += 250
  end()
  time += 12
  recording.add(67, 0.4, 120)()
  const phrase = asPhrase(recording.notes, 'beacon', 240)
  assert.equal(phrase.length, 3840)
  assert.equal(phrase.events[0].duration, 480)
  assert.equal(phrase.events[1].tick, 480)
  assert.equal(phrase.events[1].velocity, 0.4)
})

test('legato retunes one held voice, returns to the previous key and releases on blur', () => {
  const p = patch()
  Object.assign(p.design.play, { glide: 0.1, legato: true })
  const calls = []
  const playing = player((_, midi) => {
    calls.push(midi)
    const end = () => calls.push('end')
    end.retune = (note, glide) => calls.push([note, glide])
    return end
  })
  playing.down('a', p, 60, 0.7, 120)
  playing.down('s', p, 62, 0.7, 120)
  playing.up('s')
  playing.stop()
  assert.deepEqual(calls, [60, [62, 0.1], [60, 0.1], 'end'])
})
