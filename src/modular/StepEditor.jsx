import React,{useEffect,useState} from 'react'
import {ChevronDown,ChevronRight,Grid3X3,Minus,Plus} from 'lucide-react'
import {IconButton} from '../ui.jsx'
import {readSteps,toggleStep,writeSteps} from './steps.js'

export default function StepEditor({node,onChange}){
  const [open,toggle]=useState(true)
  const [cursor,point]=useState(0)
  const [previousRows,rememberRows]=useState()
  const data=readSteps(node,previousRows)
  // Removing the last low note must not shift all the pad rows up an octave.
  useEffect(()=>{if(data&&node.type==='note')rememberRows(data.rows)},[data?.rows,node.type])
  if(!data)return null
  const {rows,steps}=data
  const n=steps.length
  function navigate(e){
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-n,ArrowDown:n}[e.key]
    if(!delta)return
    e.preventDefault()
    const cells=e.currentTarget.querySelectorAll('button')
    const next=Math.min(cells.length-1,Math.max(0,[...cells].indexOf(e.target)+delta))
    cells[next].focus()
  }
  return <div className="node-steps">
    <div>
      <button aria-expanded={open} title="Show or hide the pattern grid" onClick={()=>toggle(!open)}>
        {open?<ChevronDown/>:<ChevronRight/>}<Grid3X3/>{n} steps
      </button>
      <IconButton title="Halve steps when alternate columns are empty" disabled={n===4||steps.some((s,i)=>i%2&&s.length)}
        onClick={()=>onChange(writeSteps(steps.filter((s,i)=>!(i%2))))}><Minus/></IconButton>
      <IconButton title="Double steps by inserting rests" disabled={n===16}
        onClick={()=>onChange(writeSteps(steps.flatMap(s=>[s,[]])))}><Plus/></IconButton>
    </div>
    {open&&<div className="node-step-scroll">
      <div className="node-step-grid" role="group" aria-label="Pattern steps. Use the arrow keys to move between steps." onKeyDown={navigate} style={{gridTemplateColumns:'30px repeat('+n+',minmax(24px,1fr))'}}>
        {rows.map((name,row)=><React.Fragment key={name}><span>{name}</span>
          {steps.map((s,i)=><button key={i} tabIndex={row*n+i===Math.min(cursor,n*rows.length-1)?0:-1}
            onFocus={()=>point(row*n+i)} aria-label={name+' step '+(i+1)}
            title={'Toggle '+name+' on step '+(i+1)} aria-pressed={s.includes(name)}
            onClick={()=>onChange(writeSteps(toggleStep(steps,i,name)))}/>)}
        </React.Fragment>)}
      </div>
    </div>}
  </div>
}
