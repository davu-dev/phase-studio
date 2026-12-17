import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { compilePatterns } from '../src/engine-patterns.js'
import { encodeStereo } from '../src/engine-encoding.js'

const file = (id, code) => ({ id, name: id + '.strudel', code })

test('Strudel files share a tempo and keep distinct local declarations and labels', async () => {
  const files = [
    file('drums', 'setcpm(120 / 4)\nconst layer = s("bd*4")\n$: layer\n$: s("~ sd ~ sd")'),
    file('lead', 'const layer = n("0 2 4 6").scale("F3:minor")\n$: layer.s("glass_pluck").clip(.5)'),
  ]
  const { bpm, query } = await compilePatterns(files, 90)
  assert.equal(bpm, 120)
  const cycle = query(0, 1)
  assert.deepEqual(cycle, [...query(0, 0.375), ...query(0.375, 1)])
  assert.deepEqual(
    cycle.filter((e) => e.fileId === 'drums').map((e) => e.value.s),
    ['bd', 'bd', 'sd', 'bd', 'bd', 'sd'],
  )
  const lead = cycle.filter((e) => e.fileId === 'lead')
  assert.deepEqual(
    lead.map((e) => e.value.note),
    ['F3', 'Ab3', 'C4', 'Eb4'],
  )
  assert.deepEqual(
    lead.map((e) => e.start),
    [0, 0.5, 1, 1.5],
  )
  assert.ok(lead.every((e) => e.duration === 0.25 && e.value.s === 'glass_pluck'))
  const tokens = lead[2].locations.map(({ start, end }) => files[1].code.slice(start, end))
  assert.ok(tokens.includes('glass_pluck') && tokens.includes('4'))
})

test('setcps, mini notation, stacking, effects, rests, and multi-cycle changes', async () => {
  const code = `setcps(1)
    stack(s("bd ~ [sd bd] hh*2").bank("tr909"), note("<c3 g3>").s("saw").lpf(900).delay(.2))`
  const { bpm, query } = await compilePatterns([file('main', code)], 80)
  assert.equal(bpm, 240)
  assert.equal(query(0, 1).length, 6)
  const lead = query(1, 2).find((e) => e.value.note)
  assert.deepEqual(lead.value, { note: 'g3', s: 'saw', cutoff: 900, delay: 0.2 })
  assert.equal(lead.start, 1)
  assert.equal(lead.duration, 1)
})

test('live handoff resumes held notes without duplicating ordinary windows or percussion', async () => {
  const { query } = await compilePatterns([file('main', 'stack(note("c3").slow(2), s("bd"))')], 120)
  assert.deepEqual(query(0.5, 1), [])
  const replacement = query(0.5, 1, true)
  assert.equal(replacement.length, 1)
  assert.equal(replacement[0].value.note, 'c3')
  assert.equal(replacement[0].start, 1)
  assert.equal(replacement[0].duration, 3)
})

test('invalid scales reported via Strudel logs also identify the failing file', async (t) => {
  const logs = (globalThis.document = new EventTarget())
  t.after(() => {
    delete globalThis.document
  })
  const { query } = await compilePatterns([file('scale', 'n("0").scale("BadScale")')], 120, logs)
  assert.throws(
    () => query(0, 1),
    (error) => error.fileId === 'scale' && /BadScale/.test(error.message),
  )
})

test('syntax errors retain source file and line, and invalid tempo is rejected', async (t) => {
  t.mock.method(console, 'error', () => {})
  await assert.rejects(
    compilePatterns([file('lead', 'note("a3")'), file('beat', '// drums\ns("bd"')], 120),
    (error) => error.fileId === 'beat' && error.line === 2 && /beat.strudel/.test(error.message),
  )
  await assert.rejects(compilePatterns([file('tempo', 'setcpm(0)\ns("bd")')], 120), /positive/)
  await assert.rejects(compilePatterns([file('main', '   ')], 120), /Add a Strudel pattern/)
})

test('WAV encoder writes a stereo 16-bit PCM RIFF header and scales both channels together', async () => {
  const left = Float32Array.of(0.5, -1, 0)
  const right = Float32Array.of(-0.25, 0, 1)
  const wav = encodeStereo({ left, right, rate: 44100, format: 'wav' })
  assert.equal(wav.type, 'audio/wav')
  const view = new DataView(await wav.arrayBuffer())
  assert.equal(view.byteLength, 44 + 3 * 4)
  assert.equal(await wav.slice(0, 4).text(), 'RIFF')
  assert.equal(await wav.slice(8, 12).text(), 'WAVE')
  assert.equal(view.getUint16(22, true), 2)
  assert.equal(view.getUint32(24, true), 44100)
  assert.equal(view.getUint16(34, true), 16)
  const peak = Math.round(32767 * 10 ** (-1 / 20))
  assert.equal(view.getInt16(48, true), -peak)
  assert.equal(view.getInt16(54, true), peak)
  assert.ok(Math.abs(view.getInt16(44, true) - peak / 2) <= 1)
  assert.ok(Math.abs(view.getInt16(46, true) + peak / 4) <= 1)
})

test('MP3 encoder writes a 192 kbps, 44.1 kHz MPEG-1 Layer III bitstream and rejects silence', async () => {
  const left = Float32Array.from({ length: 4410 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 44100))
  const mp3 = encodeStereo({ left, right: left, rate: 44100, format: 'mp3' })
  assert.equal(mp3.type, 'audio/mpeg')
  const header = new Uint8Array(await mp3.slice(0, 4).arrayBuffer())
  assert.equal(header[0], 0xff)
  assert.equal(header[1] & 0xfe, 0xfa)
  assert.equal(header[2] & 0xfc, 0xb0)
  assert.ok(mp3.size > 2400)
  left.fill(0)
  assert.throws(() => encodeStereo({ left, right: left, rate: 44100, format: 'mp3' }), /Silent mix/)
})
