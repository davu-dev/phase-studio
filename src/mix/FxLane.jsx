import React, { useEffect, useState } from 'react'
import { Modal } from '../ui.jsx'
import { uid } from '../project.js'
import { ticksPerBeat } from '../studio/time.js'
import { fxParameters, mixParameters, validateFx, valueAt } from './automation.js'
import { getTick, writeMix } from '../engine.js'
import { Range } from '../ui.jsx'

function Lane({ lane, parameter, track, save, close, playing }) {
  const continuous=Object.hasOwn(mixParameters,parameter)
  const [writing,arm]=useState(false)
  useEffect(()=>{
    if(writing) return ()=>writeMix(track.id,parameter,null)
  },[writing,track.id,parameter])
  const [label,min,max,initial] = fxParameters[parameter]
  const base=({mixPan:track.pan,mixReverb:track.reverbSend,mixDelay:track.delaySend})[parameter]??initial
  const [points,set] = useState(lane?.points ?? [{tick:0,value:base,curve:'hold'}])
  const [active,select] = useState(0)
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
  const end = Math.max(4*ticksPerBeat, ...points.map(p=>p.tick || 0))
  const x = p => 10 + (p.tick || 0) * 380/end
  const y = p => 110 - Math.max(0,Math.min(1,((p.value || 0)-min)/(max-min))) * 100
  function change(values) {
    set(points.map((p,i) => i === active ? {...p,...values} : p))
    fail('')
  }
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
  const path = points.map((p,i) => (i ? (p.curve==='hold' ? 'H'+x(p)+' V' : 'L'+x(p)+' ') : 'M'+x(p)+' ') + y(p)).join(' ')
  return <>
    <svg className="fx-curve" viewBox="0 0 400 120" preserveAspectRatio="none" aria-label={label+' automation'}
      onClick={e=>{
        const rect = e.currentTarget.getBoundingClientRect()
        const t = Math.max(0,Math.min(1,((e.clientX-rect.left)/rect.width*400-10)/380))
        const ratio = Math.max(0,Math.min(1,(110-(e.clientY-rect.top)/rect.height*120)/100))
        add(Math.round(t*end/(ticksPerBeat/4))*(ticksPerBeat/4), +(min+(max-min)*ratio).toFixed(3))
      }}>
      {[0,1,2,3,4].map(i=><path key={i} d={'M'+(10+i*95)+' 10v100 M10 '+(10+i*25)+'h380'} stroke="#393b41"/>)}
      <path d={path+' H390'} stroke="currentColor" strokeWidth="2" fill="none"/>
      {points.map((p,i)=><circle key={i} cx={x(p)} cy={y(p)} r={i===active?6:4}
        fill={i===active?'white':'currentColor'} onClick={e=>{e.stopPropagation(); select(i)}}/>)}
    </svg>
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
    <p>Click the curve to add a point. Beat 0 starts the song. {continuous?'Start playback before opening to record fader moves. Apply and press Update to play the lane.':'Each Strudel note uses the value at its onset. Use Update to hear edits during playback.'}</p>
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
