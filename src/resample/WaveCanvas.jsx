import { useWheelZoom } from '../ZoomControls'
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Expand, Plus, Scan, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton } from '../ui'
import { waveform } from '../sampler/waveform'
import { addPoint, clamp, interval, movePoint, stroke, widestGap } from './waveEdit'
import './waveCanvas.css'

function fieldValue(n, precision) {
  return +n.toFixed(precision)
}

function Field({ label, value, min, max, step = 1, set }) {
  const [draft, write] = useState(null)
  return <label>{label}
    <input type="number" value={draft ?? value} min={min} max={max} step={step}
      onFocus={e => e.target.select()} onChange={e => write(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
        if (e.key === 'Escape') { e.preventDefault(); write(null) }
      }}
      onBlur={() => {
        if (draft && Number.isFinite(+draft)) set(clamp(step === 1 ? Math.round(+draft) : +draft, min, max))
        write(null)
      }} />
  </label>
}

// Rasterize once at analysis resolution. Pan and zoom use drawImage on
// this cached bitmap without recomputing spectral bins during drag.
function heatmap({ width, height, data }) {
  const image = document.createElement('canvas')
  image.width = width
  image.height = height
  const ctx = image.getContext('2d')
  const pixels = ctx.createImageData(width, height)
  const colors = [[13,16,25], [47,37,96], [44,126,164], [99,226,193], [255,227,147]]
  for (let i = 0; i < data.length; i++) {
    const value = clamp(data[i], 0, 1) * (colors.length - 1)
    const k = Math.min(colors.length - 2, Math.floor(value))
    const dst = 4 * ((height - 1 - Math.floor(i / width)) * width + i % width)
    for (let c = 0; c < 3; c++) pixels.data[dst + c] = colors[k][c] + (colors[k + 1][c] - colors[k][c]) * (value - k)
    pixels.data[dst + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return image
}

function AudioPlot({ audio, spectrum, spectral, left, width }) {
  const ref = useRef()
  const { channels } = audio
  const length = channels[0].length
  const draw = useMemo(() => waveform({
    length, numberOfChannels: channels.length, getChannelData: index => channels[index],
  }), [channels, length])
  const image = useMemo(() => spectrum && heatmap(spectrum), [spectrum])
  useLayoutEffect(() => {
    const canvas = ref.current
    function paint() {
      if (!spectral) return draw(canvas, left, left + width)
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(canvas.clientWidth * ratio)
      canvas.height = Math.round(canvas.clientHeight * ratio)
      if (image) canvas.getContext('2d').drawImage(image, left / length * image.width, 0,
        width / length * image.width, image.height, 0, 0, canvas.width, canvas.height)
    }
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    paint()
    return () => observer.disconnect()
  }, [draw, image, spectral, length, left, width])
  return <canvas ref={ref} role="img" aria-label={spectral ? 'Spectrogram' : 'Audio waveform'} />
}

const hints = {
  select: 'Drag to select audio. Move either edge to trim the selection.',
  gain: 'Draw a gain curve or drag a point. The dashed line is 0 dB.',
  pitch: 'Draw a pitch curve or drag a point. The dashed line is the original pitch.',
  warp: 'Drag to move audio in time. Top handles mark the source, bottom handles the destination.',
  spectrum: 'Drag a rectangle to select time and frequency. Low frequencies are at the bottom.',
}

export default function WaveCanvas({ audio, range, setRange, mode, points = [], setPoints,
  band, setBand, cursor, spectrum, splits = [], targetFrames }) {
  const drag = useRef()
  const [view, setView] = useState(null)
  const [active, setActive] = useState(0)
  const { rate } = audio
  const length = audio.channels[0].length
  const nyquist = Math.floor(rate / 2)
  const [low, high] = band ?? [0, nyquist]
  const spectral = mode === 'spectrum', warp = mode === 'warp'
  const envelope = mode === 'gain' || mode === 'pitch'
  const curve = envelope || warp
  const bottom = mode === 'gain' ? -36 : -12
  const units = mode === 'gain' ? 'dB' : 'st'
  const { start, end } = range
  const span = end - start
  const warpGrid = warp && { x: span, y: targetFrames > 0 ? Math.round(targetFrames) : span }
  const full = warp && Math.min(warpGrid.x, warpGrid.y) <= points.length + 1
  const width = Math.min(view?.width ?? length, length)
  const left = clamp(view?.left ?? 0, 0, length - width)
  const right = left + width
  const index = clamp(active, 0, Math.max(0, points.length - 1))
  const current = points[index]
  const position = frame => 100 * (frame - left) / width
  const xAt = x => position(start + x * span)
  const yAt = y => 100 * (12 - y) / (12 - bottom)
  const percent = value => value + '%'
  const map = point => xAt(point.x) + ',' + yAt(point.y)
  const outline = envelope && [{ x: 0, y: points[0]?.y ?? 0 }, ...points, { x: 1, y: points.at(-1)?.y ?? 0 }]
  const plot = useRef()
  useWheelZoom(plot, (closer, x, pixels) => {
    const next = clamp(closer ? Math.ceil(width / 2) : width * 2, 1, length)
    setView({ width:next, left: Math.round(left + x / pixels * (width - next)) })
  })
  function zoom(next) {
    const center = left <= start && end <= right ? (start + end) / 2 : left + width / 2
    setView({ width: clamp(next, 1, length), left: Math.round(center - next / 2) })
  }
  function choose({ points, index }) {
    setActive(index)
    setPoints(points)
  }
  function move(index, changes) {
    choose({ index, points: movePoint(points, index, { ...points[index], ...changes }, warpGrid) })
  }
  function remove(index) {
    setPoints(points.filter((_, i) => i !== index))
    setActive(Math.max(0, index - 1))
  }
  function locate(event) {
    const box = event.currentTarget.getBoundingClientRect()
    const frame = left + clamp((event.clientX - box.left) / box.width, 0, 1) * width
    const height = clamp((event.clientY - box.top) / box.height, 0, 1)
    const x = clamp((frame - start) / span, 0, 1)
    const y = fieldValue(12 - height * (12 - bottom), 1)
    return { frame: Math.round(frame), hz: Math.round(nyquist * (1 - height)), x, y, pixels: box.width * span / width }
  }
  function begin(event) {
    if (!event.isPrimary || event.button !== 0 || event.currentTarget.closest('fieldset:disabled')) return
    const { edge, handle, knot } = event.target.dataset
    const at = locate(event)
    if (!edge && knot == null && curve && (full || at.frame < start || at.frame > end)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const d = drag.current = { id: event.pointerId, edge, handle, ...at }
    if (edge) return
    if (knot != null) {
      d.index = +knot
      setActive(d.index)
    } else if (curve) {
      const point = { x: at.x, y: warp ? at.x : at.y }
      const next = addPoint(points, point, warpGrid)
      if (next.points === points) { drag.current = null; return }
      d.index = next.index
      d.handle = warp ? 'target' : 'draw'
      d.previous = next.points[next.index]
      d.ink = next.points
      choose(next)
    } else change(event)
  }
  function change(event) {
    const d = drag.current
    if (d?.id !== event.pointerId || event.currentTarget.closest('fieldset:disabled')) return
    const { frame, hz, x, y } = locate(event)
    if (d.edge === 'start') return setRange({ start: Math.min(frame, end - 1), end })
    if (d.edge === 'end') return setRange({ start, end: Math.max(frame, start + 1) })
    if (d.edge === 'low') return setBand([Math.min(hz, high - 1), high])
    if (d.edge === 'high') return setBand([low, Math.max(hz, low + 1)])
    if (d.handle === 'target') return move(d.index, { y: x })
    if (d.handle === 'source') return move(d.index, { x })
    if (d.handle === 'point') return move(d.index, { x, y })
    if (d.handle === 'draw') {
      const spacing = Math.max(1 / 256, 10 / d.pixels)
      const nearby = Math.abs(x - d.previous.x) < spacing && x !== 0 && x !== 1
      const next = stroke(d.ink, d.previous, { x: nearby ? d.previous.x : x, y }, spacing)
      d.previous = next.points[next.index]
      d.ink = next.points
      return choose(next)
    }
    const [a, b] = interval(d.frame, frame, length)
    setRange({ start: a, end: b })
    if (spectral) setBand(interval(d.hz, hz, nyquist))
  }
  function handle(point, i, part) {
    const key = part === 'target' ? 'y' : 'x'
    const x = xAt(point[key])
    if (x < 0 || x > 100) return null
    const label = part === 'target' ? 'Destination' : part === 'source' ? 'Source' : 'Point'
    return <button key={part} type="button" data-knot={i} data-handle={part}
      className="wc-knot" aria-label={label + ' ' + (i + 1)} aria-pressed={i === index}
      title={fieldValue(100 * point.x, 2) + '% · ' + (warp ? fieldValue(100 * point.y, 2) + '%' : point.y + ' ' + units)}
      style={{ left: percent(x), top: percent(warp ? key === 'x' ? 14 : 86 : yAt(point.y)) }}
      onClick={() => setActive(i)}
      onKeyDown={e => {
        const step = e.shiftKey ? .05 : .005
        if (e.key === 'Delete' || e.key === 'Backspace') remove(i)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
          move(i, { [key]: point[key] + (e.key === 'ArrowLeft' ? -step : step) })
        else if (!warp && ['ArrowUp', 'ArrowDown'].includes(e.key))
          move(i, { y: clamp(point.y + (e.key === 'ArrowUp' ? 1 : -1), bottom, 12) })
        else return
        e.stopPropagation()
        e.preventDefault()
      }} />
  }
  const atTime = tick => (tick / rate).toFixed(width / rate < .1 ? 5 : 3) + ' s'
  return <div className="wc-editor">
    <div className="wc-tools">
      <Field label="Start frame" value={start} min={0} max={end - 1} set={start => setRange({ start, end })} />
      <Field label="End frame" value={end} min={start + 1} max={length} set={end => setRange({ start, end })} />
      {spectral && <>
        <Field label="Low Hz" value={low} min={0} max={high - 1} set={v => setBand([v, high])} />
        <Field label="High Hz" value={high} min={low + 1} max={nyquist} set={v => setBand([low, v])} />
      </>}
      <div className="wc-zoom">
        <IconButton title="Zoom out" disabled={width >= length} onClick={() => zoom(width * 2)}><ZoomOut /></IconButton>
        <code>{fieldValue(length / width, 1)}×</code>
        <IconButton title="Zoom in" disabled={width === 1} onClick={() => zoom(Math.ceil(width / 2))}><ZoomIn /></IconButton>
        <IconButton title="Fit selection" onClick={() => setView({ left: start, width: span })}><Scan /></IconButton>
        <IconButton title="Show all" onClick={() => setView(null)}><Expand /></IconButton>
      </div>
    </div>
    <div className="wc-plot" ref={plot} data-mode={mode} onPointerDown={begin} onPointerMove={change}
      onLostPointerCapture={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) drag.current = null
      }}>
      <AudioPlot {...{ audio, spectral, spectrum, left, width }} />
      {spectral && !spectrum && <span className="wc-pending" role="status">Analyzing frequencies…</span>}
      {splits.filter(f => f > left && f < right).map(f => <i key={f} className="wc-split" style={{ left: percent(position(f)) }} />)}
      <div className="wc-selection" style={{ left: percent(position(start)), width: percent(100 * span / width),
        top: spectral ? percent(100 - high * 100 / nyquist) : 0, bottom: spectral ? percent(low * 100 / nyquist) : 0 }}>
        <i data-edge="start" /><i data-edge="end" />
        {spectral && <><i data-edge="low" /><i data-edge="high" /></>}
      </div>
      {curve && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {warp ? points.map(({ x, y }, i) => <line key={i} x1={xAt(x)} y1="14" x2={xAt(y)} y2="86" />)
          : <><line className="wc-neutral" x1="0" y1={yAt(0)} x2="100" y2={yAt(0)} />
            <polyline points={outline.map(map).join(' ')} /></>}
      </svg>}
      {curve && points.map((p, i) => <React.Fragment key={i}>
        {warp ? <>{handle(p, i, 'source')}{handle(p, i, 'target')}</> : handle(p, i, 'point')}
      </React.Fragment>)}
      {cursor != null && cursor >= left && cursor <= right && <i className="wc-cursor" style={{ left: percent(position(cursor)) }} />}
    </div>
    <div className="wc-axis">
      <span>{atTime(left)}</span>
      {width < length ? <input aria-label="Pan waveform" type="range" min={0} max={length - width} value={left}
        onChange={event => setView({ left: +event.target.value, width })} /> : <span>{atTime(length / 2)}</span>}
      <span>{atTime(right)}</span>
    </div>
    <small>{hints[mode]}</small>
    {curve && <div className="wc-tools">
      {current && <>
        <Field label={warp ? 'Source %' : 'Position %'} value={fieldValue(current.x * 100, 3)}
          min={0} max={100} step={.1} set={x => move(index, { x: x / 100 })} />
        <Field label={warp ? 'Destination %' : mode === 'pitch' ? 'Pitch (st)' : 'Gain (dB)'}
          value={warp ? fieldValue(current.y * 100, 3) : current.y} min={warp ? 0 : bottom} max={warp ? 100 : 12}
          step={.1} set={y => move(index, { y: warp ? y / 100 : y })} />
      </>}
      <button type="button" disabled={full} onClick={() => {
        const x = widestGap(points)
        choose(addPoint(points, { x, y: warp ? x : 0 }, warpGrid))
      }}><Plus />Add point</button>
      <IconButton title="Delete point" disabled={!current} onClick={() => remove(index)}><Trash2 /></IconButton>
      <button type="button" disabled={!points.length} onClick={() => { setActive(0); setPoints([]) }}>Clear points</button>
    </div>}
  </div>
}
