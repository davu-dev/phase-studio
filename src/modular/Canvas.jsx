import React,{useEffect,useMemo,useRef,useState} from 'react'
import {Cable, Play, Square, Undo2, Redo2, Plus, Trash2, Grid2X2, GripHorizontal} from 'lucide-react'
import {Modal,IconButton} from '../ui.jsx'
import {createStrudelSet,newFile,addSound} from '../project.js'
import {ingestWav,previewWav} from '../platform/media.js'
import {renderSong} from '../engine.js'
import {sampleSounds,uniqueSlug} from '../sampler/instrument.js'
import {branch,checkLibrary,checkNodes,compileGraph,palette,pasteGroup,types} from './graph.js'
import {attach,fromCode,insertNode,layout,lessons} from './patterns.js'
import './canvas.css'

const width=150,height=83
const clamp=(v,max)=>Math.max(0,Math.min(max,Math.round(v)))
const portY=(node,i)=>node.y+height*(i+1)/(node.inputs.length+1)
function wire(a,b,i){
  const x=a.x+width,y=a.y+height/2,end=portY(b,i)
  const bend=Math.max(35,Math.abs(b.x-x)*.42)
  return 'M'+x+' '+y+' C'+(x+bend)+' '+y+' '+(b.x-bend)+' '+end+' '+b.x+' '+end
}
const title=n=>types[n.type].label+' · '+n.id
function Tile({n,selected,connecting,select,source,connect,move}) {
  const def=types[n.type]
  const detail=Object.values(n.params).filter(v=>v!=='').join(' · ')
  const drag=useRef()
  return <div className={'node-tile '+(def.kind??'output')+(selected?' selected':'')+(connecting===n.id?' linking':'')}
    style={{left:n.x,top:n.y,width,height}}>
    <button className="node-face" aria-pressed={selected} aria-label={title(n)}
      onPointerDown={e=>{
        if(e.button!==0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current={x:e.clientX-n.x,y:e.clientY-n.y}
        select(n.id)
      }}
      onPointerMove={e=>{if(drag.current) move(n.id,clamp(e.clientX-drag.current.x,6000),clamp(e.clientY-drag.current.y,4000))}}
      onLostPointerCapture={()=>{drag.current=null}}
      onClick={()=>select(n.id)}
      onKeyDown={e=>{
        const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
        if(delta){e.preventDefault();move(n.id,clamp(n.x+delta[0]*12,6000),clamp(n.y+delta[1]*12,4000))}
      }}>
      <span><GripHorizontal size={14}/> {def.kind??'output'} · {n.id}</span>
      <strong>{def.label}</strong>
      <code>{detail||({patch:'New synth',play:'Strudel',screen:'Hydra'})[n.type]||'Connected inputs'}</code>
    </button>
    {def.inputs.map((kind,i)=><button key={i} className={'node-in '+kind} style={{top:portY(n,i)-n.y}}
      data-wired={!!n.inputs[i]} aria-label={'Connect '+kind+' input '+(i+1)+' of '+title(n)}
      onClick={()=>connect(n,i)}/>)}
    {def.kind && <button className={'node-out '+def.kind} aria-label={'Connect from '+title(n)}
      aria-pressed={connecting===n.id} onClick={()=>source(n.id)}/>}
  </div>
}

function Field({name,spec,value,onChange,patches,sounds}) {
  const props={'aria-label':spec.label,value,onChange:e=>onChange(typeof spec.value==='number'?Number(e.target.value):e.target.value)}
  if(spec.options) return <label>{spec.label}<select {...props}>{spec.options.map(v=><option key={v}>{v}</option>)}</select></label>
  if(spec.label==='Patch') return <label>Lab source<select {...props}>
    <option value="">New synth</option>
    {patches.map(p=><option value={p.slug} key={p.id}>{p.name}</option>)}
  </select></label>
  if(typeof spec.value==='number') return <label>{spec.label}<input type="number" min={spec.min} max={spec.max} step={spec.step} {...props}/></label>
  if(name==='voice') return <label>{spec.label}<input list="canvas-sounds" {...props} />
    <datalist id="canvas-sounds">{['triangle','sine','sawtooth','square',...sounds.map(p=>p.slug)].map(s=><option key={s} value={s}/>)}</datalist></label>
  return <label>{spec.label}<textarea spellCheck={false} rows={3} maxLength={1024} {...props}/></label>
}

function initial(pattern){
  if(!pattern) return {nodes:lessons[0].nodes,lesson:0}
  if(pattern.modular?.printed===pattern.source) return {nodes:pattern.modular.nodes,lesson:-1}
  try{return {nodes:fromCode(pattern.source),lesson:-1}}
  catch(e){return {nodes:[],lesson:-1,error:e.message}}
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
async function listen(result,song,volume,readAsset,signal) {
  const temp=createStrudelSet('Audition',[newFile('canvas',result.music)])
  temp.bpm=song.bpm
  temp.patches=result.patch?[...song.patches,result.patch]:song.patches
  temp.instruments=song.instruments
  temp.assets=song.assets
  const wav=await renderSong(temp,{range:{start:0,end:7680},normalize:false,readAsset,signal})
  const item=await ingestWav(await wav.arrayBuffer(),'Audition.wav')
  signal.throwIfAborted()
  await previewWav(item.asset,async()=>item.bytes,volume,signal)
}

export default function Canvas({song,pattern,readAsset,volume,save,close}) {
  const [start]=useState(()=>initial(pattern))
  const [nodes,set]=useState(start.nodes),[selected,select]=useState(nodes[0]?.id)
  const [lesson,choose]=useState(start.lesson),[step,advance]=useState(0)
  const [newType,pick]=useState('gain'),[connecting,source]=useState(null)
  const [groups,library]=useState(song.nodeGroups??[]),[name,rename]=useState('')
  const [error,fail]=useState(start.error),[busy,show]=useState(false)
  const [past,remember]=useState([]),[future,redo]=useState([])
  const viewport=useRef(),controller=useRef(),gesture=useRef(null)
  const sounds=useMemo(()=>[...song.patches,...sampleSounds(song.instruments)],[song])
  const result=useMemo(()=>generate(nodes,song,sounds,pattern),[nodes,song,sounds,pattern])
  const active=nodes.find(n=>n.id===selected), def=active&&types[active.type]
  const index=new Map(nodes.map(n=>[n.id,n]))
  const replace=pattern?.modular && pattern.source===pattern.modular.printed
  const guide=lessons[lesson]
  const stop=()=>{controller.current?.abort();controller.current=null;show(false)}
  useEffect(()=>()=>controller.current?.abort(),[])
  function attempt(fn){
    try{fail('');fn()}catch(e){fail(e.message)}
  }
  function commit(next,id=selected,kind=null){
    checkNodes(next)
    if(!kind||gesture.current!==kind) remember(prev=>[...prev.slice(-39),nodes])
    gesture.current=kind
    redo([])
    set(next)
    select(id)
    source(null)
    fail('')
    stop()
  }
  function travel(back){
    const next=(back?past:future).at(-1)
    if(!next) return
    if(back){remember(past.slice(0,-1));redo([...future,nodes])}
    else {redo(future.slice(0,-1));remember([...past,nodes])}
    gesture.current=null
    set(next);source(null);select(next[0]?.id);fail('');stop()
  }
  function link(n,i,id){
    attempt(()=>commit(attach(nodes,id,n.id,i),n.id))
  }
  function move(id,x,y){
    attempt(()=>commit(nodes.map(n=>n.id===id?{...n,x,y}:n),id,'move'+id))
  }
  function insert(){
    attempt(()=>{
      const view=viewport.current
      const x=active?active.x+180:view.scrollLeft+24
      let y=active?.y??24
      while(nodes.some(n=>Math.abs(n.x-x)<width+6&&Math.abs(n.y-y)<height+6)) y+=108
      const added=insertNode(nodes,newType,selected,x,y)
      commit(added.nodes,added.selected)
      requestAnimationFrame(()=>view.querySelector('.selected')?.scrollIntoView({block:'nearest',inline:'nearest'}))
    })
  }
  function remove(){
    const pass=active.inputs.find(id=>id&&types[index.get(id).type].kind===def.kind)??null
    const next=nodes.filter(n=>n!==active).map(n=>({...n,inputs:n.inputs.map(id=>id===selected?pass:id)}))
    commit(next,pass??next[0]?.id)
  }
  function load(i){
    choose(i);advance(0)
    const rows=lessons[i]?.nodes??[]
    commit(rows,rows[0]?.id)
    viewport.current.scrollTo(0,0)
  }
  async function audition(){
    if(busy) return stop()
    const abort=controller.current=new AbortController()
    fail('');show(true)
    try {await listen(result,song,volume,readAsset,abort.signal)}
    catch(e){if(!abort.signal.aborted) fail(e.message)}
    finally {if(controller.current===abort) stop()}
  }
  const groupName=name.trim()
  return <Modal title="Modular composition" width={1210} onClose={close}>
    <div className="node-studio" onPointerUp={()=>{gesture.current=null}} onBlur={()=>{gesture.current=null}}>
      <div className="node-tools">
        <select aria-label="Preset or lesson" value={lesson} onChange={e=>load(+e.target.value)}>
          <option value="-1" disabled>Custom canvas</option>
          {lessons.map((l,i)=><option key={i} value={i}>{l.name}</option>)}
          <option value="-2">Empty canvas</option>
        </select>
        <select aria-label="Node type" value={newType} onChange={e=>pick(e.target.value)}>
          {Object.entries(palette).map(([label,keys])=><optgroup label={label} key={label}>
            {keys.map(k=><option value={k} key={k}>{types[k].label}</option>)}
          </optgroup>)}
        </select>
        <button className="secondary" onClick={insert}><Plus size={14}/> Add node</button>
        <IconButton title="Arrange nodes" onClick={()=>attempt(()=>commit(layout(nodes)))}><Grid2X2/></IconButton>
        <IconButton title="Undo canvas edit" disabled={!past.length} onClick={()=>travel(true)}><Undo2/></IconButton>
        <IconButton title="Redo canvas edit" disabled={!future.length} onClick={()=>travel(false)}><Redo2/></IconButton>
      </div>
      {guide&&<div className="node-guide"><span>Lesson {step+1}/3</span><span>{guide.steps[step]}</span>
        <button onClick={()=>advance((step+1)%3)}>{step===2?'Restart':'Next →'}</button></div>}
      {pattern&&<small>{pattern.name} · {replace?'Saved canvas': 'The original stays in the editor. Changes create a separate pattern.'}</small>}
      {pattern?.modular&&!replace&&<button className="secondary" onClick={()=>commit(pattern.modular.nodes,pattern.modular.nodes[0]?.id)}>Load earlier canvas as copy</button>}
      <div className="node-work">
        <div className="node-viewport" ref={viewport} role="region" aria-label="Node canvas">
          <div className="node-world" style={{width:Math.max(580,...nodes.map(n=>n.x+188)),height:Math.max(276,...nodes.map(n=>n.y+117))}}>
            <svg aria-hidden="true">{nodes.map(n=>n.inputs.map((id,i)=>{
              const a=index.get(id)
              return a&&<path key={n.id+'-'+i} className={types[a.type].kind} d={wire(a,n,i)}/>
            }))}</svg>
            {nodes.map(n=><Tile key={n.id} {...{n,select,move,connecting}} selected={selected===n.id}
              source={id=>{source(id===connecting?null:id);select(id);fail('')}}
              connect={(to,slot)=>connecting?link(to,slot,connecting):select(to.id)}/>)}
            {!nodes.length&&<div className="node-empty"><Cable/> Choose a lesson or add a source node.</div>}
          </div>
        </div>
        <aside className="node-inspect">
          {active?<><div className="node-tools"><strong>{title(active)}</strong>
            <IconButton title="Delete node" onClick={()=>attempt(remove)}><Trash2/></IconButton></div>
            {def.inputs.map((kind,i)=><label key={i}>{kind} input {i+1}
              <select value={active.inputs[i]??''} onChange={e=>link(active,i,+e.target.value||null)}>
                <option value="">Disconnected</option>
                {nodes.filter(n=>n!==active&&types[n.type].kind===kind).map(n=><option key={n.id} value={n.id}>{title(n)}</option>)}
              </select></label>)}
            {Object.entries(def.fields).map(([k,spec])=><Field key={active.id+k} {...{spec,sounds}} patches={song.patches} name={active.type}
              value={active.params[k]} onChange={value=>{
                const next=nodes.map(n=>n===active?{...n,params:{...n.params,[k]:value}}:n)
                set(next);source(null);fail('');stop()
                const key=active.id+k
                if(gesture.current!==key) remember(prev=>[...prev.slice(-39),nodes])
                gesture.current=key;redo([])
              }}/>)}
            {def.kind&&<div className="node-save">
              <input placeholder="Group name" aria-label="Node group name" maxLength={48} value={name} onChange={e=>rename(e.target.value)}/>
              <button className="secondary" disabled={!groupName} onClick={()=>attempt(()=>{
                const next=[...groups,branch(nodes,active.id,groupName)]
                checkLibrary(next);library(next);rename('')
              })}>Save branch</button>
            </div>}
          </>:<small>Select a node to edit its inputs and parameters.</small>}
          {groups.map(g=><div className="node-tools" key={g.name}>
            <button className="secondary" onClick={()=>attempt(()=>{
              const top=Math.max(0,...nodes.map(n=>n.y+height))+28
              const added=pasteGroup(nodes,g,24,top)
              commit(added.nodes,added.selected)
              viewport.current.scrollTo(0,top)
              requestAnimationFrame(()=>viewport.current?.querySelector('.selected')?.scrollIntoView({block:'nearest'}))
            })}>+ {g.name}</button>
            <IconButton title={'Remove group '+g.name} onClick={()=>library(groups.filter(row=>row!==g))}><Trash2/></IconButton>
          </div>)}
        </aside>
      </div>
      <small role="status">{connecting?'Choose a matching input on the left of another node.':'Drag nodes or move with arrow keys. Click an output on the right, then an input. Save a branch to reuse its upstream nodes.'}</small>
      <div className="node-code"><span>Strudel{result.unused?' · '+result.unused+' unconnected':''}</span>
        <pre>{result.source??result.error}</pre></div>
      {result.patch&&<small>Saving also adds {result.patch.name} to Sound Lab. The source patch stays intact.</small>}
      {result.visuals&&<small>Run the saved pattern in Live for the Hydra preview.</small>}
      {error&&<p role="alert" className="failure">{error}</p>}
      <footer>
        <button className="secondary" disabled={!result.music} onClick={audition}>{busy?<Square/>:<Play/>}{busy?'Stop audition':'Audition'}</button>
        <button className="secondary" onClick={close}>Cancel</button>
        <button className="primary" disabled={!result.source} onClick={()=>attempt(()=>{
          stop();save({...result,nodes,groups,replaceId:replace?pattern.id:null})
        })}>{replace?'Update pattern':'Add pattern'}</button>
      </footer>
    </div>
  </Modal>
}
