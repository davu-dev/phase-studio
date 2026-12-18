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
  const read = async (inputs) =>
    (
      await session.request({
        timing: { reset: { cycle: 0, seconds: 0, cps: 0.5 }, seconds: 0.2, live: true, inputs },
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
