import React,{useEffect,useImperativeHandle,useLayoutEffect,useRef,useState} from 'react'
import {ArrowRight,Cable,Focus,GripHorizontal,Maximize,Minus,Plus,Search,X} from 'lucide-react'
import {IconButton} from '../ui.jsx'
import CircuitControls from './CircuitControls.jsx'
import {tileSize} from './circuit.js'
import {palette,types} from './graph.js'
import {canLink,canSpawn,fitNodes,height,maxZoom,minZoom,nodePosition,signalKind,toWorld,width,zoomAt} from './viewport.js'

export const title=n=>types[n.type].label+' · '+n.id
const portKey=p=>p.node.id+'-'+(p.slot??'out')
const portY=(n,i,circuit)=>n.y+(circuit?24+(i??0)*38:(i==null?height/2:height*(i+1)/(n.inputs.length+1)))
const anchor=({node,slot},circuit)=>({x:node.x+(slot==null?tileSize(node,circuit).w:0),y:portY(node,slot,circuit)})

function wire(a,b,circuit){
  if(circuit&&b.x<a.x&&b.y-a.y>=200){
    const y=b.y-52
    return 'M'+a.x+' '+a.y+' q32 0 32 32 V'+(y-32)+' q0 32 -32 32 H'+b.x+
      ' c-38 0 -38 52 0 52'
  }
  const bend=Math.max(20,Math.abs(b.x-a.x)*.42)
  if(b.x<a.x && Math.abs(a.y-b.y)<height){
    const y=Math.min(a.y,b.y)-height*.8
    return 'M'+a.x+' '+a.y+' C'+(a.x+48)+' '+a.y+' '+(a.x+48)+' '+y+' '+a.x+' '+y+
      ' H'+b.x+' C'+(b.x-48)+' '+y+' '+(b.x-48)+' '+b.y+' '+b.x+' '+b.y
  }
  return 'M'+a.x+' '+a.y+' C'+(a.x+bend)+' '+a.y+' '+(b.x-bend)+' '+b.y+' '+b.x+' '+b.y
}
function Port({node,slot,connecting,activate,circuit}){
  const port={node,slot},kind=signalKind(port),output=slot==null
  const label=output?'Connect from '+title(node):'Connect '+kind+' input '+(slot+1)+' of '+title(node)
  const current=connecting&&portKey(port)===portKey(connecting)
  return <button className={(output?'node-out ':'node-in ')+kind} data-port={portKey(port)}
    data-wired={output||!!node.inputs[slot]} data-match={connecting&&canLink(port,connecting)}
    style={{top:portY(node,slot,circuit)-node.y}} aria-label={label} aria-pressed={!!current}
    title={label+'. Drag to a matching port or to empty space to create a node.'}
    onClick={()=>activate(port)}/>
}
function Tile({node,selected,connecting,activate,select,move,edit,circuit,sounds,wave,inspect}){
  const def=types[node.type],label=title(node)
  const control=Object.entries(def.fields).find(([,s])=>typeof s.value==='number')
  const [param,spec]=control??[]
  const detail=Object.values(node.params).filter(v=>v!=='').join(' · ')||
    ({patch:'New synth',play:'Strudel',screen:'Hydra'})[node.type]||'Connected inputs'
  return <div data-node={node.id} className={'node-tile '+(def.kind??'output')+(selected?' selected':'')}
    data-kind={node.type} style={{left:node.x,top:node.y,width:tileSize(node,circuit).w,height:tileSize(node,circuit).h}}>
    <button className="node-face" aria-pressed={selected} aria-label={label}
      title={label+' · '+detail+'. Drag or use arrow keys to move. Select to edit.'}
      onClick={()=>select(node.id)} onKeyDown={e=>{
        const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
        if(delta){
          e.preventDefault()
          const unit=e.shiftKey?48:12
          move(node.id,nodePosition(node.x+delta[0]*unit,node.y+delta[1]*unit),false)
        }
      }}>
      {!circuit&&<span><GripHorizontal size={14}/> {def.kind??'output'} · {node.id}</span>}
      <strong>{circuit?({note:'Pad',play:'Scope',lpf:'LPF'}[node.type]??def.label):def.label}</strong>
      {!circuit&&<code>{detail}</code>}
    </button>
    {circuit&&<>
      <button className="node-more" aria-label={'Inspect '+label} title={'Inspect '+label}
        onClick={()=>{select(node.id);inspect(true)}}>•••</button>
      <CircuitControls {...{node,edit,sounds,wave,select,inspect}}/>
    </>}
    {!circuit&&control&&<input className="node-inline" type="range" aria-label={'Quick adjust '+label}
      title={spec.label+' · '+node.params[param]+' · double-click to reset'} min={spec.min} max={spec.max} step={spec.step}
      value={node.params[param]} onFocus={()=>select(node.id)} onPointerDown={()=>select(node.id)}
      onChange={e=>edit(param,+e.target.value,true,node)} onDoubleClick={()=>edit(param,spec.value,false,node)}/>}
    {def.inputs.map((kind,i)=><Port key={i} slot={i} {...{node,connecting,activate,circuit}}/>)}
    {def.kind&&<Port {...{node,connecting,activate,circuit}}/>}
  </div>
}

function NodePicker({nodes,menu,choose,close}){
  const [radial,setRadial]=useState(menu.radial)
  const [query,search]=useState('')
  const input=useRef()
  const k=menu.port&&signalKind(menu.port)
  const matches=Object.entries(palette).flatMap(([group,keys])=>keys
    .filter(type=>canSpawn(nodes,type,menu.port))
    .filter(type=>(types[type].label+' '+group+' '+type).toLowerCase().includes(query.trim().toLowerCase()))
    .map(type=>({group,type})))
  useLayoutEffect(()=>{input.current?.focus({preventScroll:true})},[radial])
  function navigate(e){
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
    if(e.key==='Enter'&&e.target===input.current){
      e.preventDefault();if(matches.length)choose(matches[0].type)
    }
    if(!radial&&['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault()
      const options=[input.current,...e.currentTarget.querySelectorAll('.node-choices button')]
      options[(options.indexOf(e.target)+(e.key==='ArrowDown'?1:options.length-1))%options.length]?.focus()
    }
  }
  if(radial)return <div className="node-picker node-wheel" role="group" aria-label="Add a node by category"
    style={{left:menu.cx,top:menu.cy}} onKeyDown={navigate}>
    {['Patterns','Transform','Sound Lab','Hydra'].map(group=><button key={group}
      title={'Browse '+group+' nodes'} onClick={()=>{search(group);setRadial(false)}}>{group}</button>)}
    <IconButton title="Search all nodes" onClick={()=>setRadial(false)}><Search/></IconButton>
  </div>
  return <div className="node-picker"  role="group" aria-label="Choose a node" onKeyDown={navigate}
    style={{left:menu.left,top:menu.top}} onBlur={e=>{
      if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))close(false)
    }}>
    <div><Search size={16}/>
      <input type="search" ref={input} aria-label="Search nodes" title="Filter by name, category or command"
        placeholder={k?'Search '+k+' nodes…':'Search all nodes…'} value={query} onChange={e=>search(e.target.value)}/>
      <IconButton title="Close node search" onClick={()=>close()}><X/></IconButton>
    </div>
    {menu.port&&<small>{menu.port.slot==null?'Insert after ':'Connect to '}{title(menu.port.node)}</small>}
    <div className="node-choices">
      {matches.map(({group,type})=><button key={type} title={'Add '+types[type].label+' · '+group}
        onClick={()=>choose(type)}><span>{types[type].label}</span><small>{group}</small><ArrowRight/></button>)}
      {!matches.length&&<small role="status">No matching nodes</small>}
    </div>
  </div>
}

function Overview({nodes,view,size,position,circuit}){
  if(nodes.length<2||size.w<490||size.h<265)return null
  const left=-view.x/view.z,top=-view.y/view.z,w=size.w/view.z,h=size.h/view.z
  const x=Math.min(left,...nodes.map(n=>n.x)),y=Math.min(top,...nodes.map(n=>n.y))
  const dx=Math.max(left+w,...nodes.map(n=>n.x+tileSize(n,circuit).w))-x,dy=Math.max(top+h,...nodes.map(n=>n.y+tileSize(n,circuit).h))-y
  const scale=Math.min(114/dx,56/dy)
  const x0=x-(128/scale-dx)/2,y0=y-(70/scale-dy)/2
  function jump(e){
    const box=e.currentTarget.getBoundingClientRect()
    const px=e.detail?(e.clientX-box.left)*128/box.width:64
    const py=e.detail?(e.clientY-box.top)*70/box.height:35
    position({x:size.w/2-(x0+px/scale)*view.z,y:size.h/2-(y0+py/scale)*view.z,z:view.z})
  }
  return <button className="node-overview" aria-label="Recenter canvas" title="Click the map to pan to that area" onClick={jump}>
    <svg viewBox="0 0 128 70" aria-hidden="true">
      {nodes.map(n=><rect key={n.id} x={(n.x-x0)*scale} y={(n.y-y0)*scale} width={tileSize(n,circuit).w*scale} height={tileSize(n,circuit).h*scale}
        rx={1} fill={'var(--'+(types[n.type].kind??'output')+')'}/>)}
      <rect x={(left-x0)*scale} y={(top-y0)*scale} width={w*scale} height={h*scale} rx={2}
        fill="var(--tint)" stroke="var(--music)"/>
    </svg>
  </button>
}

// Keep viewport coordinates outside the song. Only world positions and links
// belong in the graph, so fitting or panning never dirties a saved project.
export default function NodeStage({ref,nodes,selected,select,move,link,spawn,load,fail,remove,travel,edit,circuit,sounds,wave,inspect}){
  const pane=useRef(),drag=useRef(null),skipClick=useRef(false)
  const [menu,open]=useState(null),[connecting,connect]=useState(null),[line,draw]=useState(null)
  const [camera,position]=useState(null),[size,resize]=useState({w:0,h:0})
  const view=camera??fitNodes(nodes,size.w,size.h,circuit)
  const index=new Map(nodes.map(n=>[n.id,n]))
  const resolve=key=>{
    if(!key)return null
    const [id,s]=key.split('-'),node=index.get(+id)
    return node?{node,slot:s==='out'?null:+s}:null
  }
  const origin=resolve(connecting)
  const relative=e=>{
    const r=pane.current.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  const center={x:size.w/2,y:size.h/2}
  const zoom=factor=>position(zoomAt(view,center,factor))
  const fit=()=>position(null)
  function focusSelected(actual=false){
    const node=index.get(selected)
    if(!node)return zoom(1/view.z)
    if(!actual)return position(fitNodes([node],size.w,size.h,circuit))
    const {w,h}=tileSize(node,circuit)
    position({x:center.x-node.x-w/2,y:center.y-node.y-h/2,z:1})
  }
  function reveal(n){
    if(!n||!size.w)return
    const {x,y,z}=view
    const x1=x+n.x*z,y1=y+n.y*z
    const dx=Math.max(22-x1,0)-Math.max(x1+tileSize(n,circuit).w*z+22-size.w,0)
    const dy=Math.max(18-y1,0)-Math.max(y1+tileSize(n,circuit).h*z+55-size.h,0)
    if(dx||dy)position({x:x+dx,y:y+dy,z})
  }
  function closeMenu(focus=true){
    open(null);connect(null)
    if(focus)pane.current.focus({preventScroll:true})
  }
  function picker(point=center,port=null,quick=false,radial=false){
    const p=toWorld(view,point)
    open({left:Math.max(6,Math.min(point.x-40,size.w-310)),top:Math.max(6,Math.min(point.y-20,size.h-324)),
      radial,cx:Math.max(4,Math.min(point.x-112,size.w-228)),cy:Math.max(4,Math.min(point.y-112,size.h-228)),at:{x:p.x-width/2,y:p.y-height/2},port,quick})
  }
  useImperativeHandle(ref,()=>({
    search:()=>picker(center,null,true),
    fit:()=>{fit();closeMenu(false)},
    place:()=>toWorld(view,{x:32,y:32}),
    clear:()=>closeMenu(false),
    reveal
  }))
  useLayoutEffect(()=>{
    const el=pane.current
    const observer=new ResizeObserver(()=>resize({w:el.clientWidth,h:el.clientHeight}))
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    const el=pane.current
    const wheel=e=>{
      if(el.clientHeight<2||e.target.closest('.node-picker'))return
      e.preventDefault()
      const p=relative(e)
      if(e.shiftKey)position({...view,x:view.x-(e.deltaX||e.deltaY)})
      else position(zoomAt(view,p,Math.exp(Math.max(-.5,Math.min(.5,-e.deltaY*.0025)))))
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[view])
  useEffect(()=>{
    if(!menu)return
    const outside=e=>{if(!e.target.closest('.node-picker'))closeMenu(false)}
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[menu])
  function join(a,b){
    connect(null);draw(null)
    if(!canLink(a,b))return fail('Choose matching inputs and outputs on different nodes.')
    const [out,input]=a.slot==null?[a,b]:[b,a]
    link(input.node,input.slot,out.node.id)
  }
  function activate(port){
    if(skipClick.current)return
    if(origin&&portKey(port)===connecting)return connect(null)
    if(origin&&(origin.slot==null)!==(port.slot==null))return join(origin,port)
    connect(portKey(port));select(port.node.id);fail('')
  }
  function start(e){
    if(e.button!==0||drag.current||e.target.closest('.node-picker,.node-map-tools,.node-empty,.node-link-cancel,.node-overview,.node-inline,.node-more,.circuit-controls,.node-cut'))return
    skipClick.current=false
    const port=resolve(e.target.closest('[data-port]')?.dataset.port)
    const node=index.get(+e.target.closest('[data-node]')?.dataset.node)
    const target=e.target.closest('button')||pane.current
    drag.current={id:e.pointerId,port,node,x:e.clientX,y:e.clientY,view}
    target.setPointerCapture(e.pointerId)
    target.focus({preventScroll:true})
    if(!port){connect(null);if(node)select(node.id)}
  }
  function update(e){
    const g=drag.current
    if(!g||g.id!==e.pointerId)return
    const dx=e.clientX-g.x,dy=e.clientY-g.y
    if(!g.moved&&Math.hypot(dx,dy)<4)return
    g.moved=true;skipClick.current=true
    if(g.port){
      connect(portKey(g.port));draw(toWorld(view,relative(e)))
    }else if(g.node){
      position(g.view)
      move(g.node.id,nodePosition(g.node.x+dx/g.view.z,g.node.y+dy/g.view.z),true)
    }else position({...g.view,x:g.view.x+dx,y:g.view.y+dy})
  }
  function end(e){
    const g=drag.current
    if(!g||g.id!==e.pointerId)return
    drag.current=null;draw(null)
    if(!g.moved||!g.port)return
    connect(null)
    if(e.type!=='pointerup')return
    const target=document.elementFromPoint(e.clientX,e.clientY)
    if(!pane.current.contains(target))return
    const port=resolve(target.closest('[data-port]')?.dataset.port)
    if(port)return join(g.port,port)
    const tile=index.get(+target.closest('[data-node]')?.dataset.node)
    if(tile){
      const matches=g.port.slot==null?types[tile.type].inputs.map((_,slot)=>({node:tile,slot})).filter(p=>canLink(g.port,p)):
        types[tile.type].kind?[{node:tile}]:[]
      if(matches.length===1)return join(g.port,matches[0])
      return fail('Drop on a matching port to choose its input.')
    }
    if(!target.closest('.node-map-tools'))picker(relative(e),g.port,false,circuit)
  }
  function keys(e){
    skipClick.current=false
    if(e.target.closest('.node-inline,.circuit-controls'))return
    const key=e.key.toLowerCase()
    if(key==='escape'&&(menu||origin||line)){
      e.preventDefault();e.stopPropagation();drag.current=null;draw(null);closeMenu();return
    }
    if(e.target.closest('.node-picker'))return
    if(e.metaKey||e.ctrlKey){
      if(key==='z'){e.preventDefault();travel(!e.shiftKey)}
      return
    }
    if(key==='a'){e.preventDefault();picker(center,null,true)}
    if(key==='f'){e.preventDefault();fit()}
    if(key==='+'||key==='='){e.preventDefault();zoom(1.25)}
    if(key==='-'){e.preventDefault();zoom(.8)}
    if(key==='0'){e.preventDefault();focusSelected(true)}
    if((key==='delete'||key==='backspace')&&index.has(selected)){e.preventDefault();remove()}
    if(e.target===pane.current&&e.key.startsWith('Arrow')){
      e.preventDefault()
      const f=e.shiftKey?140:48
      position({...view,x:view.x+(key==='arrowright'?-f:key==='arrowleft'?f:0),y:view.y+(key==='arrowdown'?-f:key==='arrowup'?f:0)})
    }
  }
  return <div className="node-viewport" ref={pane} role="region" aria-label="Node canvas" tabIndex={0}
    aria-describedby="node-instructions" title="Drag the background to pan. Scroll to zoom. Right-click or press A to add a node."
    style={{backgroundSize:Math.max(10,18*view.z)+'px '+Math.max(10,18*view.z)+'px',backgroundPosition:view.x+'px '+view.y+'px'}}
    onPointerDown={start} onPointerMove={update} onPointerUp={end} onPointerCancel={end}
    onLostPointerCapture={end} onKeyDown={keys}
    onFocus={e=>{if(!drag.current&&e.target.matches(':focus-visible'))reveal(index.get(+e.target.closest('[data-node]')?.dataset.node))}}
    onContextMenu={e=>{
      if(e.target.closest('button,.node-picker,.circuit-controls'))return
      e.preventDefault();picker(relative(e),null,false,true)
    }}>
    <span className="node-announcement" role="status">{origin?
      'Selected '+signalKind(origin)+' '+(origin.slot==null?'output':'input')+'. Choose a matching port or press Escape to cancel.':
      nodes.length+' nodes · '+nodes.reduce((count,n)=>count+n.inputs.filter(Boolean).length,0)+' connections'}</span>
    <div className="node-world" style={{transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.z+')'}}>
      <svg aria-hidden="true">{nodes.map(n=>n.inputs.map((id,i)=>{
        const a=index.get(id)
        if(!a)return null
        const d=wire(anchor({node:a},circuit),anchor({node:n,slot:i},circuit),circuit)
        return <g key={n.id+'-'+i}>
          <path className={types[a.type].kind} d={d}/>
          <path className="node-cut" d={d} onClick={()=>link(n,i,null)}>
            <title>{'Disconnect '+title(a)+' from '+title(n)}</title>
          </path>
        </g>
      }))}
      {line&&origin&&<path className={'node-pending '+signalKind(origin)}
        d={origin.slot==null?wire(anchor(origin,circuit),line):wire(line,anchor(origin,circuit))}/>}</svg>
      {nodes.map(node=><Tile key={node.id} {...{node,activate,select,move,edit,circuit,sounds,wave,inspect}} selected={selected===node.id} connecting={origin}/>)}
    </div>
    {!nodes.length&&<div className="node-empty">
      <Cable/><strong>Build a new pattern</strong>
      <button className="secondary" title="Load a playable four-node lesson" onClick={()=>load(0)}>Start with Glass steps</button>
      <button className="secondary" title="Find an instrument, effect or visual node" onClick={()=>picker(center)}><Search/>Find a node</button>
    </div>}
    <div className="node-map-tools">
      <IconButton title="Zoom out (−)" disabled={view.z<=minZoom} onClick={()=>zoom(.8)}><Minus/></IconButton>
      <button title="Center selection at actual size (0)" aria-label="Actual size" onClick={()=>focusSelected(true)}>{Math.round(view.z*100)}%</button>
      <IconButton title="Zoom in (+)" disabled={view.z>=maxZoom} onClick={()=>zoom(1.25)}><Plus/></IconButton>
      <IconButton title="Focus selected node" disabled={!index.has(selected)} onClick={()=>focusSelected()}><Focus/></IconButton>
      <IconButton title="Fit nodes (F)" onClick={fit}><Maximize/></IconButton>
    </div>
    {!origin&&<Overview {...{nodes,view,size,position,circuit}}/>}
    {origin&&<button className="node-link-cancel" title="Cancel connection (Esc)" onClick={()=>connect(null)}>
      <X size={15}/> {signalKind(origin)} {origin.slot==null?'output':'input'}</button>}
    {menu&&<NodePicker {...{nodes,menu}} close={closeMenu} choose={type=>{
      const current=menu;closeMenu()
      spawn(type,current)
    }}/>}
  </div>
}
