import React, { useEffect, useRef, useState } from 'react'
import { getActiveEvents, mixPeak } from '../engine.js'
import { mixLevel, uid } from '../project.js'
import { FxLane } from './FxLane.jsx'
import { Range } from '../ui.jsx'
import './mixer.css'

function Peak({id,playing}) {
  const ref=useRef()
  useEffect(()=>{
    const el=ref.current
    let clip=0
    function read(){
      const peak=playing?mixPeak(id):0
      if(peak>=1) clip=Date.now()+1250
      const db=20*Math.log10(peak)
      el.style.setProperty('--peak',Math.min(100,Math.max(0,(db+48)/48*100))+'%')
      el.classList.toggle('over',clip>Date.now())
      el.title=(clip>Date.now()?'Clipping · ':'')+(peak?db.toFixed(1):'−∞')+' dBFS'
    }
    read()
    if(!playing) return
    const timer=setInterval(read,50)
    return ()=>clearInterval(timer)
  },[playing,id])
  return <div ref={ref} className="mix-peak" aria-label="Signal peak"/>
}

function Strip({row,change}) {
  const setting=(key,label,base,min,max,step=0.01,suffix='%')=>{
    const value=row[key]??base
    return <label>{label}<small>{suffix==='%'?Math.round(value*100):value}{suffix}</small>
      <Range title={row.name+' '+label.toLowerCase()} value={value} min={min} max={max} step={step}
        onChange={n=>change({[key]:n})}/></label>
  }
  const eq=<>{setting('eqHz','EQ frequency',1200,40,16000,10,' Hz')}{setting('eqGain','EQ gain',0,-18,18,.5,' dB')}</>
  const comp=setting('compression','Compression',0,0,1)
  return <>
    {setting('trim','Input trim',0,-24,24,.5,' dB')}
    {setting('pan','Pan',0,-1,1)}
    {setting('width','Stereo width',1,0,2)}
    <label>Insert order<select value={row.compressFirst?'comp':'eq'} onChange={e=>change({compressFirst:e.target.value==='comp'})}>
      <option value="eq">EQ → Compressor</option><option value="comp">Compressor → EQ</option>
    </select></label>
    {row.compressFirst?comp:eq}{row.compressFirst?eq:comp}
    <button className="secondary" aria-pressed={!!row.vocal} onClick={()=>change(row.vocal?
      {vocal:false,deEss:0}:{vocal:true,deEss:.45})}>{row.vocal?'Disable vocal channel':'Vocal channel'}</button>
    {row.vocal && setting('deEss','De-esser',0,0,1)}
  </>
}

function Routing({ track, files, onMix, lanes, saveLane, song, freeze, playing }) {
  const panel = useRef(null)
  useEffect(() => {
    panel.current.scrollIntoView({ block:'nearest' })
  }, [])
  const sources = files.filter(f => f.id !== track.id)
  const buses = new Map(files.map(f => [f.id, f.busFrom]))
  function wouldFeedBack(id) {
    for (let from = id; from != null; from = buses.get(from)) {
      if (from === track.id) return true
    }
    return false
  }
  function level(field, label, fallback = 0, disabled = false) {
    const value = track[field] ?? fallback
    return <label>
      {label} <small>{Math.round(value * 100)}%</small>
      <Range title={track.name + ' ' + label.toLowerCase()} value={value} disabled={disabled}
        onChange={next => onMix(track, { [field]:next })} />
    </label>
  }
  function source(field, label) {
    const bus = field === 'busFrom'
    const selected = track[field] ?? ''
    return <label>
      {label}
      <select aria-label={track.name + ' ' + label.toLowerCase()}
        title={bus ? 'Receive .bus(n) from another track in matching s("bus:n") voices'
          : 'Lower this track while the selected track is audible'}
        value={selected} onChange={e => onMix(track, { [field]:e.target.value || null })}>
        <option value="">{bus ? 'Local only' : 'Off'}</option>
        {selected && !buses.has(selected) && <option value={selected}>Arrange only</option>}
        {sources.map(f => <option key={f.id} value={f.id} disabled={bus && wouldFeedBack(f.id)}>{f.name}</option>)}
      </select>
    </label>
  }
  return (
    <div className="mix-routing" ref={panel} role="group" aria-label={track.name + ' routing'}>
      {level('reverbSend', 'Reverb send')}
      {level('delaySend', 'Delay send')}
      {source('duckFrom', 'Duck from')}
      {level('duckDepth', 'Duck depth', .7, !buses.has(track.duckFrom))}
      <label>Ducking mode<select value={track.duckMode??'audio'} onChange={e=>onMix(track,{duckMode:e.target.value})}>
        <option value="audio">Audio envelope</option><option value="trigger">Note trigger</option>
      </select></label>
      {source('busFrom', 'Receive buses from')}
      <label>Output<select aria-label="Output" value={track.outputId} onChange={e=>saveLane({type:'route',targetId:track.id,payload:{outputId:e.target.value}})}>
        <option value="master">Master</option>
        {song.buses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
      </select></label>
      <Strip row={track} change={changes=>onMix(track,changes)}/>
      <FxLane track={track} lanes={lanes} save={saveLane} playing={playing} />
      {song.mode==='arrange' && (song.clips.some(c=>c.trackId===track.id&&c.frozenPrint)?
        <button className="secondary" onClick={()=>saveLane({type:'thaw',targetId:track.id})}>Restore track</button>:
        <button className="secondary" disabled={!song.clips.some(c=>c.trackId===track.id&&!c.muted)} onClick={()=>freeze(track)}>Freeze track</button>)}
    </div>
  )
}

export default function Mixer({ files, onMix, playing, lanes = [], saveLane, song, freeze }) {
  const [expanded, setExpanded] = useState(null)
  const [name,setName]=useState('')
  const container = useRef(null)
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      const events = getActiveEvents()
      for (const el of container.current.querySelectorAll('[data-track]')) {
        el.classList.toggle(
          'lit',
          events.some((event) => event.trackId === el.dataset.track),
        )
      }
    }, 50)
    return () => clearInterval(timer)
  }, [playing])
  return (
    <div className="mixer" ref={container} aria-label="Mixer" role="region">
      {!files.length && <p className="console-empty">Add a pattern or place audio on the timeline to start mixing.</p>}
      {files.map((f) => (
        <div key={f.id} style={{ '--track': f.color }}>
          <div className="channel mixer-strip">
            <span title={f.name}>
              <i data-track={f.id} className={playing && mixLevel(f, files) ? '' : 'off'} />
              <b>{f.name.replace(/\.strudel$/i, '') || f.name}</b>
            </span>
            <button
              title={'Mute ' + f.name} aria-label={'Mute ' + f.name}
              aria-pressed={f.muted}
              onClick={() => onMix(f, { muted: !f.muted, solo: false })}
            >
              M
            </button>
            <button
              title={'Solo ' + f.name} aria-label={'Solo ' + f.name}
              aria-pressed={f.solo}
              onClick={() => onMix(f, { solo: !f.solo, muted: false })}
            >
              S
            </button>
            <button
              title={'Sends and routing for ' + f.name}
              aria-label={'Sends and routing for ' + f.name}
              className={f.reverbSend || f.delaySend || f.duckFrom || f.busFrom ? 'routed' : ''}
              aria-expanded={expanded === f.id}
              onClick={() => setExpanded(expanded === f.id ? null : f.id)}
            >
              FX
            </button>
            <Range title={f.name + ' level'} value={f.volume} onChange={(volume) => onMix(f, { volume })} />
            <Peak id={f.id} playing={playing}/>
            <small>{Math.round(f.volume * 100)}%</small>
          </div>
          {expanded === f.id && <Routing track={f} files={files} onMix={onMix} lanes={lanes} saveLane={saveLane} {...{song,freeze,playing}} />}
        </div>
      ))}
      {[...song.buses,{name:'Master',...song.master}].map(row=>{
        const change=payload=>saveLane({type:'outputMix',targetId:row.id,payload})
        return <div className="mix-output" key={row.id}>
          <div className="mixer-strip">
            <span><b>{row.name}</b></span>
            <button aria-label={'Mute '+row.name} aria-pressed={!!row.muted} onClick={()=>change({muted:!row.muted})}>M</button>
            <button aria-label={row.name+' processing'} aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)}>FX</button>
            <Range title={row.name+' level'} value={row.volume??1} onChange={volume=>change({volume})}/>
            <Peak id={row.id} playing={playing}/>
            <small>{Math.round((row.volume??1)*100)}%</small>
          </div>
          {expanded===row.id && <div className="mix-routing"><Strip {...{row,change}}/>
            {row.id!=='master'&&<button className="secondary" onClick={()=>saveLane({type:'removeGroup',targetId:row.id})}>Dissolve group</button>}
          </div>}
        </div>
      })}
      <form className="mix-group" onSubmit={e=>{
        e.preventDefault()
        saveLane({type:'createGroup',targetId:song.id,payload:{id:uid(),name:name.trim()}})
        setName('')
      }}>
        <input aria-label="Group name" placeholder="Group name" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/>
        <button className="secondary" disabled={!name.trim()||/^[.]+$|[<>:"/\\|?*]/.test(name)}>Add group</button>
      </form>
    </div>
  )
}
