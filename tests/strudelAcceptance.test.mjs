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
    patterns: [
      { source: 'throw Error(); note("a4").csound("organ"); s("bd").midi(); slider(1); await initHydra()' },
    ],
  }
  const notes = liveRequirements(song).join(' ')
  for (const name of ['Csound', 'MIDI', 'controls', 'Hydra']) assert.ok(notes.includes(name))
  assert.deepEqual(liveRequirements({ patterns: [{ source: 'note(60)' }] }), [])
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

test('standalone review identifies automation and captured engines and never silently substitutes their voices', async () => {
  const { exportRequirements } = await import('../src/strudel/requirements.js')
  const { performanceTrace, playedValue } = await import('../src/visual/capture.js')
  const song = { mode:'arrange', patterns:[{kind:'code', source:'throw Error("must not execute")'}],
    tracks:[{id:'t',delaySend:.3}], lanes:[{targetId:'t',parameter:'cutoff'}],
    clips:[{performance:{orchestra:'instr Tone\nendin',events:[{csound:{}},{value:{_phaseExtension:{kind:'graph'}}}]}}] }
  const report = exportRequirements(song,true).join(' ')
  for (const term of ['Csound', 'orchestra','extension','Low-pass','routing']) assert.ok(report.includes(term),term)
  const trace = performanceTrace()
  trace.queue({fileId:'f',trackId:'t',value:{s:'sine',_phaseExtension:{kind:'graph'}}},0,0)
  trace.queue({fileId:'f',trackId:'t',value:{note:'c4'},csound:{frequency:260}},1,0)
  trace.advance(2,{t:1})
  const [extension, csound] = trace.events()
  assert.throws(()=>playedValue(extension.value),/extension/)
  assert.throws(()=>playedValue(csound.value),/Csound/)
  assert.equal(JSON.stringify(trace.events()).includes('frequency'),false)
})
