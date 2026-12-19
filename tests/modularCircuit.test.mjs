import {test} from 'node:test'
import assert from 'node:assert/strict'
import {node,compileGraph,checkNodes} from '../src/modular/graph.js'
import {lessons} from '../src/modular/patterns.js'
import {pitchRows,printPad,readPad,transposePad,circuitLayout,tileSize} from '../src/modular/circuit.js'
import {fitNodes,spawnNode} from '../src/modular/viewport.js'

const starter=lessons.find(l=>l.name==='Glass circuit').nodes
test('circuit pad transposes chords and arpeggios by scale degree and preserves rests',()=>{
  const source=starter[0].params.value
  const pad=readPad(source)
  assert.equal(pad.steps.length,8)
  assert.deepEqual(pad.rows,['c5','bb4','ab4','g4','f4','eb4','d4','c4'])
  assert.equal(printPad(pad.steps,pad.mode),source)
  const next={key:'d',scale:'Major',octave:3,mode:'Arp'}
  const text=printPad(transposePad(pad,next),next.mode)
  assert.equal(text,'d3 a3 [gb3 b3] e3 d4 a3 [gb3 g3] e3')
  assert.deepEqual(readPad(text,next).rows,pitchRows(next))
  const rests=readPad('~ ~ ~ ~',next)
  assert.equal(rests.mode,'Arp')
  assert.deepEqual(rests.rows,pitchRows(next))
  for(const line of ['c4 d4 e4','c4 c4 g4 <c4 d4>','c4 c4 [g4,g4] c4','c4 [g4 c4] [g4,c4] c4','c4 eb4*2 g4 c4']){
    assert.equal(readPad(line),undefined)
  }
})

test('large instrument cards fit and insert between connected nodes without overlaps',()=>{
  const {x,y,z}=fitNodes(starter,1280,620,true)
  for(const n of starter) {
    const {w,h}=tileSize(n,true)
    assert.ok(x+n.x*z>0&&y+n.y*z>0&&x+(n.x+w)*z<1280&&y+(n.y+h)*z<620)
  }
  const added=spawnNode(starter,'gain',{x:200,y:50},{node:starter[0]},true)
  assert.match(compileGraph(added.nodes).source,/\.gain\(0.65\).s\("triangle"\)/)
  const placed=added.nodes.at(-1)
  for(const n of starter){
    const a=tileSize(n,true),b=tileSize(placed,true)
    assert.ok(placed.x>=n.x+a.w||placed.x+b.w<=n.x||placed.y>=n.y+a.h||placed.y+b.h<=n.y)
  }
  assert.equal(compileGraph(circuitLayout(starter)).source,compileGraph(starter).source)
  checkNodes(circuitLayout([node(1,'note',0,0),node(2,'play',200,0,[1])]))
})

test('instrument layout stays inside the project bounds for a full canvas',()=>{
  const pads=Array.from({length:64},(_,i)=>node(i+1,'note',0,0))
  const chain=pads.map((n,i)=>i?node(i+1,'gain',0,0,[i]):n)
  for(const nodes of [pads,chain]){
    const layout=circuitLayout(nodes)
    assert.equal(checkNodes(layout).size,64)
    assert.equal(new Set(layout.map(n=>[n.x,n.y].join())).size,64)
  }
})
