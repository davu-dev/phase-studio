import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRuntime } from '../src/strudel/evaluate.js'
import { extensionReviewKey } from '../src/strudel/extensions/review.js'

const saw = `registerSound('custom', (time, value, onended) => {
  const ctx = getAudioContext()
  const source = new OscillatorNode(ctx, {type:'sawtooth', frequency:Number(value.freq)})
  source.start(time)
  const node = source.connect(new GainNode(ctx, {gain:0.3}))
  source.addEventListener('ended', () => { source.disconnect(); node.disconnect(); onended() })
  return {node, stop: end => source.stop(end)}
}, {type:'synth'})
freq("220 440").s('custom')`

async function notes(source) {
  const runtime = createRuntime()
  try {
    await runtime.evaluate(source)
    const { events } = await runtime.query({ start:0, end:1 })
    return events.map(e => e[2])
  } finally { runtime.dispose() }
}

test('source review follows the complete extension closure and ordinary projects stay unchanged', () => {
  const song = { patterns:[{kind:'code',id:'a',source:'s("bd")'}] }
  assert.equal(extensionReviewKey(song), undefined)
  song.patterns.push({kind:'code',id:'b',source:saw})
  const key = extensionReviewKey(song)
  song.patterns[0].source='s("hh")'
  assert.notDeepEqual(extensionReviewKey(song),key)
})

test('the upstream registerSound callback yields bounded cloneable audio graphs per note', async () => {
  const events = await notes(saw)
  assert.deepEqual(events.map(e => e._phaseExtension.nodes[0].frequency[0]), [220,440])
  assert.deepEqual(events.map(e => e.s), ['custom','custom'])
  assert.deepEqual(structuredClone(events), events)
})

test('libraries resolve locally and never fall back to fetching a URL', async () => {
  const events = await notes([
    {id:'helper',name:'synth.mjs',source:'// @phase-library synth\nexport const tune = x => 2*x'},
    {id:'main',source:"const {tune} = await import('local:synth'); freq(tune(110)).s('bytebeat')"},
  ])
  assert.equal(events[0].freq,220)
  assert.equal(events[0]._phaseExtension.kind,'program')
  await assert.rejects(notes("await import('local:lost'); s('bd')"),/missing local library/i)
  await assert.rejects(notes("await import('https://example.org/no'); s('bd')"),/outside the pinned/)
})

import { readFile } from 'node:fs/promises'
import { compileDough, renderDough } from '../src/strudel/extensions/dough/render.js'
import { bytebeat, kabel } from '../src/strudel/extensions/expressions.js'
import { createProcessor, validateProgram } from '../src/strudel/extensions/processor.js'
import { checkCapturedExtensions } from '../src/strudel/extensions/metadata.js'
import { reserveExtensions } from '../src/strudel/extensions/audio.js'
import { createStrudelSet, exportProject, restoreLive, newFile } from '../src/project.js'

test('ByteBeat matches the pinned sample formula, offset and bitwise truncation', async () => {
  for (const source of ["freq(330).s('bytebeat:2').bbst(500)", "freq(330).s('bytebeat').bbexpr('t').bbst(500)"]) {
    const [value] = await notes(source)
    const next = createProcessor(value._phaseExtension,44100,1)
    for (let i=0;i<1000;i++) {
      const t = 500 + 256 * 330 * i / 44100
      assert.equal(next(0), ((t & 255) / 127.5 - 1)*.2)
    }
  }
  for (let n=0;n<15;n++) {
    const next = createProcessor(bytebeat({n},330,0),48000,1)
    const audio = Float32Array.from({length:1200},()=>next(0))
    assert.ok(audio.every(Number.isFinite))
    assert.ok(audio.some(x=>x!==audio[0]), 'ByteBeat preset '+n)
  }
})

test('Kabelsalat lowers both pinned graphs, multi-line signals and numeric worklet effects', async () => {
  const [voice] = await notes(`freq(220).K(() => {
    let f = n(sFreq)
    const mod = sine(f).mul("0.1").add(2)
    saw(f.mul(mod)).mul(sGate.ad(0.001,0.25)).add(x=>x.delay(0.4).mul(0.3)).out()
  })`)
  const source = createProcessor(voice._phaseExtension,48000,1)
  assert.ok(Array.from({length:2000},()=>source(0)).some(x=>Math.abs(x)>.2))
  const [lead] = await notes(`note('c4').s('saw').K(
    saw(saw(sFreq / "2").mul(8).add(sFreq).lag("0.1")).mul(0.3)
    .mul(sGate.adsr(0,0.15,0.5,"0.1"))
    .lpf(sGate.adsr(0,0.2,0.3,0.2).mul(1).add(0))
    .add(x=>x.delay(S("0.3".fast(2))).mul(0.7))
    .add(x=>x.delay(0.03).mul(0.77)).mul(0.7)
    .add(x=>x.delay(.13).mul(0.7)).out()
  )`)
  validateProgram(lead._phaseExtension)
  for (const source of [
    "freq(220).s('sine').K(audioin().mul(.25).out())",
    "registerWorklet('quarter',x=>x*.25); freq(220).s('sine').worklet('quarter')",
  ]) {
    const [value] = await notes(source)
    assert.equal(value._phaseExtension,undefined)
    const next = createProcessor(value._phaseEffect,44100,1)
    assert.equal(next(.5),.125)
  }
})

test('Dough verifies the release hash and renders pitched stereo PCM at each supported project rate', async () => {
  const [value] = await notes("await initDough(); note('a4').s('sine').dough()")
  const recipe = value._phaseExtension
  assert.equal(recipe.params.freq,440)
  const data = await readFile(new URL('../src/strudel/extensions/dough/dough.wasm',import.meta.url))
  const module = await compileDough(data)
  for (const rate of [44100,48000,96000]) {
    const [left,right] = renderDough(module,recipe,.25,rate)
    assert.deepEqual(left,right)
    const cycles = left.slice(0,rate/4).filter((v,i)=>v>0 && left[i-1]<=0).length
    assert.ok(Math.abs(cycles-110)<=1)
  }
  data[200] ^= 1
  await assert.rejects(compileDough(data),/pinned release/)
  assert.throws(()=>renderDough(module,{...recipe,params:{...recipe.params,file:0}},1,44100),/Invalid Dough/)
  await assert.rejects(notes("s('nosuch').dough()"),/Unavailable Dough/)
})

test('captured recipes are validated before audio allocations and aggregate work is bounded', async () => {
  const [custom] = await notes(saw)
  const [expression] = await notes("freq(220).s('bytebeat:2')")
  const row = value => ({value,duration:.5})
  for (const original of [custom,expression]) checkCapturedExtensions(row(JSON.parse(JSON.stringify(original))))
  const graph = custom._phaseExtension
  graph.edges.push([1,0,'frequency'])
  assert.throws(()=>checkCapturedExtensions(row(custom)),/Feedback/)
  graph.nodes[0].frequency[0] = Infinity
  assert.throws(()=>checkCapturedExtensions(row(custom)),/Invalid custom audio graph/)
  const ctx = {}
  assert.throws(()=>{for(let i=0;i<130;i++) reserveExtensions(ctx,row(expression),0)},/Too many simultaneous/)
  assert.doesNotThrow(()=>reserveExtensions(ctx,row(expression),2))
  const program = expression._phaseExtension
  for (const ops of [[['__proto__',0]],[['constant',Infinity]],[['sin',0]],new Array(97)]) {
    assert.throws(()=>validateProgram({...program,output:0,ops}))
  }
  assert.throws(()=>kabel('audioin().constructor.constructor(1)',[],220),/Unsupported/)
  assert.throws(()=>bytebeat({byteBeatExpression:'fetch("https://example.org")'},220,0),/Unsupported/)
  await assert.rejects(notes("registerWorklet('https://example.org/a.js'); s('bd')"),/Remote worklets/)
})

test('missing extensions after restore fail at use, and an older project needs no extension', async () => {
  const copy = source => restoreLive(exportProject(createStrudelSet('Restore',[newFile('main.strudel',source)])))
  const missing = copy("const {voice}=await import('local:absent'); voice()")
  assert.match(missing.patterns[0].source,/local:absent/)
  await assert.rejects(notes(missing.patterns),/Missing local library/)
  const [ordinary] = await notes(copy("note('a4').s('sine')").patterns)
  assert.deepEqual(ordinary,{note:'a4',s:'sine'})
  const captured = copy(saw)
  const [tone] = await notes(captured.patterns)
  assert.equal(tone._phaseExtension.kind,'graph')
  assert.equal((await notes("s('custom')"))[0]._phaseExtension,undefined)
})

test('an infinite custom trigger is terminated without losing the last validated candidate', {timeout:15000}, async t => {
  const runtime = createRuntime()
  t.after(()=>runtime.dispose())
  const arc = {start:0,end:1}
  await runtime.evaluate("note('a4').s('sine')")
  const previous = await runtime.query(arc)
  await runtime.evaluate("registerSound('stall',()=>{while (true) {}}); s('stall')")
  await assert.rejects(runtime.query(arc),/timed out/)
  assert.deepEqual(await runtime.query(arc),previous)
})

test('stateless AudioWorkletProcessor classes lower to numeric expressions without installing user code', async () => {
  const definition = `class Tremolo extends AudioWorkletProcessor {
    process(inputs,outputs,parameters) {
      const input = inputs[0][0], output = outputs[0][0]
      for (let i=0;i<output.length;i++) {
        const phase = (currentFrame + i) / sampleRate
        output[i] = input[i] * Math.cos(2 * Math.PI * phase * parameters.frequency[0])
      }
      return true
    }
  }`
  for (const source of [
    "registerProcessor('tremolo'," + definition + ");freq(220).s('sine').worklet('tremolo')",
    [{name:'tremolo.js',source:'// @phase-library tremolo\nexport default ' + definition},
      {source:"registerWorklet('local:tremolo');freq(220).s('sine').worklet('tremolo')"}],
  ]) {
    const [value] = await notes(source)
    const next = createProcessor(value._phaseEffect,48000,1)
    for (let i=0;i<500;i++) assert.ok(Math.abs(next(.5)-.5*Math.cos(2*Math.PI*i*220/48000))<1e-10)
  }
  await assert.rejects(notes("registerProcessor('bad',class extends AudioWorkletProcessor {process(){while(true){}}});s('bd')"),/stateless/)
})
