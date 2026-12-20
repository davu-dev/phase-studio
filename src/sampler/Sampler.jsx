import { useWheelZoom } from '../ZoomControls'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Expand, Grid2X2, Piano, Play, Repeat2, Scaling, ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton, Modal } from '../ui'
import { baseName, clamp, cleanName, uid, unique } from '../project'
import { patchSlug, previewNote } from '../synth'
import { loadBuffer } from './buffers'
import { newInstrument, sliceZones, uniqueSlug } from './instrument'
import { keepSteps } from './chopper.js'
import { sampleRateRatio } from './voice'
import { canKeepDuration } from '../strudel/samplePlayback'
import { ranges, waveform } from './waveform'
import './sampler.css'

const noteNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const pitchName = hz => {
  const midi = Math.round(Math.log2(hz / 440) * 12 + 69)
  return noteNames[midi % 12] + (Math.floor(midi / 12) - 1)
}
const confident = root => root?.confidence >= .85
const rootText = root => root === undefined ? 'Listening for a steady pitch…'
  : root ? pitchName(root.hz) + ' · ' + root.hz.toFixed(2) + ' Hz · ' + Math.round(100 * root.confidence) + '% confidence'
    : 'No steady pitch detected'

export function useRecording(asset, readAsset, mediaRevision) {
  const [result, set] = useState({})
  useEffect(() => {
    const control = new AbortController()
    set({})
    loadBuffer(null, asset, readAsset, control.signal).then(buffer => {
      if (!control.signal.aborted) set({ buffer })
    }).catch(error => {
      if (!control.signal.aborted) set({ error: error.message })
    })
    return () => control.abort()
  }, [asset, readAsset, mediaRevision])
  return result
}

function usePitch(buffer, start, end) {
  const [root, set] = useState()
  useEffect(() => {
    set(undefined)
    if (!buffer) return
    let worker
    const timer = setTimeout(() => {
      worker = new Worker(new URL('./pitch.worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = e => { set(e.data); worker.terminate() }
      worker.onerror = () => { set(null); worker.terminate() }
      const samples = buffer.getChannelData(0).slice(start, end)
      worker.postMessage({ samples, rate: buffer.sampleRate }, [samples.buffer])
    }, 120)
    return () => { clearTimeout(timer); worker?.terminate() }
  }, [buffer, start, end])
  return root
}

export function MakeInstrument({ asset, voices, readAsset, close, save, trimFrames }) {
  const { buffer, error } = useRecording(asset, readAsset)
  const { start, end } = trimFrames ?? { start: 0, end: asset.frames }
  const root = usePitch(buffer, start, end)
  const [name, rename] = useState(() => unique(baseName(asset.name) || 'Sample', voices))
  const [manual, tune] = useState(null)
  const [confirmed, confirm] = useState(false)
  const [failure, fail] = useState('')
  const hz = manual ?? (confident(root) ? +root.hz.toFixed(2) : 220)
  const raw = patchSlug(name)
  const slug = uniqueSlug(/^[a-z]/.test(raw) ? raw : 'sample_' + raw.slice(0, 57), voices)
  const weak = root !== undefined && !confident(root)
  return <Modal title="Make instrument" onClose={close} width={450}>
    <form onSubmit={e => {
      e.preventDefault()
      try {
        const instrument = newInstrument(asset, unique(cleanName(name), voices), slug, Number(hz), uid())
        if (trimFrames) Object.assign(instrument, ranges(instrument, trimFrames))
        save(instrument)
      } catch (e) { fail(e.message) }
    }}>
      <label className="field">Instrument name
        <input data-initial required maxLength="72" value={name} onChange={e => rename(e.target.value)} />
      </label>
      <p className="sample-selector">Use <code>.s("{slug}")</code> in your pattern.</p>
      <small>{asset.name} · {((end - start) / asset.sampleRate).toFixed(2)} s</small>
      {error ? <p className="failure" role="alert">{error}</p> : <>
        <p role="status">{rootText(root)}</p>
        <label className="dialog-line">Root frequency (Hz)
          <input type="number" step="any" min="8" max="22000" required value={hz}
            onChange={e => tune(e.target.value)} />
        </label>
        {weak && <>
          <p>Set the original pitch. For a drum, use the pitch that should play the recording at its original speed.</p>
          <label className="dialog-line">Confirm manual root
            <input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />
          </label>
        </>}
      </>}
      {failure && <p className="failure" role="alert">{failure}</p>}
      <footer>
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button className="primary" disabled={root === undefined || (weak && !confirmed)}>
          <Piano />Create instrument
        </button>
      </footer>
    </form>
  </Modal>
}

export function NumberField({ label, value, change, min = 0, max, step = 1, disabled }) {
  const [draft, set] = useState(null)
  return <label>{label}
    <input type="number" value={draft ?? value} min={min} max={max} step={step} disabled={disabled}
      onFocus={e => e.target.select()} onChange={e => set(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
        if (e.key === 'Escape' && draft !== null) { e.preventDefault(); set(null) }
      }}
      onBlur={() => {
        if (draft) {
          const next = clamp(step === 1 ? Math.round(+draft) : +draft, min, max)
          if (next !== value) change(next)
        }
        set(null)
      }} />
  </label>
}

export function WaveEditor({ buffer, instrument: p, asset, edit, trimFrames, changeTrim, children }) {
  const canvas = useRef()
  const draw = useMemo(() => waveform(buffer), [buffer])
  const [zoom, setZoom] = useState(1)
  const [offset, pan] = useState(0)
  const { frames, sampleRate } = asset
  const width = Math.ceil(frames / zoom)
  const left = Math.min(offset, frames - width)
  const trim = trimFrames ?? p.trimFrames, loop = p?.loopFrames
  const size = trim.end - trim.start
  const sustain = p?.mode === 'sustain'
  const trimTo = changeTrim ?? (next => edit(ranges(p, next)))
  const stamp = frame => (frame / sampleRate).toFixed(3) + ' s'
  const x = frame => 100 * (frame - left) / width + '%'
  useEffect(() => {
    const node = canvas.current
    const observer = new ResizeObserver(() => draw(node, left, left + width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [draw, left, width])
  const display = useRef()
  useWheelZoom(display, (closer, x, pixels) => {
    if (closer ? width <= 64 : zoom === 1) return
    const next = closer ? zoom * 2 : zoom / 2
    pan(Math.max(0,Math.round(left + x / pixels * (width - Math.ceil(frames / next)))))
    setZoom(next)
  })
  function magnify(next) {
    const center = zoom === 1 ? (trim.start + trim.end) / 2 : left + width / 2
    pan(Math.max(0, Math.round(center - frames / next / 2)))
    setZoom(next)
  }
  const handles = [
    ['Trim start', trim.start, 0, trim.end - 1, start => trimTo({ ...trim, start })],
    ['Trim end', trim.end, trim.start + 1, frames, end => trimTo({ ...trim, end })],
    ...(sustain ? [
      ['Loop start', loop.start, trim.start, loop.end - 1, start => edit(ranges(p, trim, { ...loop, start }))],
      ['Loop end', loop.end, loop.start + 1, trim.end, end => edit(ranges(p, trim, { ...loop, end }))],
    ] : []),
  ]
  const fields = handles.map(([label, value, min, max, change]) =>
    <NumberField key={label} {...{ label, value, min, max, change }} />)
  return <section className="wave-editor">
    <header>
      <AudioLines /><strong title={asset.name}>{asset.name}</strong><small>{sampleRate / 1000} kHz · {stamp(size)}</small>
      <div className="spacer" />
      <IconButton title={p ? 'Zoom out' : 'Zoom waveform out'} disabled={zoom === 1} onClick={() => magnify(zoom / 2)}><ZoomOut /></IconButton>
      <code>{zoom}×</code>
      <IconButton title={p ? 'Zoom in' : 'Zoom waveform in'} disabled={width <= 64} onClick={() => magnify(zoom * 2)}><ZoomIn /></IconButton>
      <IconButton title="Fit recording" onClick={() => magnify(1)}><Expand /></IconButton>
    </header>
    <div className="wave-display" ref={display}>
      <canvas ref={canvas} aria-label="Original waveform" />
      <div className="trim-mask" style={{ right: 'calc(100% - ' + x(trim.start) + ')' }} />
      <div className="trim-mask" style={{ left: x(trim.end) }} />
      {sustain && <div className="loop-overlay" style={{ left: x(loop.start), width: ((loop.end - loop.start) / width * 100) + '%' }} />}
      {p?.zones.map(zone => <i key={zone.slug} style={{ left: x(zone.trimFrames.start) }} />)}
      {handles.map(([label, value, min, max, change], i) =>
        value >= left && value <= left + width && <button key={label}
          className={'wave-handle ' + (i < 2 ? 'trim' : 'loop') + (i % 2 ? ' end' : '')}
          style={{ left: x(value) }} title={label + ' · ' + value} aria-label={label + ' handle'}
          role="slider" aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
          aria-valuetext={stamp(value) + ' · frame ' + value}
          onKeyDown={e => {
            const step = e.shiftKey ? 100 : 1
            const next = { ArrowLeft: value - step, ArrowRight: value + step, Home: min, End: max }[e.key]
            if (next == null) return
            e.preventDefault()
            change(clamp(next, min, max))
          }}
          onPointerDown={e => {
            const button = e.currentTarget
            button.setPointerCapture(e.pointerId)
            const start = e.clientX
            const pixels = canvas.current.clientWidth
            button.onpointermove = move => {
              const next = value + Math.round((move.clientX - start) / pixels * width)
              change(clamp(next, Math.max(min, left), Math.min(max, left + width)))
            }
            button.onlostpointercapture = () => { button.onpointermove = null }
          }}><span>{i < 2 ? i ? 'OUT' : 'IN' : <Repeat2 />}</span></button>)}
    </div>
    <div className="wave-scale">
      <small>{stamp(left)}</small>
      {zoom > 1 ? <input aria-label="Waveform position" type="range" min={0} max={frames - width}
        value={left} onChange={e => pan(+e.target.value)} /> : <small>Drag the handles or enter frame numbers below</small>}
      <small>{stamp(left + width)}</small>
    </div>
    <div className="sampler-controls">
      {fields.slice(0, 2)}
      {children ?? <>
        <NumberField label="Fade in" value={p.fadeInFrames} max={size} change={fadeInFrames => edit({ fadeInFrames })} />
        <NumberField label="Fade out" value={p.fadeOutFrames} max={size} change={fadeOutFrames => edit({ fadeOutFrames })} />
        <button aria-pressed={p.reverse} onClick={() => edit({ reverse: !p.reverse })}>Reverse</button>
        <button aria-pressed={p.normalize} onClick={() => edit({ normalize: !p.normalize })}>Normalize</button>
      </>}
    </div>
    {p && <div className="sampler-controls play-mode">
      {['one-shot', 'sustain'].map((mode, i) =>
        <button key={mode} aria-pressed={mode === p.mode} onClick={() => edit({ mode })}>{i ? 'Sustain' : 'One-shot'}</button>)}
      {sustain ? <>
        {fields.slice(2)}
        <NumberField label="Crossfade" value={p.crossfadeFrames} max={Math.floor((loop.end - loop.start) / 2)}
          change={crossfadeFrames => edit({ crossfadeFrames })} />
      </> : <small>Plays once. Choose Sustain to loop while you hold a key.</small>}
    </div>}
  </section>
}

export default function Sampler({ asset, instrument: p, edit, voices, readAsset, modal, Keyboard, mediaRevision, openSampler, bpm, workshop }) {
  const { buffer, error } = useRecording(asset, readAsset, mediaRevision)
  const { start, end } = p.trimFrames
  const root = usePitch(buffer, start, end)
  const seconds = (end - start) / asset.sampleRate
  const supportsKeepDuration = canKeepDuration(p.mode, seconds)
  const keepingDuration = p.keepDuration && supportsKeepDuration
  const duration = hz => (seconds / (keepingDuration ? 1 : sampleRateRatio(hz, p.rootHz, p.fineCents))).toFixed(3)
  const keyboard = { ...voices.find(v => v.slug === p.slug), buffer }
  function slice(count) {
    const zones = sliceZones(p, count, voices).map((zone, i) => {
      const fx = p.zones[i]?.padFx
      return fx ? { ...zone, padFx:fx } : zone
    })
    edit({ zones, ...(p.steps && { steps:keepSteps(p.steps, zones) }) })
  }
  if (error) return <p role="alert" className="failure">{error}</p>
  if (!buffer) return <p role="status">Loading {asset.name}…</p>
  return <>
    <div className="sampler">
      <WaveEditor {...{ buffer, instrument: p, asset, edit }} />
      <div className="sampler-tools">
        <button aria-label="Key map" onClick={() => openSampler('keymap', buffer)}><Piano />Key map
          {!!p.keymap?.length && <span>{p.keymap.length}</span>}</button>
        <button onClick={() => openSampler('stretch', buffer)}><Scaling />Pitch and time</button>
        <button onClick={() => openSampler('chopper', buffer)}><Grid2X2 />Chopper</button>
      </div>
      <section className="tuning">
        <header><h3>Tuning · {pitchName(p.rootHz)}</h3>
          <button disabled={!confident(root)} onClick={() => edit({ rootHz: +root.hz.toFixed(2) })}>Use estimate</button>
        </header>
        <small>{rootText(root)}</small>
        <div className="sampler-controls">
          <NumberField label="Root Hz" value={p.rootHz} min={8} max={22000} step={.01} change={rootHz => edit({ rootHz })} />
          <NumberField label="Fine cents" value={p.fineCents} min={-100} max={100} change={fineCents => edit({ fineCents })} />
        </div>
        <label className="dialog-line">
          <span>Keep duration<small>Change pitch without speeding up or slowing down the recording.</small></span>
          <input type="checkbox" checked={!!p.keepDuration} disabled={!supportsKeepDuration && !p.keepDuration}
            onChange={e => edit({ keepDuration:e.target.checked })} />
        </label>
        <small>Available for one-shots up to 2 seconds. Longer key-map recordings and Sustain use classic playback.</small>
        <small>Primary · A3 {duration(220)} s · A4 {duration(440)} s</small>
      </section>
      <section className="amp">
        <header><h3>Volume envelope</h3><small>Times in seconds</small></header>
        <div className="sampler-controls">
          {Object.entries(p.adsr).map(([key, value]) => <NumberField key={key}
            label={key[0].toUpperCase() + key.slice(1)} value={value} step={.001} max={key === 'sustain' ? 1 : 16}
            change={next => edit({ adsr: { ...p.adsr, [key]: next } })} />)}
        </div>
      </section>
      <section className="pads">
        <header><h3>Slice pads</h3>
          <select aria-label="Slice pads" title="Divide trim into equal pads" value={p.zones.length}
            onChange={e => slice(+e.target.value)}>
            {![0, 2, 4, 8, 16].includes(p.zones.length) && <option disabled>{p.zones.length}</option>}
            {[0, 2, 4, 8, 16].map(n => <option key={n} value={n} disabled={n > end - start}>{n || 'Off'}</option>)}
          </select>
        </header>
        {p.zones.length ? <div className="pad-grid">{p.zones.map(({ slug }, i) =>
          <button key={slug} title={slug} aria-label={'Play ' + slug} onClick={() => {
            const pad = voices.find(v => v.slug === slug)
            previewNote(pad.assetId === p.assetId ? { ...pad, buffer } : pad)()
          }}><Play size={14} />{i + 1}</button>)}</div>
          : <small>Choose a pad count to split the selection into equal hits. Play each in Drums, Piano Roll or code.</small>}
        {!!p.zones.length && <small>First pad · <code>{p.zones[0].slug}</code></small>}
      </section>
    </div>
    <Keyboard patch={keyboard} modal={modal} bpm={bpm} workshop={workshop} />
  </>
}
