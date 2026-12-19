import React,{useEffect,useRef,useState} from 'react'
import {LayoutGrid,Save,Trash2,X} from 'lucide-react'
import {IconButton} from '../ui.jsx'
import {lessons} from './patterns.js'
import {types} from './graph.js'
import {readPad,tileSize} from './circuit.js'

function Thumbnail({nodes,circuit}){
  const blocks = nodes.map(node=>({...node,...tileSize(node,circuit)}))
  const byId = new Map(blocks.map(n=>[n.id,n]))
  const left=Math.min(...blocks.map(n=>n.x)),top=Math.min(...blocks.map(n=>n.y))
  const width=Math.max(...blocks.map(n=>n.x+n.w))-left
  const height=Math.max(...blocks.map(n=>n.y+n.h))-top
  const color=n=>'var(--'+(types[n.type].kind??'output')+')'
  return <svg aria-hidden="true" viewBox={[left-28,top-28,width+56,height+56].join(' ')}>
    {blocks.map(n=>n.inputs.map((id,i)=>{
      const source=byId.get(id)
      if(!source)return null
      const x=source.x+source.w,y=source.y+(circuit?24:source.h/2)
      const end=n.y+(circuit?24: n.h*(i+1)/(n.inputs.length+1))
      const d=x>n.x?'M'+x+' '+y+' C'+(x+70)+' '+end+' '+(n.x-70)+' '+y+' '+n.x+' '+end:
        'M'+x+' '+y+' C'+(x+30)+' '+y+' '+(n.x-30)+' '+end+' '+n.x+' '+end
      return <path key={i} d={d} fill="none" stroke={color(source)} strokeWidth="6"/>
    }))}
    {blocks.map(n=>{
      const pad=n.type==='note'&&readPad(n.params.value)
      return <g key={n.id} transform={'translate('+n.x+' '+n.y+')'} fill={color(n)}>
        <rect width={n.w} height={n.h} rx="9" fill="#293844" stroke={color(n)} strokeWidth="3"/>
        <rect x="12" y="12" width={n.w*.48} height="10" rx="4"/>
        {pad?pad.rows.map((row,j)=>pad.steps.map((s,i)=>{
          const dx=(n.w-24)/pad.steps.length,dy=(n.h-40)/8
          return <rect key={i} x={12+i*dx} y={30+j*dy} width={dx*.8} height={dy*.8} opacity={s.includes(row)?1:.14}/>
        })):<rect x="12" y="34" width={n.w-24} height={n.h-47} rx="5" opacity=".23"/>}
      </g>
    })}
  </svg>
}

export default function PatchGallery({song,nodes,circuit,lesson,saveSketches,load,restore}){
  const [open,show]=useState(false)
  const [name,rename]=useState('')
  const saved=song.nodeGallery??[]
  const [error,fail]=useState('')
  const valid=nodes.length>0
  const host=useRef(),trigger=useRef(),panel=useRef()
  function close(){show(false);trigger.current.focus({preventScroll:true})}
  useEffect(()=>{
    if(!open)return
    panel.current.focus({preventScroll:true})
    const outside=e=>{if(!host.current.contains(e.target))show(false)}
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[open])
  function update(rows){
    try {saveSketches(rows);fail('');return true}
    catch(e) {fail(e.message);return false}
  }
  function keep(e){
    e.preventDefault()
    if(!valid||!name.trim()||saved.length>=16)return
    if(update([{name:name.trim(),nodes,circuit},...saved]))rename('')
  }
  function card(entry,index,custom){
    const {name,nodes,circuit}=entry
    return <div key={index} className="patch-preview">
      <button title={'Load '+name+' · Undo restores the current graph'} aria-label={'Load '+name}
        onClick={()=>{close();if(custom)restore(entry);else load(index)}}>
        <Thumbnail {...{nodes,circuit}}/>
        <strong>{name}</strong>
        <small>{nodes.length} nodes · {nodes.some(n=>n.type==='screen')?'Hydra':nodes.some(n=>n.type==='patch')?'Sound Lab':
          nodes.some(n=>n.type==='s')?'Drums':circuit?'Pad':'Notes'}</small>
      </button>
      {custom&&<IconButton title={'Remove '+name+' from this project'} onClick={()=>update(saved.filter(item=>item!==entry))}>
        <Trash2/>
      </IconButton>}
    </div>
  }
  return <div className="patch-gallery" ref={host} onKeyDown={e=>{
    if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
  }}>
    <button ref={trigger} className="secondary" title="Browse presets and save sketches in this project"
      aria-label="Patch gallery" aria-expanded={open} onClick={()=>show(!open)}><LayoutGrid/>Gallery</button>
    {open&&<section aria-label="Patch gallery" className="patch-browser" tabIndex={-1} ref={panel}>
      <div className="patch-browser-title"><strong>Patch gallery</strong><IconButton title="Close gallery" onClick={close}><X/></IconButton></div>
      <small>Load a patch to replace the canvas. Undo restores your edits.</small>
      <form onSubmit={keep}>
        <input type="text" aria-label="Patch name" placeholder={lessons[lesson]?.name??'Patch name'}
          value={name} maxLength={48} onChange={e=>rename(e.target.value)}/>
        <button type="submit" className="secondary" disabled={!valid||!name.trim()||saved.length>=16}
          title="Save a snapshot in this project, even with disconnected nodes. Use Load to continue editing."><Save/>Keep copy</button>
      </form>
      {error&&<p role="alert" className="failure">{error}</p>}
      <small>Keep copy saves a sketch in this project and its backups. You can close Nodes without adding a pattern.</small>
      {!!saved.length&&<><h4>Project sketches · {saved.length}/16</h4>
        <div className="patch-grid">{saved.map((entry,i)=>card(entry,i,true))}</div></>}
      <h4>Presets</h4>
      <div className="patch-grid">{lessons.map((l,i)=>card({...l,circuit:l.name==='Glass circuit'},i,false))}</div>
    </section>}
  </div>
}
