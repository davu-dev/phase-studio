import assert from 'node:assert/strict'
import test from 'node:test'
import { createAudioProject, copySong, uid } from '../src/project.js'
import { applyBatch } from '../src/studio/edits.js'
import { playback } from '../src/studio/transport.js'
import { cue, recordEdits, takeTempoMap } from '../src/record/session.js'

test('the count-in and click follow bar lines even when recording from a fractional beat', () => {
  function run(tick, bars) {
    const notes = []
    const context = {
      currentTime: 0,
      createGain: () => ({
        connect() {}, disconnect() {},
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      }),
      createOscillator: () => ({
        frequency: {}, connect: gain => gain,
        start(time) { notes.push([time, this.frequency.value]) }, stop() {},
      }),
    }
    const control = new AbortController()
    try {
      const origin = cue({ context, monitor: {}, bpm: 120 }, bars, true, control.signal, tick)
      return { origin, notes }
    } finally { control.abort() }
  }
  assert.deepEqual(run(1920, 1), { origin: 2.15, notes: [[.15, 880]] })
  assert.deepEqual(run(3720, 0), { origin: .15, notes: [[.2125, 1320]] })
  assert.deepEqual(run(480, 0), { origin: .15, notes: [] })
})

test('recording starts beyond the last placement and does not wrap at a loop edge', () => {
  const song = { ...createAudioProject('Voice'), loop: { start: 0, end: 3840 } }
  const plan = playback(song, 120, { from: 7680, recording: true })
  assert.equal(plan.tickAt(3840), 11520)
  assert.deepEqual([...plan.windows(0, 4800)].map(w => w.range), [{ start: 7680, end: 12480 }])
  assert.throws(() => playback(song, 120), /clip/)
})

test('a split pair uses one batch with one WAV per hash and two independent take references', () => {
  const song = createAudioProject('Lines')
  const asset = { id:'a'.repeat(64), format:'wav', name:'Voice.wav', sampleRate:48000, channels:1, frames:96000, byteLength:192044 }
  const source = { asset, projectId:song.id, start:3840, frames:96000, sampleRate:48000, bpm:120 }
  const pair = [0, 1].map(i => ({ ...source, trackId:uid(), id:uid(), offsetFrames: i ? 480 : -4800 }))
  const { edits, media } = recordEdits(song, pair)
  const saved = applyBatch(song, { projectId:song.id, revision:song.revision, edits })
  assert.equal(media.length, 1)
  assert.equal(song.assets.length, 0)
  assert.equal(saved.tracks.length, 2)
  assert.deepEqual(saved.clips.map(c => [c.start, c.offset]), [[4032, 0], [3840, 480]])
  assert.equal(saved.revision, song.revision + 1)
  assert.deepEqual(copySong(saved, uid).takes.map(t => t.tempoMap[0].cps), [.5, .5])
  assert.throws(() => recordEdits(saved, pair), /already/)
  assert.throws(() => recordEdits(createAudioProject('Another song'), pair), /belong/)
})

test('recording over a captured tempo change rebases the musical clock onto the original WAV', () => {
  const take = { start:960, frames:96000, sampleRate:48000, bpm:120, offsetFrames:4800 }
  const tempoHistory = [{ seconds:0, cycle:8, cps:.5 }, { seconds:1, cycle:8.5, cps:1 }]
  const performance = { tempoHistory, seconds:2 }
  const clip = { performance, start:0, length:3840, offset:0 }
  const expected = [{ seconds:0, cycle:0, cps:.5 }, { seconds:.6, cycle:.3, cps:1 }, { seconds:1.6, cycle:1.3, cps:.5 }]
  assert.deepEqual(takeTempoMap({ clips:[clip, clip] }, take), expected)
  assert.deepEqual(takeTempoMap({ clips:[{ ...clip, muted:true }] }, take), undefined)
  assert.equal(takeTempoMap({ clips:[clip, { ...clip, offset:480 }] }, take), undefined)
})
