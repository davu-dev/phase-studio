import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gridFor } from '../src/studio/conductor.js'
import { checkRegion, crossfade, newRegion, regionAt, splitRegion } from '../src/sampler/regions.js'
import { compEdits, takeEdits } from '../src/record/comp.js'
import { cue, takeTempoMap } from '../src/record/session.js'
import { arrangeNotes, reviewClock } from '../src/record/transcribe.js'

const tempoMap = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }]
const grid = gridFor({ tempoMap })
const asset = { id: 'vox', sampleRate: 48000, frames: 72000 }

test('mapped WAVs retain source speed and loop phase at a seek, split and move', () => {
  const clip = newRegion('a', asset, 'track', 0, grid)
  assert.equal(clip.length, 1920)
  assert.equal(newRegion('b', asset, 'track', 480, grid).length, 1680)
  const audible = regionAt(clip, asset, 1440, grid)
  assert.equal(audible.sourceFrame, 48000)
  assert.equal(audible.frames, 24000)
  const extended = { ...clip, length: 3000 }
  assert.equal(regionAt(extended, asset, 1920, grid), null)
  assert.throws(() => splitRegion(extended, 1920, 'tail', asset, grid), /trim/)
  const loop = { ...extended, region: { ...clip.region, loop: true } }
  assert.equal(regionAt(loop, asset, 1920, grid).sourceFrame, 0)
  const [, right] = splitRegion(loop, 2160, 'right', asset, grid)
  checkRegion(right, asset)
  assert.equal(right.offset, 12000)
  assert.equal(regionAt({ ...right, start: 0 }, asset, 480, grid).sourceFrame, 24000)
})

test('successive fractional splits across tempo changes retain their sub-frame phase', () => {
  const wav = { ...asset, sampleRate: 44100 }
  const clock = gridFor({ tempoMap: [tempoMap[0], { tick: 16, bpm: 60 }] })
  const original = newRegion('first', wav, 'track', 0, clock)
  let last = original
  for (let tick = 1; tick <= 32; tick++) {
    last = splitRegion(last, tick, 'cut' + tick, wav, clock)[1]
    checkRegion(last, wav)
  }
  assert.equal(last.offset, 1102)
  assert.ok(Math.abs(regionAt(last, wav, 32, clock).fraction - .5) < 1e-8)
  assert.deepEqual(regionAt(last, wav, 64, clock), regionAt(original, wav, 64, clock))
})

test('overlapping fades have complementary gain at a tempo change and across a cut', () => {
  const a = newRegion('a', asset, 'track', 0, grid)
  const b = newRegion('b', asset, 'track', 480, grid)
  const [out, incoming] = crossfade(a, asset, b, asset, grid)
  assert.equal(out.fadeOutTicks, 1440)
  const left = { ...a, region: out }, right = { ...b, region: incoming }
  assert.deepEqual(regionAt(left, asset, 0, grid).fades, [
    { frame: 0, gain: 1 }, { frame: 12000, gain: 1 }, { frame: 24000, gain: 2 / 3 }, { frame: 72000, gain: 0 },
  ])
  assert.equal(regionAt(right, asset, 960, grid).fades[0].gain, 1 / 3)
  const [l, r] = splitRegion(left, 1200, 'second', asset, grid)
  assert.equal(regionAt(l, asset, 0, grid).fades.at(-1).gain, .5)
  assert.equal(regionAt(r, asset, 1200, grid).fades[0].gain, .5)
})

test('punch, comp and latency compensation retain wall-clock offsets and the captured tempo history', () => {
  const song = { id: 's', bpm: 90, tempoMap, clips: [], assets: [asset] }
  const source = { id: 'a', asset, start: 0, trackId: 'track' }
  const first = takeEdits(song, source)
  const take = first.edits[0].payload.take
  assert.deepEqual(take.tempoMap, [{ seconds: 0, cycle: 0, cps: .5 }, { seconds: .5, cycle: .25, cps: .25 }])
  assert.equal(first.clip.length, 1920)
  const recording = { ...song, clips: [first.clip], takes: [take] }
  const punch = { ...source, id: 'b', start: 480, asset: { ...asset, frames: 36000 } }
  const next = takeEdits(recording, punch)
  assert.equal(next.clip.length, 960)
  const remainder = next.edits.find(e => e.payload?.clip?.start === 1440)
  assert.equal(remainder.payload.clip.offset, 48000)
  assert.equal(compEdits(recording, 'a', { start: 1200, end: 1320 }).clip.offset, 36000)
  assert.equal(takeEdits(recording, punch, { overdub: true }).edits.some(e => e.type === 'remove'), false)
  const late = takeEdits(song, { ...source, offsetFrames: -36000 })
  assert.equal(late.clip.start, 1200)
  assert.deepEqual(late.edits[0].payload.take.tempoMap, [{ seconds: 0, cycle: 0, cps: .25 }])
  const recovered = takeTempoMap({ clips: [] }, { ...source, arrangeTempoMap: tempoMap, offsetFrames: 4800 })
  assert.deepEqual(recovered[1], { seconds: .6, cycle: .3, cps: .25 })
})

test('note review maps both edges of a note onto a different insertion grid', () => {
  const history = [{ seconds: 0, cycle: 0, cps: .5 }]
  const phrase = { length: 1920, events: [{ tick: 240, duration: 1440 }] }
  const placed = arrangeNotes(phrase, grid, history, 0, 480)
  assert.equal(placed.length, 1200)
  assert.deepEqual(placed.events, [{ tick: 240, duration: 840 }])
  const trimmed = takeTempoMap({ tempoMap }, { ...asset, start: 480, offsetFrames: 12000 })
  assert.equal(reviewClock(120, trimmed, .25)(1200), 1)
  assert.deepEqual(arrangeNotes(placed, grid, trimmed, .25, 480), placed)
})

test('a 3/8 count-in and continuing click follow the new downbeat and 2/4 tempo', t => {
  const clock = gridFor({ tempoMap, meterMap: [
    { tick: 0, numerator: 3, denominator: 8 }, { tick: 960, numerator: 2, denominator: 4 },
  ] })
  const notes = []
  const context = {
    currentTime: 0,
    createGain: () => ({ connect() {}, disconnect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
    createOscillator: () => ({
      frequency: {}, connect: gain => gain, stop() {},
      start(time) { notes.push([Math.round(time * 1000), this.frequency.value]) },
    }),
  }
  let schedule
  t.mock.method(globalThis, 'setInterval', fn => { schedule = fn })
  const control = new AbortController()
  const origin = cue({ context, grid: clock }, 1, true, control.signal)
  assert.equal(origin, .9)
  for (let ms = 80; ms <= 2400; ms += 80) {
    context.currentTime = ms / 1000
    schedule()
  }
  control.abort()
  assert.deepEqual(notes, [
    [150, 1320], [400, 880], [650, 880], [900, 1320], [1150, 880], [1400, 1320], [2400, 880],
  ])
})
