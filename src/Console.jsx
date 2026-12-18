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
import { getAnalyser, getTick, getPosition, getLiveBpm, getActiveEvents } from './engine'
import { secondsAt, ticksPerCycle, ticksPerBeat } from './studio/time'
import { clamp, mixLevel } from './project'
import { IconButton, Range, Select } from './ui'
import HydraSurface from './strudel/HydraSurface.jsx'
import { VisualSurface, useControls, Gestures } from './strudel/VisualSurface.jsx'

function drawWaves(ctx, w, h, time, drive) {
  const grad = ctx.createLinearGradient(0, 0, w, 0)
  for (const [p, c] of [
    [0, '#ffb142'],
    [0.16, '#ffcb62'],
    [0.3, '#ff8b52'],
    [0.46, '#fa667d'],
    [0.6, '#ef79b6'],
    [0.74, '#b68aff'],
    [0.9, '#9072ff'],
    [1, '#697ffe'],
  ])
    grad.addColorStop(p, c)
  ctx.lineJoin = 'round'
  ctx.strokeStyle = grad
  const pi = Math.PI
  // Cross-sections of a twisted ribbon. Idle is a still frame, live motion follows the audio envelope.
  for (let row = 0; row < 48; row++) {
    const a = row / 47
    ctx.beginPath()
    for (let i = 0; i <= 420; i++) {
      const x = i / 420
      const t = time * 0.72
      const amp = Math.sin(x * pi) ** 0.44
      const swell = 0.67 + 0.19 * Math.sin(5 * pi * x + 2 * a + t) + 0.15 * Math.sin(8 * pi * x - 3 * a)
      const s1 = Math.sin(x * 7.9 * pi + 2.9 * a + 1.4 + t + 1.2 * Math.sin(x * 5 * pi + t * 0.75 + 2 * a))
      const s2 = Math.sin(x * 5.1 * pi - 5 * a + t * 0.44 - 0.6)
      const s3 = Math.cos(x * 13 * pi + 2 * a + t * 0.2)
      const y = (0.63 * s1 + 0.42 * s2 + 0.17 * s3) * amp * swell
      ctx.lineTo(x * w, h * (0.5 + y * (0.44 + drive * 0.1)))
    }
    ctx.lineWidth = row === 0 || row === 47 ? 1.4 : 0.85
    ctx.globalAlpha = row === 0 || row === 47 ? 0.9 : 0.15 + 0.32 * Math.pow(Math.cos(a * pi), 2)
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
        gradient.addColorStop(0, '#ffd06a')
        gradient.addColorStop(0.5, '#f57291')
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
function Time({ playing, bpm, arrange, position, locate, pausedSeconds }) {
  const [tick, set] = useState(position)
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => set(getTick()), 40)
    return () => clearInterval(timer)
  }, [playing])
  const cursor = playing ? tick : position
  const pos = playing ? getPosition() : pausedSeconds ?? secondsAt(cursor, bpm)
  const bar = Math.floor(cursor / ticksPerCycle) + 1
  const beat = Math.floor(cursor % ticksPerCycle / ticksPerBeat) + 1
  const two = t => String(Math.floor(t)).padStart(2, '0')
  return (
    <div className="time">
      <div className="readout">
        <span>
          {two(pos / 60)}:{two(pos % 60)}
          <span>.{two((pos * 100) % 100)}</span>
        </span>
        {arrange ? (
          <button title="Locate start of bar" onClick={() => locate((bar - 1) * ticksPerCycle)}>
            {bar} · {beat}
          </button>
        ) : <small title="Bar and beat">{bar} · {beat}</small>}
      </div>
      <div className="pips" title="Beat in cycle">
        {[1, 2, 3, 4].map(i => (
          <i key={i} className={playing && beat === i ? 'lit' : ''} />
        ))}
      </div>
    </div>
  )
}
export function Transport({
  playing, pending, run, halt, strudel, bpm, setTempo, volume, setVolume, dirty,
  pause, paused, pausedSeconds, arrange, position, locate, calculated, fixedTempo, switchMode, recording, review, toggleCapture,
}) {
  const [liveBpm, setLiveBpm] = useState()
  useEffect(() => {
    if (!playing || !strudel) return
    const timer = setInterval(()=>setLiveBpm(getLiveBpm()),50)
    return () => clearInterval(timer)
  },[playing,strudel])
  const previous = useRef(0.8)
  const [draft, setDraft] = useState(null)
  const commit = () => {
    if (draft !== null && draft !== '' && Number.isFinite(+draft))
      setTempo(clamp(Math.round(+draft), 30, 320))
    setDraft(null)
  }
  return (
    <section className="transport">
      <button
        className="primary run"
        title="Play or update project (⌘ Enter)"
        onClick={run}
        disabled={pending}
      >
        {playing ? <RotateCw size={15} /> : <Play fill="currentColor" size={15} />}{' '}
        {pending ? 'Loading' : playing ? 'Update' : paused ? 'Resume' : 'Play'}
        <kbd>⌘ ↵</kbd>
        {playing && dirty && <i className="dirty" />}
      </button>
      {(arrange || strudel && !recording) && playing && (
        <IconButton title="Pause" className={arrange ? "stop" : "pause"} onClick={pause}>
          <Pause size={13} fill="currentColor" />
        </IconButton>
      )}
      <IconButton title="Stop (⌘ .)" className="stop" onClick={halt}>
        <Square size={13} fill="currentColor" />
      </IconButton>
      <b className="divide" />
      <label className="tempo" title={fixedTempo ? 'Take tempo follows this control. Code tempo commands are ignored.' :
        'Tempo in beats per minute. Code tempo commands take priority.'}>
        <Timer size={17} />
        <input
          type="number"
          min="30"
          max="320"
          aria-label="Tempo"
          disabled={recording}
          onFocus={(e) => e.target.select()}
          value={draft ?? +(playing && strudel && liveBpm ? liveBpm : bpm).toFixed(2)}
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
      <b className="divide" />
      <Time pausedSeconds={pausedSeconds} playing={playing} bpm={bpm} arrange={arrange} position={position} locate={locate} />
      <div className="spacer" />
      <div className="switcher playback-mode">
        <button className={arrange ? '' : 'active'} aria-pressed={!arrange}
          title="Live · Play all patterns" onClick={() => switchMode('live')}><Live />Live</button>
        <button className={arrange ? 'active' : ''} aria-pressed={arrange}
          title="Arrange · Open timeline and play placed clips" onClick={() => switchMode('arrange')}>
          <ListMusic />Arrange
        </button>
        {review ? <button className="capture-live" onClick={toggleCapture}>Review take</button> :
          !arrange && <button className="capture-live" aria-pressed={recording}
          aria-label={recording ? 'Finish capture' : 'Capture performance'}
          disabled={pending && !recording} onClick={toggleCapture}
          title={recording ? 'Finish capture and review take' : 'Capture Live pattern and mix changes · No microphone'}>
          {recording ? <Square fill="currentColor" /> : <Circle fill="currentColor" />}
          {recording ? 'Finish' : 'Capture'}
        </button>}
      </div>
      <div className="monitor">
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
function Mixer({ files, onMix, playing }) {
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
    <div className="mixer" ref={container}>
      {files.map((f) => (
        <div className="channel" key={f.id} style={{ '--track': f.color }}>
          <span title={f.name}>
            <i data-track={f.id} className={playing && mixLevel(f, files) ? '' : 'off'} />
            {f.name}
          </span>
          <button
            title={'Mute ' + f.name}
            aria-pressed={f.muted}
            onClick={() => onMix(f, { muted: !f.muted, solo: false })}
          >
            M
          </button>
          <button
            title={'Solo ' + f.name}
            aria-pressed={f.solo}
            onClick={() => onMix(f, { solo: !f.solo, muted: false })}
          >
            S
          </button>
          <Range title={f.name + ' level'} value={f.volume} onChange={(volume) => onMix(f, { volume })} />
          <small>{Math.round(f.volume * 100)}%</small>
        </div>
      ))}
    </div>
  )
}
export default function Bottom({
  panel,
  setPanel,
  logs,
  clear,
  files,
  tracks,
  onMix,
  playing,
  expanded,
  setExpanded,
  goToFile,
  height,
  resize,
}) {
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
      className={'bottom ' + (expanded ? 'expanded' : '') + (!panel ? ' folded' : '')}
      style={{ '--bottom-size': height + 'px' }}
    >
      <div className="dragbar" onPointerDown={resize} />
      <header>
        {[
          ['Visualizer', Activity],
          ['Mixer', SlidersVertical],
          ['Console', Terminal],
        ].map(([name, Icon]) => (
          <button
            key={name}
            className={'panel-tab ' + (panel === name ? 'selected' : '')}
            onClick={() => setPanel(name)}
          >
            <Icon />
            {name}
            {name === 'Console' && logs.at(-1)?.type === 'error' && <i />}
          </button>
        ))}
        <div className="spacer" />
        {run && !!Object.keys(run.defaults).length && <Gestures key={run.id} run={run} />}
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
            setPanel(panel ? '' : 'Visualizer')
          }}
        >
          {panel ? <ChevronDown /> : <ChevronUp />}
        </IconButton>
      </header>
      {panel === 'Visualizer' && <div className="viz">
        {playing && <HydraSurface/>}
        {visible==='Code' ? <VisualSurface spec={run.spec}/> : <Visualizer mode={mode} playing={playing} />}
      </div>}
      {panel === 'Mixer' && <Mixer files={tracks} onMix={onMix} playing={playing} />}
      {panel === 'Console' && (
        <div className="log-list" ref={logList}>
          {logs.length === 0 && <p>No messages</p>}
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
