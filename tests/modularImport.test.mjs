import assert from 'node:assert/strict'
import {test} from 'node:test'
import {compileGraph, node} from '../src/modular/graph.js'
import {fromCode, lessons} from '../src/modular/patterns.js'
import {createStrudelSet,newFile} from '../src/project.js'
import {compileScore} from '../src/studio/score.js'
import {scoreInput} from '../src/studio/song.js'

const print = source => compileGraph(fromCode(source)).source
async function events(source) {
  const song=createStrudelSet('Comparison',[newFile('pattern',source)])
  const program=await compileScore(scoreInput(song))
  return program.events({start:0,end:15360}).map(({tick,durationTicks,value,layer})=>({tick,durationTicks,value,layer}))
}

test('static imports preserve onset, length, controls and live layers in Phase',async()=>{
  // Only these fixed fixtures go through the engine. The source reader itself never runs them.
  const cases=[
    'stack(s("bd*2"), sound("sd [hh cp]"), note(60).s("sine"), note("g3").gain(.3)).rev()',
    's("bd").stack(s("sd"),s("hh")).cat(s("cp")).fast(2)',
    'n("0 2 4 6").scale("c:minor").s("triangle").attack(.002).decay(.3).sustain(.5).release(.2)',
    'note(64).gain(-0).speed(-0)',
    'note(64).att(.01).dec(.1).sus(.4).rel(.15).cutoff(920).resonance(2).hp(150).dt(.2).dfb(.15)',
    's("hh").struct("x ~ x ~").speed(-1).hpf(220).delay(.2).delaytime(.4).delayfeedback(.35).orbit(1)',
    '"[c4,e4,g4] ~ a4".note().s("square").lpf(1100).lpq(2).clip(.75)',
    's("bd:2").stack(s(\'bd:2\'),note(\'60\'))',
    '$: s("bd").gain(.4)\n$: note("c4 e4").s("triangle")\n$: "hh*8".sound()',
    '$: s("bd")',
    'note(`c4 ~ [e4,g4] ~`).s("triangle")',
  ]
  for(const source of cases){
    const output=print(source)
    const expected=await events(source)
    assert.ok(expected.length,source)
    assert.deepEqual(await events(output),expected,source)
    assert.equal(print(output),output)
  }
})

test('conversion refuses incomplete graphs with a specific one-based position',()=>{
  for(const [source,line,column,reason] of [
    ['\n s("bd").gain(8)',2,15,/Gain.*0 to 2.*8/],
    ['s("hh")\n  .gain(slider(.5))',2,9,/literal number.*slider/],
    ['\n  s("bd").custom(2)',2,11,/\.custom\(\)/],
    ['\nconst hits=s("hh")\nhits',2,1,/helper.*hits/],
    ['\n  bass: note("c3")',2,3,/bass.*\$:.*editor/],
    ['s("bd")\n$: s("hh")',2,1,/labeled and unlabeled/],
    ['\n  s("bd").gain(',2,16,/Syntax error/],
    ['note("c4 [g4")',1,13,/Invalid mini-notation/],
    ['s("bd").rev(2)',1,9,/rev.*0 arguments/],
    ['s("bd").orbit(1.5)',1,15,/integer/],
    ['// mini-off\ns("bd sd")',1,1,/mini-off/],
    ['setcpm(30)\ns("hh")',1,1,/setcpm.*tempo/],
    ['cat(s("bd"),s("hh"),s("sd"))',1,1,/cat.*two patterns/],
    ['s("hh")\n  .rotate(.3)',2,4,/visual input/],
  ]) {
    assert.throws(()=>fromCode(source),error=>{
      assert.equal(error.line,line,source)
      assert.equal(error.column,column,source)
      assert.match(error.message,reason)
      assert.ok(error.message.startsWith('Line '+line+', column '+column+': '))
      return true
    })
  }
})

test('no supported prefix, interpolation or helper can run or survive as a partial graph',()=>{
  for(const source of [
    's("hh"); globalThis.nodeImportTest=1',
    '$: s("bd")\n$: s("hh").gain(globalThis.nodeImportTest=2)',
    'note(`c4 ${globalThis.nodeImportTest=3}`)',
    'note("c4").add(note?.(3))',
    'stack(s("bd"), ...makeDrums())',
    'note("c3").constructor("return 3")',
    's("bd").gain(1e999)',
    's("hh")'+'.rev()'.repeat(64),
    's("'+ 'a'.repeat(1025)+'")',
    'stack('+Array(33).fill('s("bd")').join(',')+')',
  ]) assert.throws(()=>fromCode(source),/Line \d+, column \d+:/)
  assert.equal(globalThis.nodeImportTest,undefined)
  const injected=node(1,'bank',0,0,[2],{value:"'bd');malicious('x'"})
  assert.throws(()=>compileGraph([injected,node(2,'s',0,0),node(3,'play',0,0,[1])]))
})

test('editing a live layer cannot silently redirect downstream effects',()=>{
  const rows=fromCode('$: s("bd")\n$: s("hh")')
  const out=rows.pop()
  rows.push(node(50,'room',0,0,out.inputs),{...out,inputs:[50]})
  assert.throws(()=>compileGraph(rows),/before Live layer/)
})

test('edited card values round-trip through generated text and unfinished mini-notation cannot be saved as a pattern',async()=>{
  const nodes=fromCode('$: s("bd sd").bank("tr909").gain(.2);\n$: n("0 2 4 6").scale("c:minor").s("sine");')
  const set=(type,value)=>{nodes.find(n=>n.type===type).params.value=value}
  set('s','{hh*3,bd sd}%4')
  set('gain',.625)
  set('n','0 2\n[4,6] ~')
  set('scale','d:dorian')
  const code=compileGraph(nodes).source
  assert.equal(print(code),code)
  assert.deepEqual(await events(code),await events(
    '$: s("{hh*3,bd sd}%4").bank("tr909").gain(.625);\n$: n("0 2 [4,6] ~").scale("d:dorian").s("sine");'
  ))
  for(const invalid of ['0 2 [4,6','{bd hh','0 1 (','[a b]]']){
    set('n',invalid)
    assert.throws(()=>compileGraph(nodes),/Invalid mini-notation/)
  }
  assert.throws(()=>fromCode('s("\'bd\'")'),/Unexpected/)
  set('n','0 2 4 6')
  assert.equal(print(compileGraph(nodes).source),compileGraph(nodes).source)
})

test('multiline calls, comments, aliases and ordinary semicolons keep their musical result',async()=>{
  for(const source of [
    ';\n// intro\nstack(\n  s("bd*4"),\n  s("hh*8").gain(.15),\n  note(48).s("triangle"),\n)\n  .slow(2); // verse',
    '; $: s("sd");;\n$: note("c3")\n.s("sine");;',
    's("bd sd").ctf(250).hcutoff(110).delayt(.12).delayfb(.35);',
    'note("g3").lp(320).release(.12)\n;',
    's("hh").dfb(.3).dt(.4).gain(.42);',
    'note(`c4\n e4\n [g4,c5] ~`).s("sine");',
  ]) {
    const original=await events(source)
    assert.ok(original.length)
    assert.deepEqual(await events(print(source)),original)
  }
  const silent='s("bd");;'
  assert.deepEqual(await events(silent),[])
  assert.throws(()=>fromCode(silent),/extra trailing semicolon.*silence/)
})

test('complete 64-node chains reopen and incomplete or dynamic chains never import partially',()=>{
  const chain='note("g4")'+'.rev()'.repeat(62)
  assert.equal(fromCode(chain).length,64)
  assert.equal(print(chain),chain)
  for(const source of [
    's("bd")\n  .gain(.35)\n  .', 's("hh").gain()', 's("bd").cutoff(1200,10)',
    'note("a4").gain?.(.4)', 's("hh")["delayt"](.3)', 's("hh").att(time)',
    's("hh").gain(.8);;\nhelper()', '$: s("bd");\n$: note("c4").slow(n)',
    'note("c4").add(note(2, 7))', 's("hh").stack(s("sd"),note("not [finished"))',
  ])assert.throws(()=>fromCode(source),/Line \d+, column \d+:/)
})

test('all factory cards including the generated Sound Lab reference reopen as the same Strudel',()=>{
  for(const lesson of lessons){
    const {source}=compileGraph(lesson.nodes)
    assert.equal(print(source),source,lesson.name)
  }
})
