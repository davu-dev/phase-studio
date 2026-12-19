import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Circle, Layers, Play, Square } from 'lucide-react'
import { baseName } from '../project'
import DeviceChain from './DeviceChain'
import { Activity } from 'lucide-react'
import { songEnd } from '../studio/transport'
import { Lane } from '../mix/FxLane'
import { fxParameters } from '../mix/automation'
import { comp, compEdits, takeRange } from '../record/comp'
import { previewRegion } from '../engine'
import { regionAt } from '../sampler/regions'
import { loadBuffer } from '../sampler/buffers'
import { waveform } from '../sampler/waveform'

function TakeWave({ asset, readAsset }) {
  const canvas = useRef()
  useEffect(() => {
    const control = new AbortController()
    let observer
    loadBuffer(null, asset, readAsset, control.signal).then(buffer => {
      if (control.signal.aborted) return
      const draw = waveform(buffer,true)
      observer = new ResizeObserver(() => draw(canvas.current,0,asset.frames))
      observer.observe(canvas.current)
    }).catch(() => {})
    return () => { observer?.disconnect(); control.abort() }
  }, [asset,readAsset])
  return <canvas ref={canvas} aria-hidden="true"/>
}

function Takes({ song, track, selection, clip, grid, readAsset, onUse, notify, openRecorder, canRecord, switchMode }) {
  const [preview, listen] = useState(null)
  const controller = useRef()
  const [whole, useWhole] = useState(false)
  const takes = song.takes.filter(t => t.sampleRate && t.trackId===track?.id)
  const clock = grid ?? song.bpm
  const range = !whole && (selection || (clip?.takeId && clip.trackId===track?.id &&
    { start:clip.start, end:clip.start+clip.length }))
  function stop() {
    controller.current?.abort()
    controller.current = null
    listen(null)
  }
  useEffect(() => {
    stop()
    return () => controller.current?.abort()
  }, [track?.id,range?.start,range?.end,clock])
  async function play(take,asset,part) {
    stop()
    if (preview===take.id) return
    const control = controller.current = new AbortController()
    listen(take.id)
    try {
      const [cut] = comp(song.takes,[{...part,takeId:take.id}],clock)
      const buffer = await loadBuffer(null,asset,readAsset,control.signal)
      control.signal.throwIfAborted()
      await previewRegion(buffer,regionAt(cut,asset,cut.start,clock),control)
    } catch(error) {
      if (!control.signal.aborted) notify(error.message)
    } finally {
      if (controller.current===control) stop()
    }
  }
  function replace(take, part) {
    stop()
    try { onUse(compEdits(song,take.id,part,clock)) }
    catch (error) { notify(error.message) }
  }
  return <>
    <div className="take-toolbar">
      <Layers size={14}/><strong>{takes.length} {takes.length===1?'take':'takes'}</strong>
      {(selection || (clip?.takeId && clip.trackId===track?.id)) && <select aria-label="Take range" value={whole?'whole':'range'}
        onChange={e=>useWhole(e.target.value==='whole')}>
        <option value="range">{selection?'Timeline selection':'Clip range'}</option>
        <option value="whole">Full take</option>
      </select>}
      <div className="spacer"/>
      {song.mode==='arrange' ? <button disabled={!canRecord} onClick={()=>{stop();openRecorder(track?.id)}}
        data-tip="Record another pass on this track from the playhead. Stop playback before opening the recorder.">
        <Circle size={11} fill="#fb8992"/>New take</button> :
        <button onClick={()=>switchMode('arrange')}>Go to Arrange</button>}
    </div>
    {!takes.length && <p>Select a recorded channel or start a new take. Recorded passes stay here when you replace a section.</p>}
    {takes.map((take,index)=>{
      const asset=song.assets.find(a=>a.id===take.assetId)
      if(!asset) return null
      const full=takeRange(take,clock)
      const part = range ? {start:Math.max(range.start,full.start),end:Math.min(range.end,full.end)} : full
      const overlaps = part.end>part.start
      const placed = song.clips.some(c=>c.takeId===take.id && part.start<c.start+c.length && c.start<part.end)
      const active = preview===take.id
      return <div className="take-line" key={take.id} data-active={placed}>
        <span>{String(index+1).padStart(2,'0')}</span>
        <button aria-label={(active?'Stop audition of ':'Audition ')+asset.name} aria-pressed={active}
          onClick={()=>play(take,asset,overlaps?part:full)}>{active?<Square/>:<Play/>}</button>
        <div><strong>{baseName(asset.name)}</strong><small>{(take.frames/take.sampleRate).toFixed(2)} s {placed?' · In use':''}</small></div>
        <TakeWave {...{asset,readAsset}}/>
        <button disabled={!overlaps || !grid} data-tip="Replace only recorded material in the overlapping range. Undo restores the previous comp."
          onClick={()=>replace(take,part)}><Check/>Use {range?'range':'take'}</button>
      </div>
    })}
    {!!takes.length && <p>{grid?'Drag across the timeline ruler to comp a section. Use range replaces only recorded layers in that section.':'Switch to Arrange to comp these takes.'}</p>}
  </>
}

function Automation({ track, lanes, saveLane, playing, song, picker, laneHost, timelineLane, toggleLane }) {
  const existing = lanes.filter(l=>l.targetId===track.id && Object.hasOwn(fxParameters,l.parameter))
  const [parameter,choose] = useState(existing[0]?.parameter ?? 'mixVolume')
  const lane = existing.find(l=>l.parameter===parameter)
  const select = label=><select className="lane-select" aria-label={label} value={parameter} onChange={e=>choose(e.target.value)}>
    {Object.entries(fxParameters).map(([id,[label]])=><option key={id} value={id}>{label}{existing.some(l=>l.parameter===id)?' •':''}</option>)}
  </select>
  return <>
    <div className="channel-bar">{picker}{select('Automation parameter')}
      <div className="spacer"/>
      {song.mode==='arrange' && <button aria-pressed={timelineLane} onClick={toggleLane} data-tip="Edit this same curve directly below the selected track.">
        <Activity/>Show on timeline</button>}
    </div>
    <div className="inline-lane">
      <Lane key={parameter + JSON.stringify(lane?.points)} {...{track,parameter,lane,playing,laneHost}}
        duration={song.mode==='arrange'?songEnd(song):0} picker={select('Timeline automation parameter')} save={saveLane} close={()=>{}}/>
    </div>
  </>
}

export default function TrackDock({ panel, files, song, target, ...props }) {
  const [picked,pick] = useState(null)
  const rows = panel==='Takes'?song.tracks:files
  const tracksWithTakes = useMemo(()=>new Set(song.takes.filter(t=>t.sampleRate).map(t=>t.trackId)),[song.takes])
  const prefer = panel==='Takes' && !tracksWithTakes.has(target) ? rows.find(t=>tracksWithTakes.has(t.id)) : null
  const track = rows.find(t=>t.id===picked) ?? prefer ?? rows.find(t=>t.id===target) ?? rows[0]
  const picker = track && <select aria-label="Dock track" value={track.id} onChange={e=>{
    pick(e.target.value)
    if(panel!=='Takes') props.onSelectTrack(e.target.value)
  }}>
    {rows.map(t=><option key={t.id} value={t.id}>{baseName(t.name)}{panel==='Takes' && tracksWithTakes.has(t.id)?' •':''}</option>)}
  </select>
  const options = {...props,track,files,song,picker}
  return <div className={'channel-dock '+panel.toLowerCase()} style={{'--track':track?.color}} role="region" aria-label={panel+' editor'}>
    {panel==='Takes' ? <>{picker}<Takes {...options}/></> : !track ? <p>Add a track to get started.</p>
      : panel==='Automation' ? <Automation key={track.id} {...options}/>
      : <DeviceChain key={track.id} {...options} Wave={TakeWave}/>}
  </div>
}
