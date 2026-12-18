import test from 'node:test'
import assert from 'node:assert/strict'
import { connect, startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

async function setup(t, source) {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  const song = { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns: [{id:'f',kind:'code',source}] }
  const { interactive } = await session.request({ run: 12, song })
  return { session, interactive }
}

test('painting closures stay out of the clock, scheduled events and offline queries', async t => {
  const { session, interactive } = await setup(t, `
    function never() { throw Error('painting was not requested') }
    note("c3 d3").draw(never, {lookahead: 1}).onPaint(never)
  `)
  assert.equal(interactive.global[0].type, 'draw')
  const timing = {reset:{ cycle:0, seconds:0, cps:0.5 }, seconds:2}
  for (const live of [false, true]) {
    const { events } = await session.request({timing:{ ...timing, live }})
    assert.deepEqual(events.map(e => e.value.note), ['c3', 'd3'])
  }
  await assert.rejects(session.request({paint:{width:600,height:320,cycle:0,cps:0.5,seconds:0}}), /OffscreenCanvas/)
})

test('a stalled drawing worker cannot answer a queued timing request with a late frame', async t => {
  let port, stopped = 0
  const worker = {
    postMessage(data) { port = data.port },
    terminate() { stopped++ },
  }
  const session = connect(worker, new AbortController().signal)
  t.after(() => { session.close(); port.close() })
  const first = session.request({ paint: {} })
  const next = session.request({ timing: { seconds: .1 } })
  const rejected = assert.rejects(next, /timed out/i)
  await assert.rejects(first, /timed out/i)
  port.postMessage({ result: 'late bitmap' })
  await rejected
  assert.equal(stopped, 1)
})

test('invalid drawing callbacks and excessive drawing windows have actionable diagnostics', async t => {
  await assert.rejects(setup(t, 'note(60).onPaint(123)'), /callback/)
  await assert.rejects(setup(t, 'note(60).draw(() => {}, {lookahead:1000})'), /cycles/)
})
