import React, { useState } from 'react'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, AudioLines, Piano, Plus, Power, SlidersHorizontal, X } from 'lucide-react'
import { MenuButton, Range } from '../ui'
import { Routing } from '../mix/Mixer'
import { baseName } from '../project'
import { voices } from '../strudel/instruments'

const devices = {
  eqGain:['EQ','Gain',2.5,'#84bfff'],
  compression:['Compressor','Amount',.26,'#ffcf72'],
  deEss:['De-esser','Depth',.45,'#efa4b7'],
  reverbSend:['Reverb send','Send',.25,'#99d7e8'],
  delaySend:['Delay send','Send',.18,'#bda8f4'],
}

// Schematic response of the channel EQ, compressor transfer, and send envelopes.
function response(field, value, hz) {
  const y = x => {
    if (field==='eqGain') {
      const ratio = 20*1000**x / hz
      return 21 - value / (1+(ratio-1/ratio)**2)
    }
    if (field==='compression') {
      const over = Math.max(0,x-(1-value))
      return 38-34*(x-.75*over)
    }
    if (field==='deEss') return 9+value*30*Math.exp(-((x-.84)**2)/.008)
    const amp = 34*value*Math.exp(-x*3)
    return 38-amp*(field==='delaySend' ? Math.max(0,1-(x*6%1)*5) : 1)
  }
  return Array.from({length:161},(_,x)=>(x?'L':'M')+x+' '+y(x/160).toFixed(2)).join(' ')
}

function Signal({ asset, readAsset, Wave, pattern }) {
  if (asset) return <div className="device-plot"><Wave {...{asset,readAsset}}/></div>
  const phrase = pattern?.phrase
  const notes = phrase?.events.slice(0,256) ?? []
  const pitches = notes.map(n=>n.midi ?? phrase.kit?.indexOf(n.sound) ?? 0)
  const lo = Math.min(...pitches), span = Math.max(1,Math.max(...pitches)-lo)
  return <div className="device-plot">
    {notes.length ? <svg viewBox="0 0 160 42" preserveAspectRatio="none" aria-label="Pattern preview">
      {notes.map((n,i)=><rect key={i} x={160*n.tick/phrase.length} y={37-(pitches[i]-lo)*34/span}
        width={Math.max(1,160*n.duration/phrase.length)} height="2.5" fill="currentColor"/>)}
    </svg> : <code>{pattern?.source?.slice(0,55) || 'Audio input'}</code>}
  </div>
}

export default function DeviceChain(props) {
  const { track, song, onMix, onShowAutomation, clip, readAsset, Wave, editRecording, openInstrument, browseSound, picker } = props
  const [routing,showRouting] = useState(false)
  // Bypass remembers a nonzero setting. A removed device instead uses
  // null, so revisiting a channel does not reopen an empty insert.
  const remember = track.deviceState ?? {}
  const source = clip?.trackId===track.id ? clip : song.clips.find(c=>c.trackId===track.id)
  const asset = song.assets.find(a=>a.id===source?.assetId)
  const pattern = song.patterns.find(p=>p.id===source?.patternId) ?? song.patterns.find(p=>p.homeTrackId===track.id)
  const slug = pattern?.phrase?.events[0]?.sound
  const builtIn = voices.has(slug) && !song.patches.some(p => p.slug === slug) && !song.instruments.some(p => p.slug === slug)
  const change = updates=>onMix(track,updates)
  const inserts = track.compressFirst ? ['compression','eqGain'] : ['eqGain','compression']
  const enabled = key => (!!track[key] || remember[key] !== null && (inserts.includes(key) || key in remember || (key==='deEss' && track.vocal)))
  const list = ['deEss',...inserts,'reverbSend','delaySend']
  function setValue(key,value,remove=false) {
    const updates = {[key]:value}
    if (key==='deEss') updates.vocal = !remove
    if (remove || (!value && track[key])) {
      updates.deviceState = {...remember, [key]:remove ? null : track[key]}
    }
    change(updates)
  }
  function bypass(key,remove) {
    setValue(key,remove || track[key] ? 0 : remember[key] ?? devices[key][2],remove)
  }
  function slider(key,label,value,min,max,step,unit) {
    return <label>{label}<Range title={track.name+' device '+(label==='Send'?devices[key][0]:label).toLowerCase()} {...{value,min,max,step}}
      onChange={v=>setValue(key,v)}/><output>{unit==='%'?Math.round(100*value):value}{unit}</output></label>
  }
  function effect(key) {
    const [name,label,,color] = devices[key]
    const val = track[key] ?? 0, hz=track.eqHz ?? 1200
    const order = inserts.filter(enabled)
    const pos = order.indexOf(key)
    const swap = ()=>change({compressFirst:!track.compressFirst})
    return <section className="device-card" key={key} style={{'--device':color}}>
      <div><button aria-label={'Bypass '+name} aria-pressed={!val} data-tip={val?'Bypass '+name:'Enable '+name}
        onClick={()=>bypass(key,false)}><Power/></button>{name}<div className="spacer"/>
        <button aria-label={'Remove '+name} onClick={()=>bypass(key,true)}><X/></button></div>
      <div className="device-plot" data-off={!val}><svg viewBox="0 0 160 42" preserveAspectRatio="none" aria-label={name+' response'}>
        <path d={response(key,val,hz)} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.6"/>
      </svg></div>
      {key==='eqGain' ? <>
        {slider('eqHz','Freq',hz,40,16000,10,' Hz')}
        {slider(key,label,val,-18,18,.5,' dB')}
      </> : slider(key,label,val,0,1,.01,'%')}
      {pos>=0 ? <footer>
        <button disabled={pos===0} aria-label={'Move '+name+' earlier'} onClick={swap}><ArrowLeft/></button>
        <button disabled={pos===order.length-1} aria-label={'Move '+name+' later'} onClick={swap}><ArrowRight/></button>
      </footer> : <small>{key==='deEss'?'Pre-insert':'Shared return'}</small>}
    </section>
  }
  return <>
    <div className="channel-bar">{picker}<small>Input → output</small><div className="spacer"/>
      <button onClick={()=>showRouting(!routing)} aria-pressed={routing}><SlidersHorizontal/>{routing?'Device chain':'Routing'}</button>
      <button onClick={()=>onShowAutomation(track.id)}><Activity/>Automate</button>
    </div>
    {routing ? <Routing {...props}/> : <div className="device-strip">
      <section className="device-card device-input">
        <div>{asset?<AudioLines/>:<Piano/>}<strong>{asset?baseName(asset.name):baseName(track.name)}</strong></div>
        <Signal {...{asset,pattern,Wave,readAsset}}/>
        <small>{asset?'Recording or sample input':slug || 'Sound / instrument'}</small>
        {asset ? <button onClick={()=>editRecording(asset)}><ArrowUpRight/>Edit recording</button>
          : builtIn ? <button aria-label="Browse Strudel sounds" onClick={()=>browseSound(slug)}><ArrowUpRight/>Strudel sounds</button>
          : <button onClick={()=>openInstrument(slug)}><ArrowUpRight/>Open Sound Lab</button>}
      </section>
      {list.filter(enabled).map(effect)}
      <MenuButton className="add-device" up menu={<>
        <h4>Channel effects</h4>
        {list.map(key=><button key={key} disabled={!!track[key]} onClick={()=>setValue(key,remember[key]??devices[key][2])}>{devices[key][0]}</button>)}
        <button onClick={()=>showRouting(true)}>Routing and sidechain</button>
      </>}><Plus/>Add effect</MenuButton>
    </div>}
  </>
}
