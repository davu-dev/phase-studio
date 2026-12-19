import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compileGraph,node,types} from '../src/modular/graph.js'
import {lessons} from '../src/modular/patterns.js'
import {canLink,canSpawn,fitNodes,freePosition,spawnNode,toWorld,zoomAt} from '../src/modular/viewport.js'
import {readSteps,toggleStep,writeSteps} from '../src/modular/steps.js'

test('zoom anchors the world under the pointer and fit centers both distant tiles',()=>{
  const nodes=[node(1,'note',0,0),node(2,'play',6000,4000,[1])]
  const view=fitNodes(nodes,1100,680)
  const pointer={x:300,y:50}
  const point=toWorld(view,pointer)
  const next=zoomAt(view,pointer,1.4)
  const after=toWorld(next,pointer)
  assert.ok(Math.abs(point.x-after.x)<1e-9&&Math.abs(point.y-after.y)<1e-9)
  assert.ok(view.x>0&&view.y>0&&view.x+6150*view.z<1100&&view.y+4083*view.z<680)
  assert.ok(next.z>view.z)
})

test('port creation filters by direction and signal, preserves both ends and checks output uniqueness',()=>{
  const nodes=lessons[0].nodes
  const first={node:nodes[0]},last={node:nodes.at(-1),slot:0}
  assert.equal(canLink(first,last),true)
  assert.equal(canLink(first,first),false)
  assert.equal(canSpawn(nodes,'play',first),false)
  assert.equal(canSpawn(nodes,'gain',first),true)
  assert.equal(canSpawn(nodes,'note',first),false)
  assert.equal(canSpawn(nodes,'note',last),true)
  assert.equal(canSpawn(nodes,'patch',last),false)
  assert.equal(canSpawn(nodes,'osc',last),false)
  const at={x:310,y:200}
  const before=compileGraph(nodes)
  const extension=spawnNode(nodes,'room',at,first)
  assert.match(compileGraph(extension.nodes).source,/\.room\(0.35\)\.s\(/)
  const inserted=spawnNode(nodes,'room',at,last)
  assert.match(compileGraph(inserted.nodes).source,/\.fast\(2\)\.room\(0.35\)$/)
  assert.throws(()=>spawnNode(nodes,'effect',at,first),/compatible/)
  assert.deepEqual(compileGraph(nodes),before)
})

test('compatible mixed inputs wire to the matching slot without modifying the source',()=>{
  const source=node(1,'patch',24,24)
  const at={x:250,y:30}
  const {nodes}=spawnNode([source],'instrument',at,{node:source})
  assert.deepEqual(nodes[1].inputs,[null,source.id])
  const out={node:nodes[1],slot:0}
  const next=spawnNode(nodes,'note',at,out)
  assert.deepEqual(next.nodes[1].inputs,[next.selected,1])
  assert.notDeepEqual(freePosition(nodes,at.x,at.y),at)
  const all=Object.keys(types)
  assert.equal(all.filter(t=>canSpawn([],t,null)).length,all.length)
})

test('the step editor round trips complete literal notes, chords, rests and drums',()=>{
  for(const [type,line] of [['note','c3 ~ [eb3,g3] c4'],['s','bd hh [sd,cp] ~']]){
    const data=readSteps(node(1,type,0,0,[],{value:line}))
    assert.equal(writeSteps(data.steps),line)
    const changed=toggleStep(data.steps,1,data.rows.at(-1))
    assert.notEqual(writeSteps(changed),line)
    assert.equal(writeSteps(toggleStep(changed,1,data.rows.at(-1))),line)
  }
  for(const value of ['c3 d3 [eb3 c3] ~','c3 d3 eb3 <f3 g3>','c3 ~ d3*2 f3','c3 d3 e3 g3','c3 d3 [eb3,eb3] f3']){
    assert.equal(readSteps(node(1,'note',0,0,[],{value})),null)
  }
})
