import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreLine } from '../src/strudel/csound.js'

test('Csound p-fields preserve frequency, fractional MIDI, duration and gain conventions', () => {
  const event = {
    csound: { instrument: 'organ', frequency: 440 },
    value: { note: 'a4', gain: 0.5 },
    gate: 0.5,
    cps: 0.5,
  }
  assert.match(scoreLine(event, 0.1), /^i "organ" 0.1 0.25 440 0.1 "note\/a4/)
  event.csound = { instrument: 1, frequency: 445, midi: true }
  assert.match(scoreLine(event, 0.2), /^i 1 0.2 0.25 69\.1\d+ 57\.15/)
  event.csound.instrument = 'bad"\\n'
  assert.throws(() => scoreLine(event, 0.1))
})
