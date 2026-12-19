import React,{useEffect,useMemo,useRef,useState} from 'react'
import {Play, Square, Undo2, Redo2, Plus, Trash2, Grid2X2, Search, Maximize2, Minimize2} from 'lucide-react'
import {Modal,IconButton} from '../ui.jsx'
import {createStrudelSet,newFile,addSound} from '../project.js'
import {ingestWav,previewWav,decodeWav} from '../platform/media.js'
import {renderSong} from '../engine.js'
import {sampleSounds,uniqueSlug} from '../sampler/instrument.js'
import {branch,checkLibrary,checkNodes,compileGraph,palette,pasteGroup,types} from './graph.js'
import {attach,fromCode,insertNode,layout,lessons} from './patterns.js'
import NodeStage,{title} from './NodeStage.jsx'
import {tileSize,circuitLayout} from './circuit.js'
import StepEditor from './StepEditor.jsx'
import PatchGallery from './PatchGallery.jsx'
import {freePosition,spawnNode} from './viewport.js'
import './canvas.css'

function Field({name,spec,value,onChange,patches,sounds}) {
  const props={title:'Edit '+spec.label,'aria-label':spec.label,value,onChange:e=>onChange(typeof spec.value==='number'?Number(e.target.value):e.target.value)}
  if(spec.options) return <label>{spec.label}<select {...props}>{spec.options.map(v=><option key={v}>{v}</option>)}</select></label>
  if(spec.label==='Patch') return <label>Lab source<select {...props}>
    <option value="">New synth</option>
    {patches.map(p=><option value={p.slug} key={p.id}>{p.name}</option>)}
  </select></label>
  if(typeof spec.value==='number') return <div className="node-parameter">
    <label>{spec.label}<input type="number" min={spec.min} max={spec.max} step={spec.step} {...props}/></label>
    <input type="range" min={spec.min} max={spec.max} step={spec.step} {...props} aria-label={'Adjust '+types[name].label}
      title={'Drag to adjust '+spec.label+' · double-click to reset'} onDoubleClick={()=>onChange(spec.value)}/>
  </div>
  if(name==='voice') return <label>{spec.label}<input list="canvas-sounds" {...props} />
    <datalist id="canvas-sounds">{['triangle','sine','sawtooth','square',...sounds.map(p=>p.slug)].map(s=><option key={s} value={s}/>)}</datalist></label>
  return <label>{spec.label}<textarea spellCheck={false} rows={3} maxLength={1024} {...props}/></label>
}

const circuitLesson=lessons.findIndex(l=>l.name==='Glass circuit')
function initial(pattern,performance){
  if(!pattern&&performance)return {nodes:lessons[circuitLesson].nodes,lesson:circuitLesson}
  if(!pattern) return {nodes:lessons[0].nodes,lesson:0}
  if(pattern.modular?.printed===pattern.source) return {nodes:pattern.modular.nodes,lesson:-1}
  try {
    const nodes=fromCode(pattern.source)
    return {nodes:performance?circuitLayout(nodes):nodes,lesson:-1,circuit:performance}
  } catch(error) {return {nodes:[],lesson:-1,error}}
}

function ImportError({source,error,editSource}){
  const {line=1,column=1,message}=error
  const row=source.split(/\r\n?|[\n\u2028\u2029]/)[line-1]??''
  const at=column-1
  const token=row.slice(at).match(/^[\w$]+/)?.[0]?.slice(0,36) || row[at] || ' '
  return <section className="node-import-error" role="alert">
    <strong>Nodes couldn’t open this pattern</strong>
    <span>{message}</span>
    <pre>{at>64?'…':''}{row.slice(Math.max(0,at-64),at)}<mark>{token}</mark>{row.slice(at+token.length,at+90)}{row.length>at+90?'…':''}</pre>
    <div className="node-tools">
      <button className="primary" title="Return to the original file and place the cursor at the problem" onClick={()=>editSource(line,column)}>Go to line {line}</button>
      <small>Your original code is unchanged. You can also start a separate canvas below.</small>
    </div>
  </section>
}

function generate(nodes,song,sounds,pattern) {
  try {
    const result=compileGraph(nodes,song.patches,uniqueSlug('canvas_voice',sounds))
    if(result.patch && pattern?.modular) {
      // Moving a node or editing the melody should not duplicate a patch.
      const settings=({id,slug,name,...fields})=>JSON.stringify(fields)
      const old=song.patches.find(p=>pattern.modular.printed.includes('.s("'+p.slug+'")')&&
        settings(p)===settings(result.patch))
      if(old) return {...compileGraph(nodes,song.patches,old.slug),patch:null}
    }
    if(result.patch) result.patch=addSound(result.patch,sounds)
    return result
  } catch(e) {return {error:e.message}}
}

// Render only the generated, bounded music branch. Never concatenate the
// project's source or execute a user's input while inspecting a graph.
async function listen(result,song,volume,readAsset,signal,display) {
  const temp=createStrudelSet('Audition',[newFile('canvas',result.music)])
  temp.bpm=song.bpm
  temp.patches=result.patch?[...song.patches,result.patch]:song.patches
  temp.instruments=song.instruments
  temp.assets=song.assets
  const wav=await renderSong(temp,{range:{start:0,end:7680},normalize:false,readAsset,signal})
  const item=await ingestWav(await wav.arrayBuffer(),'Audition.wav')
  signal.throwIfAborted()
  const {frames,sampleRate,channelData}=decodeWav(item.bytes)
  const path=Array.from({length:160},(_,i)=>{
    const start=Math.floor(i*frames/160),end=Math.floor((i+1)*frames/160)
    let peak=0
    for(let j=start;j<end;j++)peak=Math.max(peak,Math.abs(channelData[0][j]))
    const level=Math.min(26,peak*60)
    return 'M'+i+' '+(27-level)+' V'+(27+level)
  }).join(' ')
  display({path,seconds:frames/sampleRate})
  await previewWav(item.asset,async()=>item.bytes,volume,signal)
}

export default function Canvas({song,pattern,readAsset,volume,save,saveSketches,editSource,close,performance}) {
  const [start]=useState(()=>initial(pattern,performance))
  const [nodes,set]=useState(start.nodes),[selected,select]=useState(nodes[0]?.id)
  const [lesson,choose]=useState(start.lesson),[step,advance]=useState(0)
  const [wave,display]=useState(null)
  const [draft,paste]=useState(null)
  const [circuit,showCircuit]=useState(()=>start.circuit||start.lesson===circuitLesson||
    (!!pattern?.modular&&start.nodes.some(n=>n.type==='note'||n.type==='s')&&
      start.nodes.some(n=>n.type==='play'&&n.x>650)&&start.nodes.every(a=>start.nodes.every(b=>
        a===b||a.x+tileSize(a,true).w<=b.x||b.x+tileSize(b,true).w<=a.x||
        a.y+tileSize(a,true).h<=b.y||b.y+tileSize(b,true).h<=a.y))))
  const [inspector,inspect]=useState(false)
  const [newType,pick]=useState('gain')
  const [groups,library]=useState(song.nodeGroups??[]),[name,rename]=useState('')
  const [error,fail]=useState(''),[busy,show]=useState(false)
  const [expanded,expand]=useState(false)
  const [past,remember]=useState([]),[future,redo]=useState([])
  const viewport=useRef(),controller=useRef(),gesture=useRef(null)
  const sounds=useMemo(()=>[...song.patches,...sampleSounds(song.instruments)],[song])
  const result=useMemo(()=>generate(nodes,song,sounds,pattern),[nodes,song,sounds,pattern])
  const active=nodes.find(n=>n.id===selected), def=active&&types[active.type]
  const index=new Map(nodes.map(n=>[n.id,n]))
  const replace=pattern?.modular && pattern.source===pattern.modular.printed
  const guide=lessons[lesson]
  const stop=()=>{controller.current?.abort();controller.current=null;show(false);display(null)}
  useEffect(()=>()=>controller.current?.abort(),[])
  function attempt(fn){
    try{fail('');fn()}catch(e){fail(e.message)}
  }
  function commit(next,id=selected,kind=null){
    checkNodes(next)
    if(!kind||gesture.current!==kind) remember(prev=>[...prev.slice(-39),{nodes,circuit,lesson}])
    gesture.current=kind
    redo([])
    set(next)
    select(id)
    if(!kind)viewport.current?.clear()
    fail('')
    stop()
  }
  function travel(back){
    const next=(back?past:future).at(-1)
    if(!next) return
    if(back){remember(past.slice(0,-1));redo([...future,{nodes,circuit,lesson}])}
    else {redo(future.slice(0,-1));remember([...past,{nodes,circuit,lesson}])}
    gesture.current=null
    set(next.nodes);showCircuit(next.circuit);choose(next.lesson);advance(0);paste(null)
    viewport.current?.fit();select(next.nodes[0]?.id);fail('');stop()
  }
  function link(n,i,id){
    attempt(()=>commit(attach(nodes,id,n.id,i),n.id))
  }
  function move(id,at,dragging){
    const node=index.get(id)
    if(node.x===at.x&&node.y===at.y)return
    const updated={...node,...at}
    attempt(()=>{
      commit(nodes.map(n=>n===node?updated:n),id,dragging?'move'+id:null)
      if(!dragging)viewport.current.reveal(updated)
    })
  }
  function insert(type,{quick=true,port,at}={}){
    attempt(()=>{
      const origin=quick&&active?{x:active.x+tileSize(active,circuit).w+40,y:active.y}:at??viewport.current.place()
      let added
      if(quick){
        const {x,y}=freePosition(nodes,origin.x,origin.y,circuit,type)
        added=insertNode(nodes,type,selected,x,y)
      }else added=spawnNode(nodes,type,origin,port,circuit)
      if(circuit&&type==='s')added.nodes=added.nodes.map(n=>n.id===added.selected?
        {...n,params:{value:'[bd,hh] hh sd hh bd hh [sd,hh] oh'}}:n)
      commit(added.nodes,added.selected)
      viewport.current?.fit()
    })
  }
  function edit(k,value,group=true,target=active){
    const next=nodes.map(n=>n===target?{...n,params:{...n.params,[k]:value}}:n)
    set(next);viewport.current.clear();fail('');stop()
    const key=group?target.id+k:null
    if(!key||gesture.current!==key) remember(prev=>[...prev.slice(-39),{nodes,circuit,lesson}])
    gesture.current=key;redo([])
  }
  function remove(){
    const pass=active.inputs.find(id=>id&&types[index.get(id).type].kind===def.kind)??null
    const next=nodes.filter(n=>n!==active).map(n=>({...n,inputs:n.inputs.map(id=>id===selected?pass:id)}))
    commit(next,pass??next[0]?.id)
  }
  function load(i){
    choose(i);advance(0);showCircuit(i===circuitLesson);inspect(false);paste(null)
    const rows=lessons[i]?.nodes??[]
    commit(rows,rows[0]?.id)
    viewport.current?.fit()
  }
  async function audition(){
    if(busy) return stop()
    const abort=controller.current=new AbortController()
    fail('');show(true)
    try {await listen(result,song,volume,readAsset,abort.signal,display)}
    catch(e){if(!abort.signal.aborted) fail(e.message)}
    finally {if(controller.current===abort) stop()}
  }
  function keep(place=false){
    if(!result.source||place&&!result.music)return
    attempt(()=>{
      stop()
      save({...result,nodes,groups,replaceId:replace?pattern.id:null,place})
    })
  }
  const blocked=start.error && nodes===start.nodes
  const groupName=name.trim()
  return <Modal title="Modular composition" width={expanded||circuit?'calc(100vw - 18px)':1350} onClose={close}>
    <div className={'node-studio'+(expanded?' expanded':'')+(circuit?' circuit':'')} onPointerUp={()=>{gesture.current=null}} onBlur={()=>{gesture.current=null}}>
      {blocked&&<ImportError source={pattern.source} error={start.error} editSource={editSource}/>}
      <div className="node-tools node-toolbar">
        <select title="Load a playable lesson or start with an empty canvas" aria-label="Preset or lesson" value={lesson} onChange={e=>load(+e.target.value)}>
          <option value="-1" disabled>Custom canvas</option>
          {lessons.map((l,i)=><option key={i} value={i}>{l.name}</option>)}
          <option value="-2">Empty canvas</option>
        </select>
        <PatchGallery {...{song,nodes,circuit,lesson,load,saveSketches}} restore={entry=>{
          const rows=structuredClone(entry.nodes)
          commit(rows,rows[0]?.id)
          choose(-1);advance(0);showCircuit(entry.circuit);inspect(false);paste(null)
          viewport.current?.fit()
        }}/>
        {blocked&&!!future.length&&<IconButton title="Redo canvas edit" onClick={()=>travel(false)}><Redo2/></IconButton>}
        {!blocked&&<>
          <button className="secondary node-place" aria-label="Add to arrangement" disabled={!result.music}
            title={(replace?'Update this linked pattern':'Save as a new pattern')+' and place a four-bar clip at the playhead'}
            onClick={()=>keep(true)}><Plus/>Arrange</button>
          <select title="Choose the type to insert after the selected node" aria-label="Node type" value={newType} onChange={e=>pick(e.target.value)}>
            {Object.entries(palette).map(([label,keys])=><optgroup label={label} key={label}>
              {keys.map(k=><option value={k} key={k}>{types[k].label}</option>)}
            </optgroup>)}
          </select>
          <button className="secondary" title="Insert the chosen node after the selection where compatible" onClick={()=>insert(newType)}><Plus/> Add node</button>
          <button className="secondary node-open-search" title="Search all node types (A)" onClick={()=>viewport.current.search()}><Search/> Find</button>
          {circuit&&<>
            <button className="primary circuit-play" title="Preview this graph in isolation" disabled={!result.music} onClick={audition}>
              {busy?<Square/>:<Play/>}{busy?'Stop audition':'Audition'}
            </button>
            <code>{song.bpm} BPM</code>
            <button className="secondary" title="Copy the generated source or import a supported literal expression"
              onClick={()=>{fail('');paste(draft===null?result.source??'':null)}} aria-pressed={draft!==null}>Code</button>
            <button className="secondary" title="Edit inputs, exact values and saved branches" aria-pressed={inspector} onClick={()=>inspect(!inspector)}>Inspector</button>
          </>}
          <div className="node-history">
            {!circuit&&<button className="secondary" title="Arrange this graph as instrument cards with direct controls" onClick={()=>attempt(()=>{
              commit(circuitLayout(nodes));showCircuit(true);inspect(false);viewport.current?.fit()
            })}>Cards</button>}
            <IconButton title="Arrange nodes" onClick={()=>attempt(()=>{commit(circuit?circuitLayout(nodes):layout(nodes));viewport.current?.fit()})}><Grid2X2/></IconButton>
            <IconButton title="Undo canvas edit" disabled={!past.length} onClick={()=>travel(true)}><Undo2/></IconButton>
            <IconButton title="Redo canvas edit" disabled={!future.length} onClick={()=>travel(false)}><Redo2/></IconButton>
            <IconButton title={expanded?'Restore canvas size':'Expand canvas'} onClick={()=>expand(!expanded)}>{expanded?<Minimize2/>:<Maximize2/>}</IconButton>
          </div>
        </>}
      </div>
      {guide&&!circuit&&<div className="node-guide"><span>Lesson {step+1}/3</span><span>{guide.steps[step]}</span>
        <button title="Show the next lesson step" onClick={()=>advance((step+1)%3)}>{step===2?'Restart':'Next →'}</button></div>}
      {pattern&&<div className="node-origin">
        <small>{pattern.name}{!blocked&&<> · {replace?'Saved canvas':'The original stays in the editor. Changes create a separate pattern.'}</>}</small>
        {pattern.modular&&!replace&&<button className="secondary" title="Restore the saved graph while preserving your hand-edited source"
          onClick={()=>{commit(pattern.modular.nodes,pattern.modular.nodes[0]?.id);choose(-1);paste(null);viewport.current?.fit()}}>Load earlier canvas as copy</button>}
      </div>}
      {!blocked&&<>
        {circuit&&draft!==null&&<div className="node-code-edit">
          <textarea aria-label="Strudel expression" title="Copy this code or paste a literal pattern to replace the graph" spellCheck={false} rows={2}
            value={draft} onChange={e=>{fail('');paste(e.target.value)}}/>
          <button className="secondary" onClick={async()=>{
            try {await navigator.clipboard.writeText(draft);fail('')}
            catch {fail('Select and copy the text manually.')}
          }}>Copy</button>
          <button className="secondary" title="Replace this canvas with the parsed graph. Undo restores the previous graph." onClick={()=>attempt(()=>{
            const imported=circuitLayout(fromCode(draft))
            commit(imported,imported[0]?.id)
            choose(-1);paste(null);viewport.current?.fit()
          })}>Import code</button>
          {error&&<span className="failure" role="alert">{error}</span>}
        </div>}
        <div className={'node-work'+(circuit&&!inspector?' wide':'')}>
          <NodeStage ref={viewport} {...{nodes,selected,select,move,link,load,fail,travel,edit,circuit,sounds,wave,inspect}} remove={()=>attempt(remove)} spawn={insert}/>
          {(!circuit||inspector)&&<section key={selected} className="node-inspect" aria-label="Selected node">
            {active?<><div className="node-tools"><strong>{title(active)}</strong>
              <IconButton title="Delete node" onClick={()=>attempt(remove)}><Trash2/></IconButton></div>
              {def.inputs.map((kind,i)=><label key={i}>{kind} input {i+1}
                <select title={'Choose the '+kind+' source or disconnect this port'} value={active.inputs[i]??''} onChange={e=>link(active,i,+e.target.value||null)}>
                  <option value="">Disconnected</option>
                  {nodes.filter(n=>n!==active&&types[n.type].kind===kind).map(n=><option key={n.id} value={n.id}>{title(n)}</option>)}
                </select></label>)}
              {Object.entries(def.fields).map(([k,spec])=><Field key={active.id+k} {...{spec,sounds}} patches={song.patches} name={active.type}
                value={active.params[k]} onChange={value=>edit(k,value)}/>)}
              {!circuit&&<StepEditor key={active.id} node={active} onChange={value=>edit('value',value,false)}/>}
              {def.kind&&<div className="node-save">
                <input placeholder="Group name" aria-label="Node group name" title="Name this node and its upstream connections" maxLength={48} value={name} onChange={e=>rename(e.target.value)}/>
                <button className="secondary" title="Keep the selected branch with the project when saving this pattern" disabled={!groupName} onClick={()=>attempt(()=>{
                  const next=[...groups,branch(nodes,active.id,groupName)]
                  checkLibrary(next);library(next);rename('')
                })}>Save branch</button>
              </div>}
            </>:<small>Select a node to edit its inputs and parameters.</small>}
            {groups.map(g=><div className="node-tools" key={g.name}>
              <button className="secondary" title={'Insert a copy of '+g.name} onClick={()=>attempt(()=>{
                const top=Math.max(0,...nodes.map(n=>n.y+tileSize(n,circuit).h))+28
                const added=pasteGroup(nodes,g,24,top)
                commit(added.nodes,added.selected)
                viewport.current?.fit()
              })}>+ {g.name}</button>
              <IconButton title={'Remove group '+g.name} onClick={()=>library(groups.filter(row=>row!==g))}><Trash2/></IconButton>
            </div>)}
          </section>}
        </div>
        <small id="node-instructions">Drag the background to pan, scroll to zoom, or press F to fit. Drag between ports or click each in turn. Drag a port into empty space to add a connected node. Click a cable to disconnect.</small>
        <div className="node-code"><span>Strudel{result.unused?' · '+result.unused+' unconnected':''}</span>
          <pre tabIndex={0} title="Generated source for this pattern">{result.source??result.error}</pre></div>
        {result.patch&&<small>Saving also adds {result.patch.name} to Sound Lab. The source patch stays intact.</small>}
        {result.visuals&&<small>Run the saved pattern in Live for the Hydra preview.</small>}
        {error&&draft===null&&<p role="alert" className="failure">{error}</p>}
      </>}
      <footer>
        {!blocked&&!circuit&&<button className="secondary" title={busy?'Stop the current audition':'Render and preview the connected pattern at '+song.bpm+' BPM'}
          disabled={!result.music} onClick={audition}>{busy?<Square/>:<Play/>}{busy?'Stop audition':'Audition'}</button>}
        <button className="secondary" title="Close the canvas. Copies kept in the gallery stay in the project." onClick={close}>Cancel</button>
        <button className="primary" title={replace?'Save changes to this modular pattern':'Create a separate editable pattern'} disabled={!result.source} onClick={()=>keep()}>{replace?'Update pattern':'Add pattern'}</button>
      </footer>
    </div>
  </Modal>
}
