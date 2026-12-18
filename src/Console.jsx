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
  AudioLines,
  Timer,
  RotateCw,
  ListMusic,
  Infinity as Live,
} from 'lucide-react'
import { getAnalyser, getVisualTick, getPosition, getLiveBpm } from './engine'
import { secondsAt, ticksPerCycle, ticksPerBeat } from './studio/time'
import { clamp } from './project'
import { IconButton, Range, Select } from './ui'
import Mixer from './mix/Mixer.jsx'
import HydraSurface from './strudel/HydraSurface.jsx'
import { VisualSurface, useControls, Gestures } from './strudel/VisualSurface.jsx'

function drawWaves(ctx, w, h, time, drive) {
  const grad = ctx.createLinearGradient(0, 0, w, 0)
  for (const [p, c] of [
    [0, '#42cab4'],
    [0.18, '#66f5cb'],
    [0.35, '#41d9e9'],
    [0.52, '#679cff'],
    [0.72, '#a896ff'],
    [0.87, '#d198ff'],
    [1, '#977bff'],
  ])
    grad.addColorStop(p, c)
  ctx.lineJoin = 'round'
  ctx.strokeStyle = grad
  const pi = Math.PI
  // Draw a fine braided waveform. An idle frame stays still until playback.
  const t = time * 0.85
  const lines = w > 640 ? 42 : 28
  const steps = Math.max(1, Math.min(600, Math.ceil(w / 2)))
  for (let row = 0; row <= lines; row++) {
    const a = row / lines
    const twist = a * pi
    ctx.beginPath()
    for (let i = 0; i <= steps; i++) {
      const x = i / steps
      const phase = x * pi
      const envelope = Math.sin(phase) ** 0.68
      const main = Math.sin(7 * phase + t + 2.6 * a + Math.sin(4 * phase + t * 0.42 + twist))
      const cross = Math.sin(4 * phase - twist * 1.7 + t * 0.58)
      const edge = Math.cos(11 * phase + t * 1.2 - twist)
      const y = (0.56 * main + 0.36 * cross + 0.08 * edge) * envelope
      ctx.lineTo(x * w, h * (0.5 + y * (0.44 + drive * 0.06)))
    }
    const rim = row === 0 || row === lines
    ctx.lineWidth = rim ? 1.4 : 0.85
    ctx.globalAlpha = rim ? 0.95 : 0.17 + 0.32 * Math.cos(twist) ** 2
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}
function Visualizer({ playing, mode }) {
  const ref = useRef()
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext('2d')
    let frame,
      then = 0,
      t = 0,
      energy = 0
    const data = new Uint8Array(2048)
    function draw(now = 0, force = false) {
      if (!force && now - then < 32) {
        frame = requestAnimationFrame(draw)
        return
      }
      const delta = Math.min(60, now - then) / 1000
      then = now
      const { width: w, height: h } = canvas.getBoundingClientRect()
      const dpr = Math.min(devicePixelRatio, 2)
      const W = Math.round(w * dpr),
        H = Math.round(h * dpr)
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W
        canvas.height = H
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const analyser = playing ? getAnalyser() : null
      const count = analyser ? Math.min(analyser.fftSize, data.length) : 0
      if (analyser) {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (let i = 0; i < count; i++) sum += ((data[i] - 128) / 128) ** 2
        const rms = Math.min(1, Math.sqrt(sum / count) * 5)
        energy += (rms - energy) * (rms > energy ? 0.5 : 0.14)
        t += delta * (0.6 + energy * 1.8)
      }
      if (mode === 'Waves') drawWaves(ctx, w, h, t, energy)
      else {
        const gradient = ctx.createLinearGradient(0, 0, w, 0)
        gradient.addColorStop(0, '#64e4c1')
        gradient.addColorStop(0.5, '#65b8ff')
        gradient.addColorStop(1, '#9c88ff')
        ctx.strokeStyle = ctx.fillStyle = gradient
        if (mode === 'Scope') {
          ctx.beginPath()
          ctx.lineWidth = 1.6
          for (let x = 0; x <= w; x++)
            ctx.lineTo(
              x,
              h * (0.5 - (count ? (data[Math.min(count - 1, Math.floor((count * x) / w))] - 128) / 280 : 0)),
            )
          ctx.stroke()
        } else {
          const bins = Math.min(analyser?.frequencyBinCount || 0, data.length)
          if (bins) analyser.getByteFrequencyData(data)
          for (let x = 5; x < w - 6; x += 7) {
            const v = bins ? data[Math.floor(Math.pow(bins, x / w)) - 1] / 255 : 0
            ctx.fillRect(x, h - 7, 4, -Math.max(2, v * (h - 14)))
          }
        }
      }
      if (playing) frame = requestAnimationFrame(draw)
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      draw(performance.now(), true)
    })
    observer.observe(canvas)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [playing, mode])
  return <canvas className="phase-waves" ref={ref} aria-label={mode + ' audio visualizer'} />
}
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
  playing, pending, run, halt, bpm, setTempo, volume, setVolume, dirty,
  grid, mapped, pause, paused, pausedSeconds, arrange, position, locate, calculated, fixedTempo, switchMode, recording, review, toggleCapture,
}) {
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
      <div className="switcher playback-mode" role="group" aria-label="Playback mode">
        <button className={arrange ? '' : 'active'} aria-pressed={!arrange}
          title="Live plays all unmuted patterns together" onClick={() => switchMode('live')}><Live />Live</button>
        <button className={arrange ? 'active' : ''} aria-pressed={arrange}
          title="Arrange plays clips on the timeline" onClick={() => switchMode('arrange')}>
          <ListMusic />Arrange
        </button>
      </div>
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
  projectId,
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
  resize,
}) {
  const lastPanel = useRef('Visualizer')
  useEffect(() => { if (panel) lastPanel.current = panel }, [panel])
  const [mode, setMode] = useState('Waves')
  const run=useControls(playing)
  const global=!!run?.spec.global.length
  const [override, setOverride]=useState(null)
  const visible=global && override!==run ? 'Code' : mode
  function choose(next) {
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
      <div className="dragbar" title={panel && !expanded ? 'Drag to resize the panel' : undefined} onPointerDown={resize} />
      <header>
        {[
          ['Visualizer', Activity],
          ['Mixer', SlidersVertical],
          ['Console', Terminal],
        ].map(([name, Icon]) => (
          <button
            key={name}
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
        {run && (!!run.spec.devices?.length || !!Object.keys(run.defaults).length) && <Gestures key={projectId + run.id} run={run} projectId={projectId} />}
        {panel === 'Visualizer' && (
          <Select
            className="wave-mode"
            title="Visualization"
            value={visible}
            options={global ? ['Code','Waves','Scope','Spectrum'] : ['Waves','Scope','Spectrum']}
            onChange={choose}
          />
        )}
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
            setPanel(panel ? '' : lastPanel.current)
          }}
        >
          {panel ? <ChevronDown /> : <ChevronUp />}
        </IconButton>
      </header>
      {panel === 'Visualizer' && <div className="viz">
        {playing && <HydraSurface/>}
        {visible==='Code' ? <VisualSurface spec={run.spec}/> : <Visualizer mode={mode} playing={playing} />}
      </div>}
      {panel === 'Mixer' && <Mixer files={tracks} onMix={onMix} playing={playing} lanes={lanes} saveLane={saveLane} {...mixOptions} />}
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
