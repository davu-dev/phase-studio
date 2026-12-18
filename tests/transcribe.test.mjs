import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrangeNotes, transcribe } from '../src/record/transcribe.js'
import { checkPhrase } from '../src/visual/code.js'

function tone(seconds, frequency, rate = 48000) {
  let phase = 0
  return Float32Array.from({ length: rate * seconds }, (_, i) => {
    phase += 2 * Math.PI * frequency(i / rate) / rate
    return .3 * Math.sin(phase)
  })
}

test('A3, rest, C4 stay in time without editing PCM or inserting a song edit', () => {
  for (const rate of [8000, 44100, 48000, 96000]) {
    const hum = tone(1.25, t => t < .5 ? 220 : 261.63, rate)
    hum.fill(0, .5 * rate, .75 * rate)
    const original = hum.slice()
    const { phrase, confidence, uncertainRanges } = transcribe(hum, rate, 120)
    checkPhrase(phrase, 'notes')
    assert.deepEqual(phrase.events.map(e => e.midi), [57, 60])
    assert.equal(phrase.events[0].tick, 0)
    assert.ok(Math.abs(phrase.events[0].duration - 960) <= 48)
    assert.ok(Math.abs(phrase.events[1].tick - 1440) <= 48)
    assert.equal(phrase.length, 2400)
    assert.ok(confidence.length === 2 && confidence.every(c => c >= .85))
    assert.deepEqual(uncertainRanges, [])
    assert.deepEqual(hum, original)
  }
})

test('steady vibrato and brief pitch excursions stay one note, rests split repeated pitches', () => {
  const vibrato = tone(1, t => t > .4 && t < .42 ? 400 : 220 + 5 * Math.sin(t * 12 * Math.PI))
  assert.deepEqual(transcribe(vibrato, 48000, 90).phrase.events.map(e => e.midi), [57])
  vibrato.fill(0, 9600, 14400)
  assert.deepEqual(transcribe(vibrato, 48000, 90).phrase.events.map(e => e.midi), [57, 57])
})

test('silence creates no notes, noise, weak tones, slides and simultaneous pitches are flagged', () => {
  const empty = transcribe(new Float32Array(48000), 48000, 120)
  assert.equal(empty.phrase.events.length, 0)
  assert.deepEqual(empty.uncertainRanges, [])
  let seed = 1234
  const hum = tone(1, () => 220)
  const second = tone(1, () => 330)
  const close = tone(1, () => 235)
  for (const samples of [
    hum.map(() => (seed = seed * 16807 % 2147483647) / 1073741824 - 1),
    hum.map(v => v * .01),
    tone(1, t => 160 + t * 200),
    hum.map((v, i) => v + second[i]),
    hum.map((v, i) => v + close[i]),
  ]) {
    const result = transcribe(samples, 48000, 120)
    assert.ok(result.uncertainRanges.length)
    assert.ok(result.confidence.every(c => c < .85))
  }
})

test('the take clock maps both edges of a held note, including trimmed starts', () => {
  const hum = tone(1, () => 220)
  const tempoMap = [{ seconds: 0, cycle: 1, cps: .5 }, { seconds: .5, cycle: 1.25, cps: 1 }]
  const { phrase } = transcribe(hum, 48000, 120, { tempoMap, offsetSeconds: .25 })
  assert.equal(phrase.length, 3360)
  assert.equal(phrase.events[0].tick, 0)
  assert.equal(phrase.events[0].duration, 3360)
  assert.throws(() => transcribe(hum, 48000, 120, { tempoMap: [{ cps: 0 }] }), /tempo/i)
})

test('inserted notes keep the auditioned timing across tempo changes and trimmed starts', () => {
  const map = [{ seconds: 0, cycle: 0, cps: .5 }, { seconds: .5, cycle: .25, cps: 1 }]
  const { phrase } = transcribe(tone(1, () => 220), 48000, 120, { tempoMap: map, offsetSeconds: .25 })
  const edited = { ...phrase, events: [{ ...phrase.events[0], tick: 240, duration: 720 }] }
  const arranged = arrangeNotes(edited, 120, map, .25)
  assert.equal(arranged.length, 1920)
  assert.deepEqual(arranged.events, [{ ...edited.events[0], tick: 240, duration: 480 }])
  assert.equal(edited.events[0].duration, 720)
  assert.equal(arrangeNotes(phrase, 90, map, .25).events[0].duration, 1440)
  assert.equal(arrangeNotes(phrase, 90, undefined, .25), phrase)
})
