import assert from 'node:assert/strict'
import test from 'node:test'
import { timeAt, cycleAt } from '../src/strudel/clock.js'
import { commitWindow } from '../src/strudel/hooks.js'

test('dynamic tempo and partial events share one clock', () => {
  const tempoHistory = [
    { cycle: 0, seconds: 0, cps: 0.5 },
    { cycle: 1, seconds: 2, cps: 1 },
  ]
  assert.equal(timeAt(2, tempoHistory), 3)
  assert.equal(cycleAt(2.5, tempoHistory), 1.5)
  const speculative = { sends: [] }
  const run = { generation: 1, send: (event) => speculative.sends.push(event.start) }
  const events = [0, 0, 1, 2].map((start, i) => ({ generation: 1, id: String(i), start }))
  const reference = { onsets: [0, 0, 1, 2] }
  const committed = { onsets: speculative.sends }
  commitWindow(run, { events, start: 0, end: 2, speculative: true })
  assert.deepEqual(speculative.sends, [])
  commitWindow(run, { events, start: 0, end: 2 })
  commitWindow(run, { events, start: 1, end: 3 })
  assert.deepEqual(committed.onsets, reference.onsets)
})

import { performanceProbe } from './compat/clock.mjs'
import reference from './compat/clock.json' with { type: 'json' }

test('the five-minute edit matches reference onsets, gates and callbacks', async () => {
  assert.deepEqual(await performanceProbe(), reference.fiveMinutes)
  const replay = await performanceProbe(true)
  assert.equal(replay.callbacks, 0)
  assert.equal(replay.schedule, reference.fiveMinutes.schedule)
})

import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

async function open(t, source) {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  await session.request({
    run: 23,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{ id: 'file', kind: 'code', source }] },
  })
  return session
}
const reset = { cycle: 0, seconds: 0, cps: 0.5 }
test('partial signals, dominant hooks and legacy clock arguments use the committed worker', async (t) => {
  const session = await open(
    t,
    `const sends=[]
const observe=(...args)=>sends.push([args[0].part.begin.toFraction(),...args.slice(1)])
$: note("c4").onTrigger(observe)
$: s("bd").onSchedule(observe,false).onSchedule(observe)
$: s("sd").onSchedule(observe,false)
$: sine._processParts().onSchedule(observe)
$: sine.onSchedule(observe)
$: s("hh").cpm(60)
log: s("hh").filter(()=>getTime()===999).fmap(()=>({sends}))`,
  )
  const { events } = await session.request({ timing: { reset, seconds: 0.2, live: true } })
  assert.deepEqual(
    events.filter((e) => !e.silent).map((e) => e.value.s),
    ['sd', 'hh'],
  )
  const commit = { ids: events.filter((e) => e.hook).map((e) => [e.id, e.seconds]), now: 0, origin: 0.11 }
  const observe = async () =>
    (await session.request({ arc: { start: 999, end: 1000 } })).events.find((e) => e[2].sends)[2].sends
  assert.deepEqual(await observe(), [])
  session.port.postMessage({ commit })
  session.port.postMessage({ commit })
  const sends = await observe()
  assert.deepEqual(sends[0], ['0', 0, 0.5, 0.11])
  assert.deepEqual(
    sends.slice(4).map((s) => s[0]),
    ['0', '1/40', '1/20', '3/40'],
  )
})

test('dense arcs retain distinct rational onsets and reject true simultaneous overflow', async (t) => {
  const session = await open(t, 's("bd").fast(3072)')
  const { events } = await session.request({ timing: { reset, seconds: 2 } })
  assert.equal(events.length, 3072)
  assert.equal(new Set(events.map((e) => e.part[0])).size, 3072)
  const crowded = await open(t, 'stack(...Array(2049).fill(s("bd")))')
  await assert.rejects(crowded.request({ timing: { reset, seconds: 0.05 } }), /simultaneous/)
})

import { planRange } from '../src/strudel/performance.js'
import { checkPlayed } from '../src/arrange/played.js'

test('range scans inherit earlier tempo and trim only the output gate', async (t) => {
  const session = await open(t, 'setCps(.5)\nclock: cps("<.5 1>")\nlead: note("c4").slow(2)')
  const query = (timing) => session.request({ timing })
  for (const [start, end, seconds] of [
    [0.25, 1, 1.5],
    [1, 2, 1],
    [1.5, 2.5, 1.5],
  ]) {
    const plan = await planRange({ timing: query }, { mode: 'live' }, 120, { start: start * 3840, end: end * 3840 })
    assert.equal(plan.frames, seconds * 44100)
    const held = plan.batches.flat().find((e) => e.value.note === 'c4')
    assert.equal(held.start, 0)
    assert.equal(held.gate, 4)
    assert.equal(held.duration, seconds)
  }
})

test('import rejects invalid captured clocks and event data', () => {
  const record = {
    version: 1,
    seconds: 2,
    mix: [{ seconds: 0, volume: 0.5 }],
    tempoHistory: [{ seconds: 0, cps: 0.5, cycle: 0 }],
    events: [],
    inputs: [],
    revisions: [],
  }
  checkPlayed(record)
  assert.throws(() => checkPlayed({ ...record, version: 2 }), /captured/)
  assert.throws(() => checkPlayed({ ...record, events: [{ seconds: 3 }] }), /captured/)
  assert.throws(() => checkPlayed({ ...record, tempoHistory: [{ seconds: 0, cps: 0, cycle: 0 }] }), /captured/)
})

import { performancePlan } from '../src/strudel/performance.js'
test('a shared tempo anchor moves the next window to the same phase even after a late message', async (t) => {
  for (const ahead of [0.17, 0.24]) {
    const session = await open(t, 's("hh*32")')
    const plan = await performancePlan({ timing: (timing) => session.request({ timing }) }, 240, { synced: true })
    await plan.next(ahead)
    const anchor = { seconds: 0.2, cycle: 0.2, cps: 3 }
    await plan.next(0.2, anchor)
    await plan.next(0.3, anchor)
    assert.ok(Math.abs(plan.cycle - (0.2 + (plan.until - 0.2) * 3)) < 1e-8)
  }
})

import { seedHeld } from '../src/strudel/history.js'
import { capturedWindows, playedEvents } from '../src/arrange/played.js'
test('a carried sample resumes with its actual gate and elapsed source position', () => {
  const played = { events: [] }
  const sample = {
    start: -0.5,
    elapsed: 0.25,
    duration: 0.1,
    played: true,
    carried: true,
    value: { s: 'bd' },
    sample: { assetId: 'hit' },
    samplePlan: { remaining: 2, length: 1.9, gate: 2.15 },
  }
  seedHeld(played, { origin: 1, events: [sample, { ...sample, played: false }, { ...sample, start: -2 }] }, 1.5)
  assert.equal(played.events.length, 1)
  assert.equal(played.events[0].elapsed, 1.25)
  assert.equal(played.events[0].sampleGate, 2.15)
  assert.equal(played.events[0].sampleId, 'hit')
})

test('capture subwindows partition onsets and issue one mix entry per wrap', () => {
  const clip = {
    start: 0,
    offset: 0,
    length: 3840,
    performance: {
      events: Array.from({ length: 3072 }, (_, n) => ({ seconds: n / 1536, duration: 0.001, value: { s: 'bd', n } })),
      mix: [
        { seconds: 0, volume: 0.8 },
        { seconds: 0.67, volume: 0.3 },
      ],
    },
  }
  const rows = capturedWindows(
    [clip],
    [0, 3840].map((output) => ({ range: { start: 0, end: 3840 }, output, resume: true })),
    120,
  )
  const events = rows.flatMap((w) => [...playedEvents(clip, w.range.start, w.range.end, w.resume, 120, new Map())])
  assert.equal(events.filter((e) => e.initial).length, 2)
  assert.deepEqual(
    events.filter((e) => e.volume == null).map((e) => e.value.n),
    Array.from({ length: 6144 }, (_, i) => i % 3072),
  )
})

test('checking a sparse edit preserves the handoff, query draws and pending hooks until refill', async (t) => {
  const session = await open(t, `const sends=[]
const draws = new Set()
const once = h => {
  if (getTime() < 100 && draws.has(getTime())) throw Error("queried a draw twice")
  draws.add(getTime())
  return {...h,gain:Math.random()}
}
setcps(1)
$: cps("<1 2>")
$: s("~ bd").fmap(once).onSchedule((h)=>sends.push(h.value.s),false)
log: s("hh").filter(()=>getTime()===999).fmap(()=>({sends}))`)
  const plan = await performancePlan({ timing: (timing) => session.request({ timing }) }, 240)
  await plan.next(0.2)
  const checked = await plan.preflight(1.1, false)
  assert.deepEqual(checked.filter((e) => !e.silent).map((e) => e.value.s), ['bd'])
  assert.equal(plan.until, 0.2)
  assert.equal(plan.cycle, 0.2)
  assert.equal(plan.tempoHistory.length, 1)
  const inspect = async () =>
    (await session.request({ arc: { start: 999, end: 1000 } })).events.find((e) => e[2].sends)[2].sends
  assert.deepEqual(await inspect(), [])
  assert.deepEqual(await plan.next(0.3), [])
  const [event] = await plan.next(0.1)
  assert.deepEqual(event.value, checked.find((e) => !e.silent).value)
  session.port.postMessage({ commit: { ids: [[event.id, event.start]], now: 0.4, origin: 0.11 } })
  assert.deepEqual(await inspect(), ['bd'])
  await plan.next(0.6)
  assert.equal(plan.rateAt(1.1), 2)
  assert.ok(Math.abs(plan.cycle - 1.4) < 1e-8)
})

test('a control change updates a preflighted onset before its committed window', async (t) => {
  const session = await open(t, 's("~ bd").gain(signal((t,c)=>c.level ?? .25))')
  const inputs = {}
  const plan = await performancePlan({ timing: (timing) => session.request({ timing }) }, 240, { inputs })
  await plan.next(0.2)
  const checked = await plan.preflight(4, true)
  assert.deepEqual(checked.map((e) => e.value.gain), [0.25])
  inputs.level = 0.75
  assert.deepEqual((await plan.next(0.4)).map((e) => e.value.gain), [0.75])
  assert.equal(plan.tempoHistory.length, 1)
})

test('a preflight boundary between pulses cannot split a partial hook into two callbacks', async (t) => {
  const session = await open(t, 'sine._processParts().onSchedule(()=>{})')
  const plan = await performancePlan({ timing: (timing) => session.request({ timing }) }, 240)
  await plan.next(0.2)
  await plan.preflight(0.123, false)
  assert.deepEqual((await plan.next(0.2)).map(e => e.part[0]), ['1/5', '1/4', '3/10', '7/20'])
})

for (const [window, beat] of [['initial', 'bd'], ['later', '~ bd ~ ~']]) {
  test('a hook in the ' + window + ' window controls subsequent notes and sample choices during preflight', async (t) => {
    const session = await open(t, `let level = 0
$: s("${beat}").onSchedule(() => { level += 1 })
$: note("~ a3").gain(signal(() => level))
$: s("~ hh").fmap(() => ({ s: level ? 'hh' : 'unrequested' }))
log: s("hh").filter(()=>getTime()===999).fmap(()=>({level}))`)
    const program = {
      timing: (timing) => session.request({ timing }),
      dispatch: (commit) => session.port.postMessage({ commit }),
    }
    const level = async () =>
      (await session.request({ arc: { start: 999, end: 1000 } })).events.find((e) => 'level' in e[2])[2].level
    const plan = await performancePlan(program, 120)
    const first = await plan.next(0.2)
    const checked = await plan.preflight(4, false)
    assert.equal(await level(), 0)
    const gains = []
    for (let i = 0; i < 39; i++) {
      const batch = i === 0 ? first : await plan.next(0.1)
      const ids = batch.filter((e) => e.hook).map((e) => [e.id, e.start])
      if (ids.length) program.dispatch({ ids, now: i * 0.1, origin: 0.11 })
      for (const event of batch) if (event.value.note) gains.push(event.value.gain)
    }
    assert.deepEqual(gains, [1, 2])
    assert.equal(await level(), 2)
    assert.ok(!checked.some((e) => e.value.s === 'unrequested'))
  })
}
