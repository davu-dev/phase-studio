import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileScore } from '../src/studio/score.js'
import { handoff, playback, renderPlan, scheduleWindow } from '../src/studio/transport.js'

const song = {
  mode: 'arrange', bpm: 120, patterns: [{
    id: 'lead', kind: 'code', homeTrackId: 'home', name: 'lead',
    source: 'stack(note("[c3,e3,g3]").slow(2),s("bd*4"))',
  }],
  clips: [{ id: 'clip', patternId: 'lead', trackId: 'bus', start: 0, length: 4800, offset: 0 }],
}

function trace(score, plan, step, length) {
  const result = []
  for (let start = 0; start < length; start += step) {
    for (const window of plan.windows(start, Math.min(start + step, length))) {
      result.push(...scheduleWindow(plan, window, score.events(window.range, window.resume)))
    }
  }
  return result
}

test('render one traversal only, with the same held gates and onsets as live lookahead', async () => {
  const score = await compileScore(song)
  const loop = { start: 480, end: 3360 }
  const live = playback(song, score.bpm, { loop })
  const offline = renderPlan({ ...song, loop }, score.bpm, loop)
  const liveTrace = trace(score, live, 491, 2880)
  const offlineTrace = trace(score, offline, 11520, 5760)
  assert.deepEqual(liveTrace, offlineTrace)
  assert.deepEqual(liveTrace.map(e => e.start), [0, 0, 0, .25, .75, 1.25])
  assert.deepEqual(liveTrace.map(e => e.duration), [1.5, 1.5, 1.5, .5, .5, .25])
  assert.ok(liveTrace.every(e => e.trackId === 'bus' && e.fileId === 'lead'))
  assert.equal(offline.seconds, 1.5)
  const resumed = liveTrace.filter(e => e.start === 0)
  assert.equal(resumed.filter(e => e.value.s === 'bd').length, 0)
  const remainingHeld = resumed.filter(e => e.value.note === 'c3')
  assert.equal(remainingHeld.length, 1)
})

test('wraps split output time without overlaps, even at a chunk boundary', async () => {
  const score = await compileScore(song)
  const plan = playback(song, 120, { from: 1440, loop: { start: 960, end: 1920 } })
  const events = trace(score, plan, 480, 2500)
  assert.deepEqual(events.filter(e => e.value.s).map(e => e.start), [.25, .75, 1.25])
  assert.deepEqual(events.filter(e => e.value.note === 'c3').map(e => e.duration), [.25, .5, .5, .5])
  assert.equal(plan.tickAt(480), 960)
  assert.equal(plan.tickAt(1450), 970)
})

test('fresh Live starts skip pre-roll, nonzero locates resume once and preserve natural drum lengths', async () => {
  const live = { ...song, mode: 'live' }
  const score = await compileScore(live)
  const plan = playback(live, 120, { from: 480 })
  const fresh = playback(live, 120)
  assert.equal([...fresh.windows(0, 480)][0].resume, false)
  assert.equal([...renderPlan(live, 120).windows(0, 480)][0].resume, false)
  assert.equal(fresh.tickAt(99999), 99999)
  const events = trace(score, plan, 120, 1920)
  assert.equal(events.filter(e => e.value.note).length, 3)
  assert.equal(events.find(e => e.value.s).gateLimit, Infinity)
  const finite = playback(song, 120, { from: 3840 })
  assert.equal(trace(await compileScore(song), finite, 720, 1920).find(e => e.value.s).gateLimit, .5)
  assert.equal(finite.tickAt(1200), 4800)
})

test('reject zero-length material, invalid clock inputs, runaway loops and oversized renders', () => {
  assert.throws(() => playback({ ...song, clips: [] }, 120), /clip/i)
  for (const bpm of [NaN, Infinity, -1, 0]) assert.throws(() => playback(song, bpm), /tempo/i)
  for (const from of [0.1, NaN, Infinity, -1, 4800]) assert.throws(() => playback(song, 120, { from }))
  for (const end of [0, -1, 1, NaN, Infinity, 0.5]) {
    assert.throws(() => playback(song, 120, { loop: { start: 0, end } }))
  }
  assert.throws(() => renderPlan(song, 120, { start: 50, end: 50 }))
  const live = { ...song, mode: 'live' }
  assert.throws(() => renderPlan(live, 120, { start: 0, end: 1152001 }), /10 minutes/)
  assert.equal(renderPlan(live, 120, { start: 0, end: 1152000 }).seconds, 600)
  const wavFrames = renderPlan({ ...live, loopCycles: 4 }, 128).frames
  assert.equal(wavFrames, 330750)
})

test('a locate before the loop crosses its start once without resuming until the wrap', () => {
  const loop = { start: 960, end: 1920 }
  const plan = playback(song, 120, { from: 480, loop })
  assert.equal([...plan.windows(480, 960)][0].resume, false)
  assert.equal([...plan.windows(1440, 1920)][0].resume, true)
  assert.throws(() => playback(song, 120, { loop, from: Infinity }))
  assert.throws(() => playback({ ...song, clips: [{ start: 0, length: Infinity }] }, 120))
  const fast = playback(song, 320, { loop: { start: 0, end: 60 } })
  assert.equal([...fast.windows(0, 5120)].length, 86)
})

test('tempo badge follows the controlling literal when earlier calculations were superseded', async () => {
  const { calculatedTempo } = await import('../src/project.js')
  const pattern = { id: 'a', source: 'setcpm(25 + 2)\nsetcpm(128 / 4)\ns("bd")' }
  assert.equal(calculatedTempo({ patterns: [pattern] }, 'a'), false)
  pattern.source = 'setcpm(128 / 4)\nsetcps(1)\ns("bd")'
  assert.equal(calculatedTempo({ patterns: [pattern] }, 'a'), true)
})

test('short loops at bar 129 carry extended gates without replaying history on every wrap', async t => {
  globalThis.phaseOnsets = 0
  t.after(() => { delete globalThis.phaseOnsets })
  const late = {
    ...song, bpm: 128,
    patterns: [{
      ...song.patterns[0],
      source: 'stack(note("c3").clip(1.5),s("bd")).withValue(v => ({...v,n:++globalThis.phaseOnsets}))',
    }],
    clips: [{ ...song.clips[0], length: 500000 }],
  }
  const plan = playback(late, 128, { loop: { start: 491520, end: 491640 } })
  const events = trace(await compileScore(late), plan, 2048, 4096)
  const drums = events.filter(e => e.value.s === 'bd')
  assert.equal(drums.length, 35)
  assert.equal(new Set(drums.map(e => e.value.n)).size, 35)
  assert.equal(events.filter(e => e.value.note === 'c3').length, 70)
  // At most one scan of 128 cycles x two parts, then two per window (one wrap spans chunks).
  assert.ok(globalThis.phaseOnsets <= 256 + 2 * 36, 'queried ' + globalThis.phaseOnsets + ' onsets')
})

test('a late slow-tempo update cannot retire the old graph before its next kick', async () => {
  const slow = { ...song, mode: 'live', bpm: 36, patterns: [{ ...song.patterns[0], source: 's("bd*20")' }] }
  const score = await compileScore(slow)
  const plan = playback(slow, 36)
  const session = { plan, origin: 0, until: 1152 }
  // A 350 ms retry lead after 1.40 seconds targets tick 1200. The kick
  // at 1152 belongs to the next unscheduled window of the old graph.
  assert.deepEqual(score.events({ start: 1152, end: 1200 }).map(e => e.tick), [1152])
  assert.throws(() => handoff(session, 1.40, .35), /still playing/)
  assert.equal(handoff({ ...session, until: 1200 }, 1.40, .35).from, 1200)
})
