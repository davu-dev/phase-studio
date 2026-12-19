import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../ui.jsx'
import { uid } from '../project.js'
import { ticksPerBeat } from '../studio/time.js'
import { fxParameters, mixParameters, validateFx, valueAt } from './automation.js'
import { getTick, writeMix } from '../engine.js'
import { Range } from '../ui.jsx'

function Envelope({ points, active, select, add, move, end, label, min, max, timeline=false }) {
  const drag = useRef()
  const pad = timeline ? 0 : 5
  const scale = 400 - 2*pad
  const x = p => pad + (p.tick || 0)*scale/end
  const y = p => 110 - Math.max(0,Math.min(1,((p.value || 0)-min)/(max-min))) * 100
  const path = points.map((p,i) => (i ? (p.curve==='hold' ? 'H'+x(p)+' V' : 'L'+x(p)+' ') : 'M'+x(p)+' ') + y(p)).join(' ')+' H'+(400-pad)
  function position(e) {
    const rect=e.currentTarget.getBoundingClientRect()
    const t=Math.max(0,Math.min(1,((e.clientX-rect.left)/rect.width*400-pad)/scale))
    const ratio=Math.max(0,Math.min(1,(110-(e.clientY-rect.top)/rect.height*120)/100))
    const step=ticksPerBeat/4
    return [Math.round(t*end/step)*step,+(min+(max-min)*ratio).toFixed(3)]
  }
  return <svg className="fx-curve" viewBox="0 0 400 120" preserveAspectRatio="none"
    aria-label={(timeline?'Timeline ':'')+label+' automation'} data-tip="Click to add a point. Drag to adjust it, then choose Apply lane."
    onPointerDown={e=>{
      if(e.button!==0) return
      const i=e.target.dataset.point
      if(i==null) return add(...position(e))
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current=+i
      select(+i)
    }}
    onLostPointerCapture={()=>{drag.current=null}}
    onPointerMove={e=>{
      const i=drag.current
      if(i==null || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      const [tick,value]=position(e)
      move(i,{tick:i?Math.max(points[i-1].tick+1,Math.min((points[i+1]?.tick??end+1)-1,tick)):0,value})
    }}>
    {!timeline && Array.from({length:17},(_,i)=><path key={i}
      d={'M'+(pad+i*scale/16)+' 10v100'+(i%4?'':' M'+pad+' '+(10+i*6.25)+'h'+scale)}
      stroke="#314049" strokeOpacity={i%4?.45:1} vectorEffect="non-scaling-stroke"/>)}
    <path d={path+' V110 H'+pad+' Z'} fill="currentColor" opacity=".085"/>
    <path d={path} stroke="currentColor" strokeWidth="1.7" vectorEffect="non-scaling-stroke" fill="none"/>
    {points.map((p,i)=><circle key={i} cx={x(p)} cy={y(p)} r={timeline?1.6:2.5}
      data-point={i} stroke="transparent" strokeWidth="6" fill={i===active?'white':'currentColor'}/>)}
  </svg>
}

export function Lane({ lane, parameter, track, save, close, playing, duration=0, laneHost, picker }) {
  const continuous=Object.hasOwn(mixParameters,parameter)
  const [writing,arm]=useState(false)
  // A transport stop or pause ends the pass. Keep the editable points,
  // but never resume overwriting the channel without a new Record action.
  useEffect(()=>{ if (!playing) arm(false) },[playing])
  useEffect(()=>{
    if(writing) return ()=>writeMix(track.id,parameter,null)
  },[writing,track.id,parameter])
  const [label,min,max,initial] = fxParameters[parameter]
  const base=({mixPan:track.pan,mixReverb:track.reverbSend,mixDelay:track.delaySend})[parameter]??initial
  const [points,set] = useState(lane?.points ?? [{tick:0,value:base,curve:'hold'}])
  const [active,select] = useState(duration && points.length>1 ? 1 : 0)
  const [error,fail] = useState('')
  const point = points[active]
  function record(value) {
    if(!playing || !writing) return
    const tick=Math.max(0,Math.round(getTick()/30)*30)
    const next={tick,value,curve:tick?'linear':'hold'}
    const sorted=[...points.filter(p=>p.tick!==tick),next].sort((a,b)=>a.tick-b.tick)
    if(sorted.length>4096) return fail('This pass reached 4,096 points.')
    writeMix(track.id,parameter,value)
    set(sorted)
    select(sorted.indexOf(next))
  }
  const end = Math.max(duration,4*ticksPerBeat, ...points.map(p=>p.tick || 0))
  function move(index,values) {
    set(points.map((p,i) => i===index ? {...p,...values} : p))
    fail('')
  }
  const change = values => move(active,values)
  function add(tick, value) {
    const index = points.findIndex(p=>p.tick === tick)
    if (index >= 0) return select(index)
    const next = {tick,value,curve:'linear'}
    const sorted = [...points,next].sort((a,b)=>a.tick-b.tick)
    set(sorted)
    select(sorted.indexOf(next))
    fail('')
  }
  function apply(next) {
    try {
      if (next.length) validateFx(parameter,next)
      save({ type:'strudelFx', targetId:track.id, payload:{parameter,id:lane?.id ?? uid(),points:next} })
      close()
    } catch (e) { fail(e.message) }
  }
  const curve={points,active,select,add,move,end,label,min,max}
  return <>
    <Envelope {...curve}/>
    {laneHost && createPortal(<>
      <div className="rail-label">Automation{picker}</div>
      <Envelope {...curve} timeline end={Number(laneHost.dataset.span) || end}/>
    </>,laneHost)}
    <div className="fx-point">
      <label>Point<select value={active} onChange={e=>select(+e.target.value)}>
        {points.map((p,i)=><option key={i} value={i}>{i+1} of {points.length}</option>)}
      </select></label>
      <label>Beat<input type="number" min="0" step="any" disabled={!active} value={point.tick===''?'':+(point.tick/ticksPerBeat).toFixed(5)}
        onChange={e=>change({tick:e.target.value===''?'':Math.round(e.target.valueAsNumber*ticksPerBeat)})}/></label>
      <label>Value<input type="number" min={min} max={max} step="any" value={point.value}
        onChange={e=>change({value:e.target.value===''?'':e.target.valueAsNumber})}/></label>
      <label>Transition<select disabled={!active} value={point.curve} onChange={e=>change({curve:e.target.value})}>
        <option value="hold">Step</option><option value="linear">Linear</option>
      </select></label>
    </div>
    <div className="fx-actions">
      <button className="secondary" onClick={()=>add(points.at(-1).tick+ticksPerBeat, valueAt(points,end))}>Add point</button>
      <button className="secondary" disabled={!active} onClick={()=>{set(points.filter((_,i)=>i!==active));select(active-1)}}>Remove point</button>
    </div>
    {continuous&&<div className="fx-write">
      <button className="secondary" disabled={!playing} aria-pressed={writing} onClick={()=>arm(!writing)}>{writing?'End write':'Record moves'}</button>
      <Range title="Write automation" value={point.value||0} min={min} max={max} step={max>100?1:.01} disabled={!playing||!writing} onChange={record}/>
    </div>}
    <p>Click the curve to add a point. Beat 0 starts the song. {continuous?'Record moves during playback. Apply the lane and press Update to hear changes.':'Each Strudel note uses the value at its onset. Use Update to hear edits during playback.'}</p>
    {error && <p role="alert" className="failure">{error}</p>}
    <footer className="score-actions">
      {lane && <button className="secondary" onClick={()=>apply([])}>Clear lane</button>}
      <button className="primary" onClick={()=>apply(points)}>Apply lane</button>
    </footer>
  </>
}

export function FxLane({ track, lanes, save, playing }) {
  const existing = lanes.filter(l=>l.targetId===track.id && Object.hasOwn(fxParameters,l.parameter))
  const [parameter,choose] = useState(null)
  const close = () => choose(null)
  return <>
    <button className="secondary" onClick={()=>choose(existing[0]?.parameter ?? 'cutoff')}>Automate FX{existing.length ? ' · '+existing.length : ''}</button>
    {parameter && <Modal title="Strudel FX automation" width={500} onClose={close}>
      <label>{track.name}<select aria-label="Effect parameter" value={parameter} onChange={e=>choose(e.target.value)}>
        {Object.entries(fxParameters).map(([id,[name]])=><option value={id} key={id}>{name}{existing.some(l=>l.parameter===id)?' •':''}</option>)}
      </select></label>
      <Lane key={parameter} {...{parameter,track,save,close,playing}} lane={existing.find(l=>l.parameter===parameter)}/>
    </Modal>}
  </>
}
