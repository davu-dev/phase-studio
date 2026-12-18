import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compatibilityReport } from './compat/acceptance.mjs'
import { liveRequirements } from '../src/strudel/workspace.js'

test('missing physical evidence and a fallback voice keep release certification open', () => {
  const entries = [
    { id: 'voice', binding: 's', family: 'E4', fixture: 's' },
    { id: 'device', binding: 'midi', family: 'E7', fixture: 'midi', device: 'MIDI' },
  ]
  const results = [{ id: 'voice', expected: 'sin', actual: 'triangle', status: 'pass', fallback: true }]
  const report = compatibilityReport({ version: 'pinned', entries, cases: entries }, { results })
  assert.equal(report.ready, false)
  assert.deepEqual(report.unverified, ['device'])
  assert.ok(report.failures.includes('voice'))
})

test('review identifies interactive, external, audio and visual requirements without evaluation', () => {
  const song = {
    profile: 'strudel',
    patterns: [
      { source: 'throw Error(); note("a4").csound("organ"); s("bd").midi(); slider(1); await initHydra()' },
    ],
  }
  const notes = liveRequirements(song).join(' ')
  for (const name of ['Csound', 'MIDI', 'controls', 'Hydra']) assert.ok(notes.includes(name))
  assert.deepEqual(liveRequirements({ ...song, profile: 'phase' }), [])
})

import { enterPerformance, collectPerformance } from '../src/strudel/performance.js'

test('regular performance captures exclude raw mouse and key values', () => {
  const inputs = { mousex: 0.1, mousey: 0.2, uiKey_0: 1, level: 0.3 }
  const session = {
    origin: 0,
    inputs,
    inputHistory: [],
    events: [],
    plan: { offset: 0, rateAt: () => 0.5, tempoHistory: [{ seconds: 0, cycle: 0, cps: 0.5 }] },
  }
  const take = { played: { tempoHistory: [], inputs: [], events: [] } }
  enterPerformance(take, session, 0)
  session.inputHistory.push({ start: 0.2, values: { ...inputs, level: 0.4 } })
  collectPerformance(take, session, 1)
  assert.deepEqual(
    take.played.inputs.map((x) => x.values),
    [{ level: 0.3 }, { level: 0.4 }],
  )
})
