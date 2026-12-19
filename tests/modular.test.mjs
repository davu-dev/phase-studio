import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compileScore} from '../src/studio/score.js'
import {applyBatch} from '../src/studio/edits.js'
import {scoreInput} from '../src/studio/song.js'
import {createStrudelSet,newFile,restoreLive,exportProject} from '../src/project.js'
import {checkNodes,node,branch,pasteGroup,compileGraph} from '../src/modular/graph.js'
import {fromCode,lessons,insertNode,attach} from '../src/modular/patterns.js'
const edit=(song,...edits)=>applyBatch(song,{projectId:song.id,revision:song.revision,edits})
test('all node lessons compile in Phase, sound design is portable and literals can be converted back',async()=>{
  for(const lesson of lessons){
    const {source,patch,unused}=compileGraph(lesson.nodes)
    assert.equal(unused,0)
    const song=createStrudelSet('Canvas',[newFile('nodes',source)])
    if(patch){
      assert.equal(patch.design.rack[0].type,'chorus')
      assert.equal(patch.design.routes[0].target,'cutoff')
      song.patches.push(patch)
    } else assert.equal(compileGraph(fromCode(source)).source,source)
    const program=await compileScore(scoreInput(song))
    const events=program.events({start:0,end:15360})
    if(!patch) assert.ok(events.length)
  }
})
test('only supported call trees become nodes and inspection never evaluates a program',()=>{
  const code='stack(note("a3*2").s("triangle"), s("bd sd")).rev().gain(0.4)'
  assert.equal(compileGraph(fromCode(code)).source,code)
  for(const source of ['globalThis.ran=true; s("sd")','note(makeNotes())','s("hh").onTrigger(()=>0)','s("bd"); 1','s("bd").unknown(1)',"s('bd sd')",'s("bd").gain(Infinity)'])
    assert.throws(()=>fromCode(source))
  assert.equal(globalThis.ran,undefined)
  const dirty=[node(1,'note',0,0,[],{value:'c3");alert(1)//'}),node(2,'play',1,0,[1])]
  assert.throws(()=>compileGraph(dirty))
})
test('insertion, branch remapping, invalid connections, project restore and hand edits',()=>{
  const first=lessons[0].nodes
  const {nodes}=insertNode(first,'room',2,345,215)
  assert.match(compileGraph(nodes).source,/room\(0.35\).fast/)
  assert.throws(()=>attach(nodes,3,2,0),/loop/)
  assert.throws(()=>checkNodes([...nodes,node(6,'screen',0,0,[1])]),/compatible/)
  const group=branch(nodes,3,'Glints')
  const pasted=pasteGroup(nodes,group,15,15)
  assert.equal(pasted.nodes.length,9)
  const {source}=compileGraph(nodes)
  const song=createStrudelSet('Project',[newFile('nodes',source)])
  song.patterns[0].modular={version:1,nodes,printed:source}
  const updated=edit(song,{type:'nodeGroups',targetId:song.id,payload:{groups:[group]}})
  const copy=restoreLive(exportProject(updated))
  assert.deepEqual(copy.nodeGroups,[group])
  assert.deepEqual(copy.patterns[0].modular.nodes,nodes)
  const changed=edit(copy,{type:'code',targetId:copy.active,payload:{source:'note("a4")'}})
  assert.throws(()=>edit(changed,{type:'modular',targetId:changed.active,payload:{source,nodes}}),/source changed/)
  assert.equal(changed.patterns[0].source,'note("a4")')
  const broken=exportProject(updated)
  broken.project.patterns[0].modular.nodes[1].inputs=[3]
  assert.throws(()=>restoreLive(broken))
})

test('project gallery snapshots are portable, detached from the canvas and validated, including unfinished sketches',()=>{
  const song=createStrudelSet('Gallery',[newFile('nodes','s("bd")')])
  const sketches=[{name:'Sketch',circuit:true,nodes:[node(1,'play',21,37,[null])]}]
  const save=rows=>edit(song,{type:'nodeGallery',targetId:song.id,payload:{sketches:rows}})
  const updated=save(sketches)
  assert.equal(song.nodeGallery,undefined)
  assert.deepEqual(updated.patterns,song.patterns)
  assert.deepEqual(restoreLive(exportProject(updated)).nodeGallery,sketches)
  sketches[0].nodes[0].x=99
  assert.equal(updated.nodeGallery[0].nodes[0].x,21)
  assert.throws(()=>save(Array(17).fill(sketches[0])))
  for(const invalid of [{nodes:[]},{circuit:1},{name:' '},{nodes:[node(2,'play',1,1,[8])]}]){
    const bad=exportProject(updated)
    Object.assign(bad.project.nodeGallery[0],invalid)
    assert.throws(()=>restoreLive(bad))
  }
})

test('modular patch routes can use either extra envelope bank',()=>{
  for(const source of ['env2','env3']) {
    const canvas=structuredClone(lessons[1].nodes)
    canvas.find(n=>n.type==='route').params.value=source
    const {patch}=compileGraph(canvas)
    assert.equal(patch.design.routes[0].source,source)
  }
})
