import React, { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Circle,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  SlidersVertical,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  Play,
  Pause,
  Square,
  Pin, Piano, Drum, ArrowUpRight, Layers, AudioLines, SlidersHorizontal, Spline,
  Timer, Repeat,
  RotateCw,
} from 'lucide-react'
import { FloatingMonitor, FreezeButton, modes, SourceSelector, MonitorPanel } from './workspace/Monitor'
import { monitorBeats, getVisualTick, getPosition, getLiveBpm } from './engine'
import { secondsAt, ticksPerCycle, ticksPerBeat } from './studio/time'
import { musicalKeys } from './musicTags'
import { baseName, clamp } from './project'
import { IconButton, Range, Select } from './ui'
import TrackDock from './workspace/TrackDock'
import Mixer from './mix/Mixer.jsx'
import HydraSurface from './strudel/HydraSurface.jsx'
import { VisualSurface, useControls, Gestures } from './strudel/VisualSurface.jsx'

function Time({ playing, bpm, grid, arrange, position, locate, pausedSeconds }) {
  const [tick, set] = useState(position)
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => set(getVisualTick()), 40)
    return () => clearInterval(timer)
  }, [playing])
  const cursor = playing ? tick : position
  const pos = playing ? getPosition() : pausedSeconds ?? grid?.seconds(cursor) ?? secondsAt(cursor, bpm)
  const bar = grid?.position(cursor).bar ?? Math.floor(cursor / ticksPerCycle) + 1
  const beat = grid?.position(cursor).beat ?? Math.floor(cursor % ticksPerCycle / ticksPerBeat) + 1
  const two = t => String(Math.floor(t)).padStart(2, '0')
  return (
    <div className="time">
      <div className="readout">
        <span>
          {two(pos / 60)}:{two(pos % 60)}
          <span>.{two((pos * 100) % 100)}</span>
        </span>
        {arrange ? (
          <button title="Locate start of bar" onClick={() => locate(grid?.tick(bar) ?? (bar - 1) * ticksPerCycle)}>
            {bar} · {beat}
          </button>
        ) : <small title="Bar and beat">{bar} · {beat}</small>}
      </div>
      <div className="pips" title="Beat in bar">
        {Array.from({length:grid?.meter(cursor).numerator ?? 4}, (_,i) => i+1).map(i => (
          <i key={i} className={playing && beat === i ? 'lit' : ''} />
        ))}
      </div>
    </div>
  )
}
export function Transport({
  referenceKey, setReferenceKey, canRecord, openRecord, loop, toggleLoop,
  playing, pending, run, halt, bpm, setTempo, volume, setVolume, dirty,
  grid, mapped, pause, paused, pausedSeconds, arrange, position, locate, calculated, fixedTempo, recording, review, toggleCapture,
}) {
  const [click,setClick]=useState(false)
  useEffect(()=>{
    if (click && playing) return monitorBeats()
  },[click,playing])
  const [liveBpm, setLiveBpm] = useState()
  useEffect(() => {
    if (!playing || (arrange && !mapped)) return
    const timer = setInterval(()=>setLiveBpm(getLiveBpm()),50)
    return () => clearInterval(timer)
  },[playing,arrange,mapped])
  const previous = useRef(0.8)
  const [draft, setDraft] = useState(null)
  const commit = () => {
    if (draft !== null && draft !== '' && Number.isFinite(+draft))
      setTempo(clamp(Math.round(+draft), 30, 320))
    setDraft(null)
  }
  return (
    <section className="transport" aria-label="Playback">
      <button
        className="primary run"
        aria-label={pending ? 'Loading' : playing ? 'Update' : paused ? 'Resume' : 'Play'}
        title="Play or update project (⌘ Enter)"
        onClick={run}
        disabled={pending}
      >
        {playing ? <RotateCw size={15} /> : <Play fill="currentColor" size={15} />}{' '}
        <span>{pending ? 'Loading' : playing ? 'Update' : paused ? 'Resume' : 'Play'}</span>
        {playing && dirty && <i className="dirty" />}
      </button>
      {(arrange || !recording) && playing && (
        <IconButton title="Pause" className={arrange ? "stop" : "pause"} onClick={pause}>
          <Pause size={13} fill="currentColor" />
        </IconButton>
      )}
      <IconButton title="Stop (⌘ .)" className="stop" onClick={halt}>
        <Square size={13} fill="currentColor" />
      </IconButton>
      {review ? (
        <button className="capture-live" onClick={toggleCapture}>Review take</button>
      ) : !arrange && (
        <button className="capture-live" aria-pressed={recording}
          aria-label={recording ? 'Finish capture' : 'Capture performance'}
          disabled={pending && !recording} onClick={toggleCapture}
          title={recording ? 'Finish capture and review take' : 'Capture pattern and mixer changes as you play. The microphone stays off.'}>
          {recording ? <Square fill="currentColor" /> : <Circle fill="currentColor" />}
          <span>{recording ? 'Finish' : 'Capture'}</span>
        </button>
      )}
      {arrange && <IconButton className="record-timeline" title="Record into arrangement" disabled={!canRecord} onClick={openRecord}
        data-tip="Start a microphone or studio mix recording from the timeline playhead."><Circle size={14} fill="currentColor"/></IconButton>}
      {arrange && <IconButton title="Loop arrangement" className="transport-loop" aria-pressed={!!loop}
        disabled={!toggleLoop} onClick={toggleLoop} data-tip="Repeat the timeline selection or the entire song. Press Update during playback."><Repeat size={15}/></IconButton>}
      <IconButton title="Metronome" className="transport-click" aria-pressed={click} onClick={()=>setClick(!click)}
        data-tip="Hear beats while playing. The recorder has its own click setting. Exports stay clean.">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 3h5l5 18H4z M6 16h11 M11 16l9-12 M15 8l3 2"/>
        </svg>
      </IconButton>
      <b className="divide" />
      <label className="tempo" title={mapped ? 'Edit the tempo map in Arrange → Tempo & meter.' : fixedTempo ? 'Take tempo follows this control. Code tempo commands are ignored.' :
        'Tempo in beats per minute. Code tempo commands take priority.'}>
        <Timer size={17} />
        <input
          type="number"
          min="30"
          max="320"
          aria-label="Tempo"
          disabled={recording || mapped}
          onFocus={(e) => e.target.select()}
          value={draft ?? +(playing && (!arrange || mapped) && liveBpm ? liveBpm : grid?.bpm(position) ?? bpm).toFixed(2)}
          onBlur={commit}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.target.blur()
            if (e.key === 'Escape') {
              setDraft(null)
              requestAnimationFrame(() => e.target.blur())
            }
          }}
        />
        <span>BPM{fixedTempo && <small>Take</small>}{calculated && <small title="Calculated in code">Calculated</small>}</span>
      </label>
      <div className="transport-meter" data-tip="Beats in the current bar. Change time signatures in Arrange under Tempo & meter.">
        <small>Meter</small>{grid?.meter(position)?.numerator ?? 4}/{grid?.meter(position)?.denominator ?? 4}
      </div>
      <label className="transport-key" data-tip="Set a project reference for writing and finding sounds. This does not transpose the music.">
        <small>Key</small><select aria-label="Project key" value={referenceKey} onChange={e => setReferenceKey(e.target.value)}>
          <option value="">Unset</option>{musicalKeys.map(k => <option key={k}>{k}</option>)}
        </select>
      </label>
      <Time grid={grid} pausedSeconds={pausedSeconds} playing={playing} bpm={bpm} arrange={arrange} position={position} locate={locate} />
      <div className="monitor" role="group" aria-label="Monitor volume">
        <IconButton
          title={volume ? 'Mute output' : 'Unmute output'}
          onClick={() => {
            if (volume) previous.current = volume
            setVolume(volume ? 0 : previous.current)
          }}
        >
          {volume ? <Volume2 /> : <VolumeX />}
        </IconButton>
        <Range
          title={'Master volume ' + Math.round(volume * 100) + '%'}
          value={volume}
          onChange={setVolume}
        />
        <span>{Math.round(volume * 100)}%</span>
      </div>
    </section>
  )
}
export default function Bottom({
  projectId, clipFile, clipEditor, openEditor, channelOptions, pinned, pin,
  panel,
  setPanel,
  logs,
  clear,
  files,
  tracks,
  lanes,
  saveLane,
  mixOptions,
  onMix,
  playing,
  expanded,
  setExpanded,
  goToFile,
  height,
  splitter,
}) {
  const lastPanel = useRef('Visualizer')
  const deviceMemory = useRef(new Map())
  useEffect(()=>{deviceMemory.current.clear()}, [projectId])
  const dock = (name,target=channelOptions.target) => (
    <TrackDock key={projectId+name+target} files={tracks} panel={name} memory={deviceMemory.current}
      {...{onMix,lanes,saveLane,playing}} {...mixOptions} {...channelOptions} target={target}/>
  )
  useEffect(() => { if (panel) lastPanel.current = panel }, [panel])
  const [mode, setMode] = useState('Waves')
  const [frozen, setFrozen] = useState(false)
  const [channel, selectChannel] = useState('')
  const source = tracks.some(t => t.id === channel) ? channel : ''
  const setSource = id => { setFrozen(false); selectChannel(id) }
  useEffect(() => {
    setFrozen(false)
    selectChannel('')
  }, [projectId])
  useEffect(() => setFrozen(false), [panel])
  const run=useControls(playing)
  const global=!!run?.spec.global.length
  const [override, setOverride]=useState(null)
  const visible=global && override!==run ? 'Code' : mode
  function choose(next) {
    setFrozen(false)
    setOverride(next==='Code' ? null : run)
    if (next!=='Code') setMode(next)
  }
  const logList = useRef()
  useEffect(() => {
    if (logList.current) logList.current.scrollTop = logList.current.scrollHeight
  }, [logs, panel])
  return (
    <section
      aria-label="Studio panels"
      className={'bottom ' + (expanded ? 'expanded' : '') + (!panel ? ' folded' : '')}
      style={{ '--bottom-size': height + 'px' }}
    >
      {panel && !expanded && splitter}
      <header>
        {clipFile && <button className={'panel-tab clip-tab ' + (panel === 'Clip' ? 'selected' : '')}
          aria-label="Clip editor" aria-pressed={panel === 'Clip'} onClick={() => setPanel('Clip')}
          data-tip="Edit this clip’s source in place. Linked placements share changes.">
          {clipFile.format==='wav' ? <><AudioLines/>Audio Edit</> : clipFile.kind === 'drums' ? <><Drum/>Drum Grid</> : <><Piano/>Piano Roll</>}
        </button>}
        {[
          ['Devices', SlidersHorizontal],
          ['Automation', Spline],
          ['Takes', Layers],
          ['Visualizer', Activity],
          ['Mixer', SlidersVertical],
          ['Console', Terminal],
        ].map(([name, Icon]) => (
          <button
            key={name}
            aria-label={name} title={name}
            aria-pressed={panel === name}
            className={'panel-tab ' + (panel === name ? 'selected' : '')}
            onClick={() => setPanel(name)}
          >
            <Icon />
            {name}
            {name === 'Console' && logs.at(-1)?.type === 'error' && <i />}
          </button>
        ))}
        <div className="spacer" />
        {clipFile && panel === 'Clip' && <button className="dock-identity" data-tip="Open this source in the full editor."
          aria-label="Open full pattern editor" onClick={openEditor} style={{ '--track':clipFile.color }}><i/><span>{baseName(clipFile.name)}</span><ArrowUpRight size={15}/></button>}
        {run && (!!run.spec.devices?.length || !!Object.keys(run.defaults).length) && <Gestures key={projectId + run.id} run={run} projectId={projectId} />}
        {panel === 'Console' && (
          <IconButton title="Clear console" onClick={clear}>
            <Trash2 />
          </IconButton>
        )}
        {panel && (
          <IconButton
            title={expanded ? 'Restore panel' : 'Maximize panel'}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        )}
        <IconButton
          title={panel ? 'Collapse panel' : 'Show panel'}
          onClick={() => {
            setExpanded(false)
            setPanel(panel ? '' : lastPanel.current === 'Clip' && !clipFile ? 'Visualizer' : lastPanel.current)
          }}
        >
          {panel ? <ChevronDown /> : <ChevronUp />}
        </IconButton>
      </header>
      {clipEditor}
      {pinned && <FloatingMonitor {...{ tracks, source, setSource, mode, choose, playing, projectId }}
        close={() => pin(false)} dock={()=>{pin(false);channelOptions.showMonitor()}}/>}
      {panel === 'Visualizer' && <>
        <div className="analysis-tools">
          <Select className="wave-mode" title="Visualization" value={visible}
            options={global ? ['Code',...modes] : modes} onChange={choose}/>
          <div className="spacer" />
          {visible!=='Code' && <>
            <SourceSelector {...{ tracks,source,setSource }}/>
            <FreezeButton {...{ frozen,setFrozen }}/>
            <IconButton title={pinned ? 'Return visualizer to dock' : 'Pin visualizer'} aria-pressed={pinned}
              data-tip="Keep a floating display over the workspace while you edit."
              onClick={() => pin(!pinned)}><Pin/></IconButton>
          </>}
        </div>
        {visible==='Code' ? <div className="viz">{playing && <HydraSurface/>}<VisualSurface spec={run.spec}/></div>
          : <MonitorPanel {...{mode,playing,source,frozen,tracks}}>{playing && <HydraSurface/>}</MonitorPanel>}
      </>}
      {['Devices','Automation','Takes'].includes(panel) &&
        dock(panel)}
      {panel === 'Mixer' && <Mixer files={tracks} target={channelOptions.target}
        onSelectTrack={channelOptions.onSelectTrack} onShowAutomation={channelOptions.onShowAutomation}
        renderDevice={id=>dock('Devices',id)} expandedView={expanded} onMix={onMix} playing={playing} lanes={lanes} saveLane={saveLane} {...mixOptions} />}
      {panel === 'Console' && (
        <div className="log-list" ref={logList}>
          {logs.length === 0 && <p className="console-empty">Messages and errors will appear here when you play a pattern.</p>}
          {logs.map((entry, i) => (
            <div key={i} className={entry.type}>
              <time>{entry.time}</time>
              <span>{entry.message}</span>
              {entry.fileId && files.some((f) => f.id === entry.fileId) && (
                <button onClick={() => goToFile(entry.fileId, entry.line)}>Open file</button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
