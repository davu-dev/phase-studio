import test from 'node:test'
import assert from 'node:assert/strict'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'

async function start(t, ...sources) {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  const patterns = sources.map((source, i) => ({ id: 'file' + i, kind: 'code', source }))
  const { interactive } = await session.request({
    run: 23,
    song: { profile: 'strudel', runtimePin, bpm: 120, mode: 'live', patterns },
  })
  const read = async (inputs, seconds = 0.2) =>
    (
      await session.request({
        timing: { reset: { cycle: 0, seconds: 0, cps: 0.5 }, seconds, live: true, inputs },
      })
    ).events
  return { interactive, read }
}

test('moving a control changes the next scheduled events, including independent controls in other files', async (t) => {
  const code = 'note("c3 eb3").gain(slider(.5, -1, 1, .05))'
  const { interactive, read } = await start(t, code, code)
  const [first, second] = interactive.widgets
  assert.equal(code.slice(first.from, first.to), '.5')
  assert.deepEqual([first.min, first.max, first.step], [-1, 1, 0.05])
  assert.notEqual(first.id, second.id)
  assert.deepEqual(
    (await read()).map((e) => e.value.gain),
    [0.5, 0.5],
  )
  assert.deepEqual(
    (await read({ [first.id]: 0.2, [second.id]: 0.9 })).map((e) => e.value.gain),
    [0.2, 0.9],
  )
})

test('both mouse aliases and segmented signals sample each axis at the query boundary', async (t) => {
  const { interactive, read } = await start(
    t,
    'a: note("c3").lpf(mousex.range(200,2000)).pan(mouseY)\nb: note("c4").lpf(mouseX.segment(4).range(200,2000)).pan(mousey.range(0,1))',
  )
  assert.equal(interactive.pointer, true)
  for (const x of [0, 0.5, 1]) {
    for (const event of await read({ mousex: x, mousey: 1 - x })) {
      assert.equal(event.value.cutoff, 200 + x * 1800)
      assert.equal(event.value.pan, 1 - x)
    }
  }
})

test('only declared key controls are bound and modifier state changes events', async (t) => {
  const { interactive, read } = await start(t, 'note("c3").whenKey("Control:j", x => x.gain(0.2))')
  assert.deepEqual(
    interactive.keys.map((k) => k.key),
    ['Control', 'j'],
  )
  assert.equal((await read())[0].value.gain, undefined)
  const inputs = Object.fromEntries(interactive.keys.map((k) => [k.id, 1]))
  assert.equal((await read(inputs))[0].value.gain, 0.2)
})

test('a sequencer edit changes the very next beat without re-evaluating the source', async (t) => {
  const { interactive, read } = await start(t, 's("bd").beat("0,2",4)')
  const [beat] = interactive.widgets
  assert.equal(beat.type, 'beat')
  assert.equal(beat.value, 5)
  assert.equal((await read()).length, 1)
  assert.equal((await read({ [beat.id]: 4 })).length, 0)
  assert.equal((await read({ [beat.id]: 1 })).length, 1)
})

import { bindControl, initialInputs, captureInputs, replayInputs } from '../src/platform/controlInputs.js'

test('gestures replay on the same clock without saving unrelated controls or leaking listeners', () => {
  const spec = {
    pointer: true,
    keys: [{ key: 'Shift', id: 'uiKey_0' }],
    widgets: [{ id: 'uiSlider_0', value: 0.6 }],
  }
  const target = new EventTarget()
  const page = {
    body: { clientWidth: 100, clientHeight: 200 },
    addEventListener: target.addEventListener.bind(target),
  }
  const inputs = { privateValue: 1 }
  const send = (patch) => Object.assign(inputs, patch)
  const emit = (kind, data) => target.dispatchEvent(Object.assign(new Event(kind), data))
  const stop = bindControl(spec, { send, target, page })
  const sample = captureInputs(initialInputs(spec), 10)
  sample.sample(10, inputs)
  emit('pointermove', { clientX: 80, clientY: 20 })
  emit('keydown', { key: 'Shift', code: 'ShiftLeft' })
  emit('keydown', { key: 'Secret', code: 'KeyS' })
  sample.sample(10.5, inputs)
  assert.deepEqual(sample.changes[1].patch, { mousex: 0.8, mousey: 0.1, uiKey_0: 1 })
  emit('blur', {})
  sample.sample(11, inputs)
  stop()
  emit('pointermove', { clientX: 0, clientY: 0 })
  assert.equal(inputs.mousex, 0.8)
  const heard = {}
  const replay = replayInputs(sample.changes, (patch) => Object.assign(heard, patch))
  assert.equal(replay(0.49), true)
  assert.equal(heard.mousex, 0)
  assert.equal(replay(0.53), true)
  assert.equal(heard.uiKey_0, 1)
  assert.equal(replay(1), false)
  assert.deepEqual(heard, { mousex: 0.8, mousey: 0.1, uiKey_0: 0, uiSlider_0: 0.6 })
})

test('64-step beat masks keep both halves editable, including the sign bits', async (t) => {
  const { interactive, read } = await start(t, 's("bd").beat("0,31,32,63",64)')
  const [beat] = interactive.widgets
  assert.deepEqual(Object.values(initialInputs(interactive)), [2147483649, 2147483649])
  assert.equal((await read({ [beat.id]: 0 })).length, 0)
  assert.equal((await read({ [beat.id]: 3 })).length, 2)
  const events = await read({ [beat.id]: 0, [beat.id + '_hi']: 2147483648 }, 2)
  assert.deepEqual(
    events.map((e) => e.cycle),
    [63 / 64],
  )
})

test('flat binary, rest and nested structures are editable without flattening nested patterns', async (t) => {
  const { interactive, read } = await start(
    t,
    '$: s("bd").struct("x ~ x ~")\n$: s("sd").struct("0 1 0 1")\n$: s("hh").struct("[x x] ~")',
  )
  assert.deepEqual(
    interactive.widgets.map((w) => [w.type, w.value]),
    [
      ['struct', 5],
      ['struct', 10],
      ['struct', 3],
    ],
  )
  const [kick, snare, hats] = interactive.widgets
  assert.equal(hats.original, '"[x x] ~"')
  assert.deepEqual((await read({ [hats.id]: 2 })).map((e) => e.value.s), ['bd'])
  assert.deepEqual(
    (await read()).map((e) => e.value.s),
    ['bd', 'hh'],
  )
  assert.deepEqual(
    (await read({ [kick.id]: 0, [snare.id]: 1 })).map((e) => e.value.s),
    ['sd', 'hh'],
  )
})

test('computed slider defaults are live controls but preserve their source expression', async (t) => {
  const { interactive, read } = await start(t, 'const gainBase = .3; note(60).gain(slider(gainBase * 2))')
  const [slider] = interactive.widgets
  assert.equal(slider.runtimeOnly, true)
  assert.equal((await read({ [slider.id]: 0.2 }))[0].value.gain, 0.2)
})

test('microphone bands and peak default to zero and sample the granted input', async (t) => {
  const { read } = await start(t, 'note(60).gain(micBand(1)).pan(micPeak)')
  assert.equal((await read())[0].value.gain, 0)
  const [e] = await read({ _devices: { micBands: [0.2, 0.8], micPeak: 0.7 } })
  assert.equal(e.value.gain, 0.8)
  assert.equal(e.value.pan, 0.7)
})

import * as inputs from '../src/platform/controlInputs.js'

test('saved gestures remap edited source offsets, excluding unrelated control and device payloads', () => {
  const spec = {
    pointer: true,
    keys: [{ id: 'uiKey_0', key: 'Shift' }],
    widgets: [{ id: 'uiSlider_0_20', type: 'slider', min: 0, max: 1, value: 0.1 }],
  }
  const recorder = captureInputs(initialInputs(spec), 10)
  recorder.sample(10, { _devices: { midi: [] }, uiSlider_0_20: 0.3 })
  recorder.sample(10.5, { mousey: 0.7, uiSlider_0_20: 1 })
  const take = inputs.saveGesture('Sweep', spec, recorder.changes, 1)
  const changed = structuredClone(spec)
  changed.widgets[0].id = 'uiSlider_0_24'
  const restored = inputs.loadGesture(JSON.parse(JSON.stringify(take)), changed)
  assert.deepEqual(restored.changes[0].patch, { mousex: 0, mousey: 0, uiKey_0: 0, uiSlider_0_24: 0.3 })
  assert.deepEqual(restored.changes[1].patch, { mousey: 0.7, uiSlider_0_24: 1 })
  assert.equal(restored.duration, 1)
  changed.widgets[0].max = 2
  assert.throws(() => inputs.loadGesture(take, changed), /controls/)
  assert.throws(() => inputs.loadGesture({ ...take, changes: [{ offset: 0, patch: { _devices: 1 } }] }, spec))
  assert.throws(() => inputs.loadGesture({ ...take, changes: [{ offset: -1, patch: {} }] }, spec))
})

test('gamepad combinations require all named buttons and support aliases', async (t) => {
  const { read } = await start(t, "note(60).gain(gamepad().combo('A', 'lb'))")
  const pad = (buttons) => ({ _devices: { pads: [{ buttons }] } })
  assert.equal((await read(pad([1, 0, 0, 0, 0])))[0].value.gain, 0)
  assert.equal((await read(pad([1, 0, 0, 0, 1])))[0].value.gain, 1)
  assert.equal((await read())[0].value.gain, 0)
})

test('explicit mini calls can be used as structures without creating an editor widget', async (t) => {
  const { interactive, read } = await start(t, "s('bd').struct(m('1 0 1 0'))")
  assert.equal(interactive, undefined)
  assert.equal((await read()).length, 1)
})
