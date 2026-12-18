import test from 'node:test'
import assert from 'node:assert/strict'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

test('inline and global punchcard see final colors, piano roll sees the call site', async (t) => {
  const s = await startLanguage(new AbortController().signal)
  t.after(() => s.close())
  const source = 'note("c3 ~").color("red")._pianoroll().pianoroll()._punchcard().punchcard().color("cyan")'
  const { interactive } = await s.request({
    run: 23,
    song: {
      profile: 'strudel',
      runtimePin,
      bpm: 120,
      mode: 'live',
      patterns: [{ id: 'f', kind: 'code', source }],
    },
  })
  const { events } = await s.request({
    timing: { reset: { cycle: 0, seconds: 0, cps: 0.5 }, seconds: 2, live: true },
  })
  assert.equal(events.length, 1)
  assert.equal(interactive.widgets.length, 2)
  assert.equal(interactive.global.length, 2)
  const [e] = events
  for (const spec of [...interactive.widgets, ...interactive.global]) {
    const visual = e.visuals.find((v) => v.id === spec.id)
    assert.equal((visual.snapshot ?? e.value).color, spec.type === 'pianoroll' ? 'red' : 'cyan')
  }
})

test('all() and chained audio widgets keep the same audio event and tap distinct buses', async (t) => {
  const s = await startLanguage(new AbortController().signal)
  t.after(() => s.close())
  const source =
    'all(pianoroll({labels:1}))\n$: note("c4")._scope()._spectrum()._pitchwheel()._spiral()._print()\n$: note("c5")'
  const { interactive } = await s.request({
    run: 24,
    song: {
      profile: 'strudel',
      runtimePin,
      bpm: 120,
      mode: 'live',
      patterns: [{ id: 'f', kind: 'code', source }],
    },
  })
  const { events } = await s.request({
    timing: { reset: { cycle: 0, seconds: 0, cps: 0.5 }, seconds: 1, live: true },
  })
  assert.equal(events.length, 2)
  assert.equal(interactive.global[0].options.labels, 1)
  assert.deepEqual(
    events[0].value.analyze,
    interactive.widgets.filter((w) => ['scope', 'spectrum'].includes(w.type)).map((w) => w.id),
  )
  assert.equal(events[1].value.analyze, undefined)
  assert.equal(events[1].visuals[0].snapshot.note, 'c5')
})
