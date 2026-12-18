import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, ChartNoAxesColumn, Copy, Pencil, Play, Plus, Redo2, RotateCcw, Square, Trash2, Undo2 } from 'lucide-react'
import { Modal } from '../ui'
import { clamp } from '../project'
import { newPatch, previewNote, stopPreview, updatePreview, waveSamples } from '../synth'
import { NumberField, useRecording } from '../sampler/Sampler'
import { waveform } from '../sampler/waveform'
import { estimateCycle, extractCycle, harmonics, normalize, setHarmonic } from './waves'
import './waveEditor.css'

const sine = () => Array.from(waveSamples({ table: 'Basic', position: 0 }))
const positionOf = (index, frames) => index / Math.max(1, frames.length - 1)

function startEdit(osc) {
  const frames = osc.table === 'Custom' ? osc.frames
    : Array.from({ length: 4 }, (_, i) => Array.from(waveSamples({ table: osc.table, position: i / 3 })))
  return {
    osc: { bend: 0, fold: 0, skew: 0, sync: 1, ...osc, table: 'Custom', frames },
    originals: frames,
    active: Math.round((frames.length - 1) * osc.position),
  }
}

function Wave({ samples, label, ...props }) {
  const d = Array.from(samples, (y, i) => (i ? 'L' : 'M') + i + ' ' + (50 - 47 * y).toFixed(2)).join('')
  return <svg viewBox="0 0 255 100" preserveAspectRatio="none" role="img" aria-label={label}
    aria-hidden={label ? undefined : true} {...props}>
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
  </svg>
}

function Draw({ frame, replace, reset }) {
  const stroke = useRef()
  const [sample, select] = useState(0)
  function paint(e) {
    const pen = stroke.current
    if (!pen || pen.id !== e.pointerId) return
    const box = e.currentTarget.getBoundingClientRect()
    const x = clamp(Math.round((e.clientX - box.left) / box.width * 255), 0, 255)
    const y = clamp((.5 - (e.clientY - box.top) / box.height) / .47, -1, 1)
    const next = pen.data.slice()
    // Interpolate any samples skipped between consecutive pointer events.
    const span = Math.abs(x - (pen.x ?? x))
    for (let i = 1; i < span; i++) next[pen.x + i * Math.sign(x - pen.x)] = pen.y + i / span * (y - pen.y)
    next[x] = y
    Object.assign(pen, { x, y, data: next })
    select(x)
    replace(next, pen)
  }
  return <>
    <div className="wt-grid wt-draw">
      <Wave samples={frame} label="Draw waveform" tabIndex={-1} onPointerDown={e => {
        if (e.button || !e.isPrimary) return
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        stroke.current = { id: e.pointerId, data: frame }
        paint(e)
      }} onPointerMove={paint} onLostPointerCapture={() => { stroke.current = null }} />
      <i style={{ left: sample * 100 / 255 + '%', top: 50 - 47 * frame[sample] + '%' }} />
    </div>
    <div className="wt-row wt-fields">
      <NumberField label="Sample" value={sample} max={255} change={select} />
      <NumberField label="Amplitude" value={+frame[sample].toFixed(4)} min={-1} max={1} step={.001}
        change={value => replace(frame.map((v, i) => i === sample ? value : v))} />
      <span className="spacer" />
      <button onClick={() => replace(normalize(frame))}>Normalize</button>
      <button onClick={reset}><RotateCcw />Reset frame</button>
    </div>
    <small>Drag to draw a cycle, or set the amplitude of any of its 256 samples.</small>
  </>
}

// A drag or held key is one undoable gesture. Keep the original harmonic
// spectrum during the drag so interim normalization cannot accumulate.
function Slider({ label, value, min = 0, max = 1, change, step = .01 }) {
  const gesture = useRef()
  const end = () => { gesture.current = null }
  return <input type="range" aria-label={label} {...{ min, max, step, value }}
    onPointerDown={e => {
      e.currentTarget.setPointerCapture(e.pointerId)
      gesture.current = {}
    }}
    onLostPointerCapture={end} onKeyDown={() => { gesture.current ??= {} }} onKeyUp={end}
    onBlur={end} onChange={e => change(+e.target.value, gesture.current)} />
}

function Harmonics({ frame, replace }) {
  const [order, set] = useState(1)
  const first = 16 * Math.floor((order - 1) / 16)
  const values = useMemo(() => harmonics(frame, 127), [frame])
  return <>
    <div className="wt-bars">
      {values.slice(first, first + 16).map((v, i) => <label key={first + i}
        style={{ '--fill': Math.min(100, v * Math.PI * 25) + '%' }}
        title={'Harmonic ' + (first + i + 1) + ' · ' + v.toFixed(3)}>
        <Slider label={'Harmonic ' + (first + i + 1)} value={v} max={4 / Math.PI} step={.001} change={(value, drag) => {
          if (drag) drag.original ??= frame
          set(first + i + 1)
          replace(setHarmonic(drag?.original ?? frame, first + i + 1, value), drag)
        }} />
        <span aria-hidden="true">{first + i + 1}</span>
      </label>)}
    </div>
    <div className="wt-row wt-fields">
      <label>Range
        <select aria-label="Harmonic range" value={first} onChange={e => set(+e.target.value + 1)}>
          {Array.from({ length: 8 }, (_, i) => <option key={i} value={i * 16}>
            {i * 16 + 1}–{Math.min(127, (i + 1) * 16)}
          </option>)}
        </select>
      </label>
      <NumberField label="Harmonic" value={order} min={1} max={values.length} change={set} />
      <NumberField label="Magnitude" value={+values[order - 1].toFixed(4)} max={4 / Math.PI} step={.001}
        change={value => replace(setHarmonic(frame, order, value))} />
      <span className="spacer" /><Wave className="wt-mini" samples={frame} label="Harmonic waveform" />
    </div>
    <small>Adjust the fundamental and its overtones. Peaks above 1 are scaled down together.</small>
  </>
}

function Source({ asset, readAsset, mediaRevision, ...props }) {
  const { buffer, error } = useRecording(asset, readAsset, mediaRevision)
  if (error) return <small role="alert">{error}</small>
  if (!buffer) return <small role="status">Loading recording…</small>
  if ((props.initialRange ? props.initialRange.end - props.initialRange.start : buffer.length) < 2)
    return <small role="alert">Select at least two samples inside the recording.</small>
  return <Extract {...props} buffer={buffer} />
}

function Extract({ buffer, initialRange, useCycle, audition, playing, captureActive, stop }) {
  const canvas = useRef()
  const drag = useRef()
  const draw = useMemo(() => waveform(buffer), [buffer])
  const { start: left, end: right } = initialRange ?? { start: 0, end: buffer.length }
  const find = start => estimateCycle(buffer, start, right)
  const limit = Math.min(buffer.sampleRate, right - left)
  const [selection, set] = useState(() => find(left) ?? { start: left, end: Math.min(right, left + 256), missing: true })
  const { start, end, hz } = selection
  const count = end - start
  const { frame, error } = useMemo(() => {
    try { return { frame: extractCycle(buffer, start, end, false) } }
    catch (e) { return { error: e.message } }
  }, [buffer, start, end])
  useLayoutEffect(() => {
    const node = canvas.current
    const observer = new ResizeObserver(() => draw(node, left, right))
    observer.observe(node)
    return () => observer.disconnect()
  }, [draw, left, right])
  function select(start, length) {
    if (playing === 'cycle') stop()
    length = clamp(length, 2, limit)
    start = clamp(start, left, right - length)
    set({ start, end: start + length })
  }
  function index(e) {
    const box = e.currentTarget.getBoundingClientRect()
    return clamp(Math.round(left + (right - left) * (e.clientX - box.left) / box.width), left, right)
  }
  return <>
    <div className="wt-source">
      <canvas ref={canvas} aria-label="Recording waveform" onPointerDown={e => {
        if (e.button || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const frame = index(e)
        drag.current = { id: e.pointerId, frame, x: e.clientX }
        select(frame, count)
      }} onPointerMove={e => {
        const d = drag.current
        if (d?.id !== e.pointerId || Math.abs(e.clientX - d.x) < 3) return
        const frame = index(e)
        if (frame !== d.frame) select(Math.min(frame, d.frame), Math.abs(frame - d.frame))
      }} onLostPointerCapture={() => { drag.current = null }} />
      <i style={{ left: (start - left) * 100 / (right - left) + '%', width: count * 100 / (right - left) + '%' }} />
    </div>
    <div className="wt-row wt-fields">
      <NumberField label="Start frame" value={start} min={left} max={right - count} change={v => select(v, count)} />
      <NumberField label="Length (frames)" value={count} min={2} max={Math.min(right - start, limit)} change={v => select(start, v)} />
      <button onClick={() => { stop(); set(find(start) ?? { start, end, missing: true }) }}>Find cycle</button>
      <small role="status">{hz ? '≈ ' + hz.toFixed(1) + ' Hz' : selection.missing ? 'No steady pitch' : 'Manual'}</small>
    </div>
    <div className="wt-row">
      {frame && <Wave samples={frame} className="wt-mini" label="Selected cycle" />}
      <span className="spacer" />
      <button disabled={captureActive || !frame} onClick={() => audition(frame)}>
        {playing === 'cycle' ? <><Square />Stop cycle</> : <><Play />Play cycle</>}
      </button>
      <button className="primary" disabled={!frame} onClick={() => useCycle(frame)}>Use cycle</button>
    </div>
    {error ? <small role="alert">{error}</small>
      : <small>Click to move the start or drag up to 1 s. Use cycle fits the selection into one frame.</small>}
  </>
}

function solo(osc) {
  const base = newPatch('Wave preview')
  return {
    ...base, oscA: { ...osc, enabled: true, octave: 0, semitone: 0, fine: 0, level: .8,
      lfo: 0, env: 0, fm: 0, voices: 1 },
    oscB: { ...base.oscB, enabled: false }, cutoff: 20000, resonance: 0, envAmount: 0,
    width: 0, reverb: 0, delay: 0, drive: 0, sustain: 1, release: .04,
  }
}

const modes = { Draw: Pencil, Harmonics: ChartNoAxesColumn, Extract: AudioLines }
const shapes = [
  ['position', 'Morph', 0, 1], ['bend', 'Bend', -1, 1], ['fold', 'Fold', 0, 1],
  ['skew', 'Skew', -1, 1], ['sync', 'Sync', 1, 8],
]

export default function WaveEditor({ patch, field, assets, readAsset, mediaRevision, save, close,
  initialAssetId, initialRange, captureActive = false }) {
  const [history, set] = useState(() => ({ past: [], present: startEdit(patch[field]), future: [] }))
  const { past, present, future } = history
  const { osc, active, originals } = present
  const { frames } = osc
  const frame = frames[active]
  const [mode, switchTo] = useState(initialAssetId ? 'Extract' : 'Draw')
  const [sourceId, select] = useState(initialAssetId ?? assets[0]?.id)
  const asset = assets.find(a => a.id === sourceId)
  const [error, fail] = useState('')
  const [note, pitch] = useState(60)
  const [full, mix] = useState(false)
  const [playing, show] = useState(null)
  const release = useRef()
  const timer = useRef()
  const preview = useMemo(() => full ? { ...patch, [field]: osc } : solo(osc), [patch, field, full, osc])
  const output = useMemo(() => waveSamples(full ? osc : preview.oscA), [full, osc, preview])
  const needsCycle = initialAssetId && frames.every((f, i) => f === originals[i])

  function stop() {
    clearTimeout(timer.current)
    if (release.current) {
      release.current()
      release.current = null
      stopPreview()
    }
    show(null)
  }
  useEffect(() => {
    window.addEventListener('blur', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('blur', stop)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [])
  useEffect(() => { if (captureActive) stop() }, [captureActive])
  useEffect(() => {
    if (playing === 'note') {
      try { updatePreview(preview) }
      catch (e) { stop(); fail(e.message) }
    }
  }, [preview, playing])
  function audition(cycle) {
    const kind = cycle ? 'cycle' : 'note'
    stop()
    if (playing === kind) return
    fail('')
    try {
      const voice = cycle ? solo({ ...osc, frames: [cycle], position: 0, sync: 1, bend: 0, fold: 0, skew: 0 }) : preview
      release.current = previewNote(voice, note)
      show(kind)
      timer.current = setTimeout(stop, 8000)
    } catch (e) { fail(e.message) }
  }
  function edit(changes, index = active, gesture, initial = originals) {
    fail('')
    set(h => ({
      past: gesture && h.gesture === gesture ? h.past : [...h.past.slice(-63), h.present],
      present: { osc: { ...osc, ...changes }, active: index, originals: initial }, future: [], gesture,
    }))
  }
  function travel(redo) {
    if (redo ? !future.length : !past.length) return
    fail('')
    set(redo ? { past: [...past, present], present: future[0], future: future.slice(1) }
      : { past: past.slice(0, -1), present: past.at(-1), future: [present, ...future] })
  }
  function changeFrames(next, index, gesture, initial) {
    edit({ frames: next, position: positionOf(index, next) }, index, gesture, initial)
  }
  function replace(value, gesture) {
    changeFrames(frames.map((f, i) => i === active ? value : f), active, gesture)
  }
  function add(value, reset = value) {
    const next = frames.slice(), initial = originals.slice()
    next.splice(active + 1, 0, value)
    initial.splice(active + 1, 0, reset)
    changeFrames(next, active + 1, null, initial)
  }
  function remove() {
    const exceptActive = (_, i) => i !== active
    changeFrames(frames.filter(exceptActive), Math.min(active, frames.length - 2), null, originals.filter(exceptActive))
  }
  function choose(next) {
    if (playing === 'cycle') stop()
    switchTo(next)
  }
  function submit() {
    stop()
    try { save(osc) } catch (e) { fail(e.message) }
  }
  return <Modal title={'Wave editor · Oscillator ' + field[3]} width={900} onClose={close}>
    <div className="wt-editor" onKeyDown={e => {
      if (!(e.ctrlKey || e.metaKey) || e.target.type === 'number') return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      travel(key === 'y' || e.shiftKey)
    }}>
      <div className="wt-row">
        {Object.entries(modes).map(([name, Icon]) =>
          <button key={name} aria-pressed={mode === name} onClick={() => choose(name)}><Icon />{name}</button>)}
        <span className="spacer" />
        <button onClick={() => travel(false)} disabled={!past.length}><Undo2 />Undo</button>
        <button onClick={() => travel(true)} disabled={!future.length}><Redo2 />Redo</button>
      </div>
      <div className="wt-work">
        <section aria-label="Frame editor">
          {mode === 'Draw' ? <Draw key={active} {...{ frame, replace }}
            reset={() => replace(originals[active])} />
            : mode === 'Harmonics' ? <Harmonics {...{ frame, replace }} />
            : !assets.length ? <small>Import or record a sample in the Sample library to extract a cycle.</small>
            : <>
              <label className="wt-recording">Recording
                <select value={sourceId} onChange={e => { stop(); select(e.target.value) }}>
                  {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              {asset && <Source key={asset.id} {...{ asset, readAsset, mediaRevision, audition, playing, stop, captureActive }}
                initialRange={asset.id === initialAssetId ? initialRange : undefined}
                useCycle={value => { replace(value); choose('Draw') }} />}
            </>}
        </section>
        <section aria-label="Oscillator output" className="wt-output">
          <div className="wt-row"><strong>Output</strong><span className="spacer" /><small>Oscillator {field[3]}</small></div>
          <Wave className="wt-grid" label="Processed waveform" samples={output} />
          {shapes.map(([key, label, min, max]) =>
            <label key={key}>{label}
              <Slider {...{ label, min, max }} value={osc[key]} change={(value, drag) => edit({ [key]: value }, active, drag)} />
              <output>{key === 'sync' ? osc[key].toFixed(2) + '×' : Math.round(100 * osc[key]) + '%'}</output>
            </label>)}
        </section>
      </div>
      <div className="wt-row">
        <strong>Frame {active + 1} of {frames.length}</strong><span className="spacer" />
        <button disabled={frames.length === 8} onClick={() => add(sine())}><Plus />Add frame</button>
        <button disabled={frames.length === 8} onClick={() => add(frame, originals[active])}><Copy />Clone frame</button>
        <button disabled={frames.length === 1} onClick={remove}><Trash2 />Remove frame</button>
      </div>
      <div className="wt-frames" role="group" aria-label="Wavetable frames">
        {frames.map((f, i) => <button key={i} aria-label={'Frame ' + (i + 1)} aria-pressed={i === active}
          onClick={() => edit({ position: positionOf(i, frames) }, i)}>
          {i + 1}<Wave samples={f} />
        </button>)}
      </div>
      {needsCycle && <small role="status">Choose Use cycle to replace frame {active + 1}, or draw a waveform before saving.</small>}
      {error && <div role="alert" className="failure">{error}</div>}
      <footer>
        <button onClick={() => audition()} disabled={captureActive} aria-label={playing === 'note' ? 'Stop note' : 'Play note'}>
          {playing === 'note' ? <><Square />Stop note</> : <><Play />Play note</>}
        </button>
        <select aria-label="Preview pitch" value={note} onChange={e => { stop(); pitch(+e.target.value) }}>
          {[2, 3, 4, 5, 6].map(o => <option key={o} value={12 * (o + 1)}>C{o}</option>)}
        </select>
        <button aria-pressed={full} onClick={() => { stop(); mix(!full) }}>Full patch</button>
        <span className="spacer" />
        <button className="secondary" onClick={close}>Cancel</button>
        <button className="primary" onClick={submit} disabled={!!needsCycle}>Save wavetable</button>
      </footer>
    </div>
  </Modal>
}
