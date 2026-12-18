import test from 'node:test'
import assert from 'node:assert/strict'
import { startLanguage } from '../src/strudel/evaluate.js'
import { runtimePin } from '../src/strudel/profile.js'
import { stepSource } from '../src/strudel/stepSource.js'

async function open(t, source) {
  const session = await startLanguage(new AbortController().signal)
  t.after(() => session.close())
  const patterns = [{ id: 'file', kind: 'code', source }]
  const { interactive } = await session.request({
    run: 29, song: { profile: 'strudel', runtimePin, bpm: 240, mode: 'live', patterns },
  })
  const read = async (inputs) => {
    const { events } = await session.request({ timing: {
      reset: { seconds: 0, cycle: 0, cps: 1 }, seconds: 2, live: true, inputs,
    } })
    return events.map((event) => event.whole)
  }
  return { widget: interactive?.widgets[0], read }
}

for (const [title, code, steps, mask, toggle] of [
  ['nested', 's("bd").struct("[x ~] x")', 4, 5, 1],
  ['repetition', 's("bd").struct("[x ~]*2 x!2")', 12, 0x115, 2],
  ['computed gates', 'const rhythm = sequence(1, 0).fast(2); s("bd").struct(rhythm)', 4, 5, 1],
  ['calculated pulses', 's("bd").struct(euclid(3, 8, 1))', 8, 73, 0],
  ['computed indices', 'const bar = 2 * 4; s("bd").beat(stack(0, 1+2),bar)', 8, 9, 5],
  ['alternate cycles', 's("bd").beat("<0 2>,4",8)', 8, 17, 4],
  ['repeated beats', 's("bd").beat("[0 2],4*2",8)', 8, 17, 2],
]) {
  test(title + ' can be edited live, reopened and restored without flattening the source', async (t) => {
    const { widget, read } = await open(t, code)
    assert.equal(widget?.steps, steps)
    assert.equal(widget.value, mask)
    const before = await read()
    const edited = await read({ [widget.id]: mask ^ (1 << toggle) })
    assert.notDeepEqual(edited, before)
    const cells = Array.from({ length: steps }, (_, i) => !!(mask & (1 << i)))
    cells[toggle] = !cells[toggle]
    function replace(text, descriptor) {
      return text.slice(0, descriptor.from) + stepSource(descriptor, cells) + text.slice(descriptor.to)
    }
    const changed = replace(code, widget)
    assert.ok(changed.includes(code.slice(widget.from, widget.to)))
    const reopened = await open(t, changed)
    assert.deepEqual(await reopened.read(), edited)
    // Whitespace prevents unwrapping, so this checks the native expression.
    const plain = await open(t, changed.replace('stack(reify(', 'stack( reify('))
    assert.deepEqual(await plain.read(), edited)
    assert.equal(reopened.widget.value, mask ^ (1 << toggle))
    cells[toggle] = !cells[toggle]
    assert.equal(replace(changed, reopened.widget), code)
    if (title === 'nested') assert.deepEqual(edited.slice(0, 3), [['0', '1/4'], ['1/4', '1/2'], ['1/2', '1']])
    if (title === 'alternate cycles') assert.deepEqual(edited, [['0', '1/8'], ['5/4', '11/8']])
  })
}

test('sequencer discovery never invokes user callbacks to probe the pattern', async (t) => {
  const { widget, read } = await open(t, 'let n=0; const gate=sequence(1,0).fmap(x=> (++n, x)); s("bd").struct(gate)')
  assert.equal(widget, undefined)
  assert.equal((await read()).length, 2)
})
