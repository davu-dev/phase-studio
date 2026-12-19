import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GripHorizontal, Pause, Play, PanelBottom, X } from 'lucide-react'
import { getActiveEvents, getAnalyser, getChannelAnalyser, getLiveBpm } from '../engine'
import { pitch } from '../visual/code'
import { baseName, clamp } from '../project'
import { levels, spectrum, eventHistory } from './analysis'
import { IconButton } from '../ui'

export const modes = ['Waves','Scope','Spectrum','Spectrogram','Events','Pitch wheel']
const notes = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']
function noteOf(event) {
  const value = event.value
  if (value?.freq > 0) return Math.round(69 + 12 * Math.log2(value.freq / 440))
  if (value?.note == null) return null
  try { return Math.round(pitch(value.note)) } catch { return null }
}
function wheel(ctx, w, h, events) {
  const radius = Math.min(w,h) * .37
  const active = new Set(events.map(noteOf).filter(Number.isFinite).map(m => ((m % 12) + 12) % 12))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '11px system-ui'
  ctx.strokeStyle = '#95aebb47'
  ctx.beginPath()
  ctx.arc(w/2,h/2,radius,0,Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  notes.forEach((note,i) => {
    const angle = Math.PI * (i/6 - .5)
    const x = Math.cos(angle), y = Math.sin(angle)
    const on = active.has(i)
    ctx.fillStyle = on ? '#8fffd3' : '#9aaabb'
    ctx.fillText(note,w/2 + (radius + 11)*x,h/2 + (radius + 11)*y)
    ctx.fillRect(w/2 + radius*x - 2,h/2 + radius*y - 2,4,4)
    if (on) ctx.lineTo(w/2 + radius*x,h/2 + radius*y)
  })
  ctx.closePath()
  ctx.strokeStyle = '#91e6c9'
  ctx.stroke()
  ctx.fillStyle = '#91e6c92e'
  ctx.fill()
}

function spectrogram(ctx, w, h, dpr, analyser, data) {
  // Shift the existing raster once per frame. Retain no events or source audio.
  const step = Math.round(3 * dpr) / dpr
  ctx.save()
  ctx.globalCompositeOperation = 'copy'
  ctx.drawImage(ctx.canvas,-step,0,w,h)
  ctx.restore()
  ctx.clearRect(w-step,0,step,h)
  if (analyser) {
    analyser.getByteFrequencyData(data)
    const rows = Math.min(192,h)
    for (let i=0; i<rows; i++) {
      const hz = 20 * 1000 ** (i/rows)
      const bin = Math.min(analyser.frequencyBinCount-1,Math.round(hz*analyser.fftSize/analyser.context.sampleRate))
      const v = data[bin] / 255
      ctx.fillStyle = 'hsl(' + (252 - 100*v) + ' 74% ' + (6 + v*70) + '%)'
      ctx.fillRect(w-step, h - (i+1)*h/rows, step, Math.ceil(h/rows))
    }
  }
}

export function SourceSelector({ tracks, source, setSource, pinned }) {
  return <select className="monitor-select" aria-label={pinned ? 'Pinned analysis source' : 'Analysis source'} value={source}
    data-tip="Analyze the monitor output or a channel after its fader. The choice does not affect playback."
    onChange={e => setSource(e.target.value)}>
    <option value="">Master output</option>
    {tracks.map(track => <option key={track.id} value={track.id}>{baseName(track.name)}</option>)}
  </select>
}

export function FreezeButton({ frozen, setFrozen }) {
  return <IconButton title={frozen ? 'Resume visualization' : 'Freeze visualization'}
    data-tip={frozen ? 'Start updating the display again.' : 'Hold the current image while the audio continues playing.'} aria-pressed={frozen}
    onClick={() => setFrozen(!frozen)}>{frozen ? <Play/> : <Pause/>}</IconButton>
}

export function FloatingMonitor({ playing, tracks, source, setSource, mode, choose, projectId, close, dock }) {
  const card = useRef(null)
  const drag = useRef(null)
  const [point, set] = useState(null)
  // Holding this display is independent of changes to the dock beneath it.
  const [frozen, setFrozen] = useState(false)
  useEffect(() => setFrozen(false), [projectId, source, mode])
  function place(x,y) {
    const rect = card.current.getBoundingClientRect()
    set({ left:clamp(x,5,innerWidth-rect.width-5), top:clamp(y,5,innerHeight-rect.height-5) })
  }
  useEffect(() => {
    const fit = () => {
      const rect = card.current.getBoundingClientRect()
      place(rect.x,rect.y)
    }
    window.addEventListener('resize',fit)
    return () => window.removeEventListener('resize',fit)
  }, [])
  return createPortal(<section aria-label="Pinned visualizer" className="floating-monitor" ref={card} style={point}>
    <div className="float-bar">
      <button className="float-grip" aria-label="Move visualizer" data-tip="Drag to move this display or use the arrow keys."
        onPointerDown={e => {
          const rect = card.current.getBoundingClientRect()
          drag.current = [e.clientX-rect.x,e.clientY-rect.y]
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={e => { if (drag.current) place(e.clientX-drag.current[0],e.clientY-drag.current[1]) }}
        onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={e => {
          const delta = {ArrowLeft:[-18,0],ArrowRight:[18,0],ArrowUp:[0,-18],ArrowDown:[0,18]}[e.key]
          if (!delta) return
          e.preventDefault()
          const rect = card.current.getBoundingClientRect()
          place(rect.x + delta[0],rect.y + delta[1])
        }}><GripHorizontal/></button>
      <SourceSelector pinned {...{ tracks, source, setSource }} />
      <select className="monitor-select" aria-label="Pinned display" value={mode} onChange={e => choose(e.target.value)}>
        {modes.map(m => <option key={m}>{m}</option>)}
      </select>
      <FreezeButton {...{ frozen, setFrozen }}/>
      <IconButton title="Open in dock" onClick={dock}><PanelBottom/></IconButton>
      <IconButton title="Unpin visualizer" onClick={close}><X/></IconButton>
    </div>
    <div className="viz"><Visualizer {...{ playing, mode, source, frozen, tracks }}/></div>
  </section>,document.body)
}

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
const descriptions = {
  Waves:'Waves respond to level', Scope:'Amplitude over time', Spectrum:'Frequency · Hz / dBFS',
  Spectrogram:'Frequency history · 20 Hz – 20 kHz', Events:'Played notes and hits · last 8 beats',
  'Pitch wheel':'Active pitch classes',
}
export function MonitorPanel({ children, playing, mode, source, frozen, tracks }) {
  const meter = useRef()
  return <>
    <div className="viz">{children}<Visualizer {...{ playing, mode, source, frozen, tracks, meter }}/></div>
    <div className="monitor-readout">
      <strong>{frozen ? 'Frozen' : playing ? 'Live' : 'Monitor'}</strong>
      <span>{descriptions[mode]}</span><code ref={meter} title="Peak and root mean square level of the selected analysis signal">Peak −∞ dBFS · RMS −∞ dBFS</code>
    </div>
  </>
}

export function Visualizer({ playing, mode, source, frozen, tracks, meter }) {
  const ref = useRef()
  const trackList = useRef(tracks)
  trackList.current = tracks
  useEffect(() => {
    if (frozen) return
    const canvas = ref.current,
      ctx = canvas.getContext('2d')
    let frame,
      then = 0,
      t = 0,
      energy = 0
    const data = new Uint8Array(2048)
    const samples = new Float32Array(2048)
    const bins = new Float32Array(1024)
    const drawEvents = eventHistory()
    let readAt = -Infinity
    function draw(now = 0, force = false) {
      if (!force && now - then < 32) {
        frame = requestAnimationFrame(draw)
        return
      }
      const delta = Math.min(60, now - then) / 1000
      then = now
      const { width: w, height: h } = canvas.getBoundingClientRect()
      if (!w || !h) return
      const dpr = Math.min(devicePixelRatio, 2)
      const W = Math.round(w * dpr),
        H = Math.round(h * dpr)
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W
        canvas.height = H
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const analyser = playing ? (source ? getChannelAnalyser(source) : getAnalyser()) : null
      if (meter?.current && now - readAt >= 90) {
        readAt = now
        if (analyser) analyser.getFloatTimeDomainData(samples)
        else samples.fill(0)
        meter.current.textContent = levels(samples)
      }
      if (mode === 'Events' || mode === 'Pitch wheel' || mode === 'Spectrogram') {
        const events = mode === 'Spectrogram' || !playing ? [] : getActiveEvents().filter(e => !source || e.trackId === source)
        if (mode === 'Pitch wheel' || force || !playing) ctx.clearRect(0,0,w,h)
        if (mode === 'Pitch wheel') wheel(ctx,w,h,events)
        else if (mode === 'Events') drawEvents(ctx,w,h,now,events,trackList.current,noteOf,480 / (getLiveBpm() || 120))
        else if (playing) spectrogram(ctx,w,h,dpr,analyser,data)
        if (playing) frame = requestAnimationFrame(draw)
        return
      }
      ctx.clearRect(0, 0, w, h)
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
          ctx.fillStyle='#233341'
          for (let x=0;x<10;x++) ctx.fillRect(x*w/10,0,1,h)
          for (let y=0;y<6;y++) ctx.fillRect(0,y*h/6,w,y===3?2:1)
          ctx.beginPath()
          ctx.lineWidth = 1.6
          for (let x = 0; x <= w; x++)
            ctx.lineTo(
              x,
              h * (0.5 - (count ? (data[Math.min(count - 1, Math.floor((count * x) / w))] - 128) / 280 : 0)),
            )
          ctx.stroke()
        } else {
          spectrum(ctx,w,h,analyser,bins,gradient)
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
  }, [playing, mode, source, frozen])
  return <canvas className="phase-waves" ref={ref} aria-label={mode + ' audio visualizer'} />
}
