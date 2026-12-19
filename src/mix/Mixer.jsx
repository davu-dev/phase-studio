import { AudioLines, CodeXml, Grid3X3, Piano, SlidersHorizontal, Spline, Workflow, ChevronDown, ChevronUp } from 'lucide-react'
import { returns } from './returns.js'
import React, { useEffect, useRef, useState } from 'react'
import { getActiveEvents, mixPeak } from '../engine.js'
import { mixLevel, uid } from '../project.js'
import { FxLane } from './FxLane.jsx'
import { Range } from '../ui.jsx'
import './mixer.css'

function Peak({id,playing,side}) {
  const ref=useRef()
  useEffect(()=>{
    const el=ref.current
    let clip=0
    const meter=side==null?id:{id,side}
    function read(){
      const peak=playing?mixPeak(meter):0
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
  },[playing,id,side])
  return <div ref={ref} className="mix-peak" aria-label={side==null?'Signal peak':side?'Right peak':'Left peak'}/>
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

export function Routing({ track, files, onMix, lanes, saveLane, song, freeze, playing }) {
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

// The strip and inspector both update the same mix rows. Convert the display
// fader from dB at this boundary so the engine still receives linear gain.
function ConsoleStrip({row,track,change,playing,audible,selected,open,buses,saveLane,song,select,processing}) {
  const source=track&&song.patterns.find(p=>p.homeTrackId===row.id)
  const instrument=source?.phrase?.events[0]?.sound
  const sound=instrument&&song.patches.find(p=>p.slug===instrument)
  const Icon=!track?SlidersHorizontal:!source?AudioLines:source.modular?Workflow:
    source.kind==='drums'?Grid3X3:source.kind==='notes'?Piano:CodeXml
  const master=row.id==='master'
  const description=master?'Stereo out':row.field?'Shared return':!track?'Group':
    !source?'Audio':source.modular?'Nodes':source.kind==='drums'?'Drum kit':sound?.name??instrument??'Strudel'
  const name=row.name.replace(/\.strudel$/i,'') || row.name
  const volume=row.volume??1
  const level=volume?20*Math.log10(volume):-Infinity
  const text=volume?level.toFixed(1)+' dB':'−∞ dB'
  function quick(key,label,title,base=0,min=0,max=1) {
    const value=row[key]??base
    const trim=key==='trim'
    return <label className="console-quick" title={title+' · double-click to reset'}>
      {label}
      <Range title={row.name+' quick '+title.toLowerCase()} min={min} max={max} step={trim ? .5 : .01}
        value={value} onChange={v=>change({[key]:v})} onDoubleClick={()=>change({[key]:base})}/>
      <small>{trim?value:Math.round(value*100)}</small>
    </label>
  }
  const effect=(label,key,target)=><button className="strip-effect" data-active={!!row[key]}
    title={'Edit '+label+' for '+row.name} onClick={()=>open(target)}>{label}</button>
  const eq=effect('EQ','eqGain','eq gain'),comp=effect('Compressor','compression','compression')
  const routing=track?'Sends and routing for '+row.name:row.name+' processing'
  return <div className={'console-strip'+(track?' channel':'')+(master?' master-fader':'')}
    data-selected={selected} style={{'--track':row.color??(master?'#91dfcf':'#bdb4e9')}}>
    <button className="strip-name" aria-label={track?'Select '+row.name:routing}
      title={track?'Select '+row.name+' and show its devices':routing}
      onClick={()=>track?select():open()}>
      <i data-track={track?row.id:undefined} className={audible?'':'off'}><Icon size={13}/></i><strong>{name}</strong>
    </button>
    <div className="strip-info" title={description}>{description}</div>
    <div className="strip-inserts">
      {row.compressFirst?comp:eq}{row.compressFirst?eq:comp}
    </div>
    <div className="strip-knobs">
      {track?quick('reverbSend','A','Reverb send'):quick('trim','In','Input trim',0,-24,24)}
      {track?quick('delaySend','B','Delay send'):quick('width','W','Stereo width',1,0,2)}
      {quick('pan','Pan','Pan',0,-1)}
    </div>
    <div className="strip-switches">
      <button title={'Mute '+row.name} aria-label={'Mute '+row.name} aria-pressed={!!row.muted}
        onClick={()=>change({muted:!row.muted,...(track&&{solo:false})})}>M</button>
      {track&&<button title={'Solo '+row.name} aria-label={'Solo '+row.name} aria-pressed={row.solo}
        onClick={()=>change({solo:!row.solo,muted:false})}>S</button>}
      <button title={track?routing:'Open '+routing} aria-expanded={processing} onClick={()=>open()}>FX</button>
    </div>
    <div className="strip-fader">
      <div aria-hidden="true">{[0,-12,-24,-36,-48].map(n=><small key={n}>{n}</small>)}</div>
      <input type="range" className="console-level" orient="vertical" aria-orientation="vertical"
        min="-49" max="0" step=".1" value={Math.max(-49,level)} aria-valuetext={text}
        aria-label={row.name+' level'} title={row.name+' · '+text+' · double-click for unity gain'}
        onDoubleClick={()=>change({volume:1})} onChange={e=>change({volume:+e.target.value===-49?0:10**(+e.target.value/20)})}/>
      <Peak id={row.id} playing={playing} side={0}/>
      <Peak id={row.id} playing={playing} side={1}/>
    </div>
    <output className="strip-db">{text}</output>
    {track?<select className="strip-destination" title={'Route '+row.name+' to a group or the master output'}
      aria-label={row.name+' destination'} value={row.outputId}
      onChange={e=>saveLane({type:'route',targetId:row.id,payload:{outputId:e.target.value}})}>
      <option value="master">Master</option>
      {buses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
    </select>:<span className="strip-destination">{master?'Stereo out':'Master'}</span>}
  </div>
}

export default function Mixer({ files, onMix, playing, lanes = [], saveLane, song, freeze, expandedView=false, target, onSelectTrack, renderDevice, onShowAutomation }) {
  const [expanded, setExpanded] = useState(null)
  const [rack,showRack]=useState(true)
  const [picked,pick]=useState(null)
  const [name,setName]=useState('')
  const container = useRef(null)
  const details = useRef(null)
  function openStrip(id,field){
    showRack(true)
    setExpanded(id===expanded&&!field?null:id)
    if(field) requestAnimationFrame(()=>{
      const target=[...(details.current?.querySelectorAll('input')??[])].find(n=>n.getAttribute('aria-label')?.endsWith(' '+field))
      target?.focus()
    })
  }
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
  const groupForm=<form className="mix-group" onSubmit={e=>{
        e.preventDefault()
        saveLane({type:'createGroup',targetId:song.id,payload:{id:uid(),name:name.trim()}})
        setName('')
      }}>
        <input aria-label="Group name" placeholder="Group name" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/>
        <button className="secondary" disabled={!name.trim()||/^[.]+$|[<>:"/\\|?*]/.test(name)}>Add group</button>
      </form>
  const outputs=[...song.buses,{name:'Master',...song.master}]
  if(expandedView){
    const wet=returns.map(r=>({...song.master[r.field],...r}))
    const output=[...outputs,...wet].find(row=>row.id===expanded)
    const track=files.find(f=>f.id===expanded)
    const selected=files.find(f=>f.id===(onSelectTrack?target:picked??target))??files[0]
    const change=(row,payload)=>saveLane(row.field
      ? {type:'outputMix',targetId:'master',payload:{[row.field]:{...song.master[row.field],...payload}}}
      : {type:'outputMix',targetId:row.id,payload})
    function select(id) {
      setExpanded(null)
      pick(id)
      showRack(true)
      onSelectTrack?.(id)
    }
    const panel=track??output
    const device=!panel&&rack&&selected&&renderDevice?.(selected.id)
    return <div className="mixer desk-view" ref={container} aria-label="Mixer" role="region">
      <div className="desk-bar">
        <b>Mixer</b><span>{files.length} {files.length===1?'track':'tracks'}</span>
        <span>{song.buses.length} {song.buses.length===1?'group':'groups'} · 2 returns</span>
        {groupForm}
        {renderDevice&&selected&&<button aria-pressed={!!device} title="Show or hide the selected track’s device chain"
          onClick={()=>{setExpanded(null);showRack(!device)}}><SlidersHorizontal/>Device chain{device?<ChevronDown/>:<ChevronUp/>}</button>}
        {onShowAutomation&&selected&&<button title={'Edit automation for '+selected.name}
          onClick={()=>onShowAutomation(selected.id)}><Spline/>Automation</button>}
      </div>
      <div className="desk-bank">
        {files.map(row=><ConsoleStrip key={row.id} {...{row,playing,saveLane,song}} track buses={song.buses}
          selected={panel?track===row:selected===row} processing={track===row} select={()=>select(row.id)}
          audible={playing&&mixLevel(row,files)} change={fields=>onMix(row,fields)}
          open={field=>{onSelectTrack?.(row.id);pick(row.id);openStrip(row.id,field)}}/>)}
        {[...song.buses,...wet,outputs.at(-1)].map(row=><ConsoleStrip key={row.field?'wet:'+row.field:'output:'+row.id}
          {...{row,playing,saveLane}} selected={output===row} processing={output===row}
          change={fields=>change(row,fields)} open={field=>openStrip(row.id,field)}/>)}
      </div>
      {panel&&<section className="desk-details" ref={details} style={{'--track':panel.color}}>
        <div><strong>{panel.name} · Processing</strong><button onClick={()=>setExpanded(null)}>Close</button></div>
        {track?<Routing key={track.id} {...{track,files,onMix,lanes,saveLane,song,freeze,playing}}/>:
          <div className="mix-routing"><Strip row={output} change={fields=>change(output,fields)}/>
            {!output.field&&output.id!=='master'&&<button className="secondary" onClick={()=>saveLane({type:'removeGroup',targetId:output.id})}>Dissolve group</button>}
          </div>}
      </section>}
      {device&&<div className="desk-devices">{device}</div>}
    </div>
  }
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
      {outputs.map(row=>{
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
      {groupForm}
    </div>
  )
}
