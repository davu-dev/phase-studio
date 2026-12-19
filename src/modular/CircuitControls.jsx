import React,{useRef,useState} from 'react'
import {Eraser,Shuffle} from 'lucide-react'
import {keys,printPad,readPad,scaleNames,transposePad} from './circuit.js'
import {readSteps,toggleStep,writeSteps} from './steps.js'
import {types} from './graph.js'

function Pads({node,change}) {
  const preference=useRef()
  const [cursor,point]=useState(0)
  const drums=node.type==='s'
  const pad=drums?readSteps(node):readPad(node.params.value,preference.current)
  if (!pad) return <label>Mini-notation<textarea rows={8} value={node.params.value} onChange={e=>change(e.target.value)}/></label>
  const {steps,rows}=pad
  function apply(next,settings=pad) {
    preference.current=settings
    change(drums?writeSteps(next):printPad(next,settings.mode))
  }
  function select(label,field,options) {
    return <select aria-label={label} title={label} value={pad[field]} onChange={e=>{
      const settings={...pad,[field]:field==='octave'?+e.target.value:e.target.value}
      apply(transposePad(pad,settings),settings)
    }}>{options.map(v=><option key={v} value={v}>{field==='key'?v.toUpperCase():v}</option>)}</select>
  }
  return <>
    <div className="circuit-pads" role="group" aria-label="Pattern steps" style={{'--cols':steps.length}} onKeyDown={e=>{
      const delta={ArrowUp:-steps.length,ArrowDown:steps.length,ArrowLeft:-1,ArrowRight:1}[e.key]
      if(!delta)return
      e.preventDefault()
      const cells=e.currentTarget.querySelectorAll('button')
      cells[Math.max(0,Math.min(cells.length-1,cursor+delta))].focus()
    }}>
      {rows.map((name,row)=>steps.map((step,i)=><button key={name+i} aria-label={name+' step '+(i+1)}
        tabIndex={row*steps.length+i===Math.min(cursor,steps.length*rows.length-1)?0:-1}
        onFocus={()=>point(row*steps.length+i)}
        title={'Toggle '+name+' on step '+(i+1)} aria-pressed={step.includes(name)}
        onClick={()=>apply(toggleStep(steps,i,name))}>
        {(!i||step.includes(name))&&name}</button>))}
      {steps.map((_,i)=><span key={i}>{i+1}</span>)}
    </div>
    <div className="circuit-pad-tools">
      <select title="Pattern length. Shortening removes trailing steps. Undo restores them." aria-label="Pattern length"
        value={steps.length} onChange={e=>apply(Array.from({length:+e.target.value},(_,i)=>steps[i]??[]))}>
        {[4,8,16].map(n=><option key={n} value={n}>{n} steps</option>)}
      </select>
      {!drums&&<>
        {select('Play notes together or in sequence','mode',['Arp','Chord'])}
        {select('Root','key',keys)}
        {select('Scale','scale',scaleNames)}
        {select('Octave','octave',[0,1,2,3,4,5,6,7])}
      </>}
      <button title="Randomize pattern" onClick={()=>apply(steps.map(()=>[rows[Math.floor(Math.random()*rows.length)]]))}><Shuffle/></button>
      <button title="Clear pattern" onClick={()=>apply(steps.map(()=>[]))}><Eraser/></button>
    </div>
  </>
}

function Sound({value,change,sounds}) {
  const shapes={triangle:'0,27 20,5 60,49 100,5 140,49 160,27',square:'0,49 0,5 40,5 40,49 80,49 80,5 120,5 120,49 160,49',
    sawtooth:'0,49 80,5 80,49 160,5 160,49', sine:Array.from({length:161},(_,i)=>i+','+(27-22*Math.sin(i*Math.PI/40))).join(' ')}
  return <>
    <svg className="circuit-wave" viewBox="0 0 160 54" aria-label="Oscillator shape">
      {Object.hasOwn(shapes,value)?<polyline points={shapes[value]}/>:<text x="80" y="30" textAnchor="middle">Instrument</text>}
    </svg>
    <select title="Choose a voice or edit its name in the inspector" aria-label="Choose voice" value={value}
      onChange={e=>change(e.target.value)}>
      {[...new Set([...Object.keys(shapes),'piano','pluck','bass','pad','bell',...sounds.map(s=>s.slug),value])].map(s=><option key={s}>{s}</option>)}
    </select>
  </>
}

export default function CircuitControls({node,edit,sounds,wave,select,inspect}) {
  const {type,params}=node,def=types[type]
  const set=value=>edit('value',value,false,node)
  const fields=Object.entries(def.fields).filter(([,s])=>typeof s.value==='number')
  let body
  if(type==='note'||type==='s')body=<Pads node={node} change={set}/>
  else if(type==='voice')body=<Sound value={params.value} change={set} sounds={sounds}/>
  else if(type==='play')body=<>
    <svg className="circuit-wave" viewBox="0 0 160 54" aria-label="Audition waveform">
      <path d={wave?.path??'M0 27 H160'}/>
      {wave&&<line x1="0" x2="0" y1="0" y2="54" style={{animationDuration:wave.seconds+'s'}}/>}
    </svg><small>{wave?'Rendered audition':'Pattern out · Audition to preview'}</small>
  </>
  else if(fields.length)body=<div className="circuit-dials">{fields.map(([key,s])=>{
    const value=params[key],fraction=(value-s.min)/(s.max-s.min)
    return <label key={key} title={s.label+' · drag horizontally or use arrow keys · double-click to reset'}>
      <span style={{'--angle':fraction*270+'deg'}}>
        <input type="range" aria-label={'Quick adjust '+def.label+' · '+node.id} min={s.min} max={s.max} step={s.step} value={value}
          onChange={e=>edit(key,+e.target.value,true,node)} onDoubleClick={()=>edit(key,s.value,false,node)}/>
      </span>
      {s.label}<output>{value}</output>
    </label>
  })}</div>
  else body=<button className="circuit-detail" onClick={()=>{select(node.id);inspect(true)}}>{Object.values(params).join(' · ')||def.label}</button>
  return <div className="circuit-controls" onPointerDown={()=>select(node.id)}>{body}</div>
}
