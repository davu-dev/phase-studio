import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus, Scissors, Square, Trash2, Undo2, AudioLines } from 'lucide-react'
import { Modal } from '../ui'
import { createSynth, previewNote, stopPreview } from '../synth'
import { liveContext, releaseAudio, startTransport } from '../liveAudio'
import { sampleSounds } from './instrument'
import { waveform } from './waveform'
import { cutZones, detectTransients, keepSteps, maxPads, moveMarker, patternCode, removePad, splitPad, stepCounts } from './chopper.js'
import { NumberField } from './Sampler'
import './chopper.css'

const clean = { semitones: 0, gain: 1, pan: 0, lowpass: 20000, reverse: false }
const number = n => String(n + 1).padStart(2, '0')

function SliceWave({ buffer, zones, active, select, move, mark }) {
  const canvas = useRef()
  const drag = useRef()
  const draw = useMemo(() => waveform(buffer), [buffer])
  const start = zones[0].trimFrames.start, end = zones.at(-1).trimFrames.end
  const left = frame => (frame - start) * 100 / (end - start) + '%'
  useLayoutEffect(() => {
    const el = canvas.current
    const observer = new ResizeObserver(() => draw(el, start, end))
    observer.observe(el)
    return () => observer.disconnect()
  }, [draw, start, end])
  return <div className="chop-wave">
    <canvas ref={canvas} aria-label="Slice waveform" onClick={e => {
      const box = e.currentTarget.getBoundingClientRect()
      const frame = Math.min(end - 1, start + Math.floor((e.clientX - box.left) * (end - start) / box.width))
      select(zones.findIndex(z => frame < z.trimFrames.end), frame)
    }} />
    {zones.map(({ slug, trimFrames: range }, i) => <React.Fragment key={slug}>
      <span aria-hidden="true" className={i === active ? 'chosen' : ''}
        style={{ left: left(range.start), width: (range.end - range.start) * 100 / (end - start) + '%' }}>{number(i)}</span>
      {i > 0 && <button className="chop-marker" role="slider" aria-label={'Slice ' + (i + 1) + ' start'}
        aria-valuenow={range.start} aria-valuemin={zones[i - 1].trimFrames.start + 1} aria-valuemax={range.end - 1}
        aria-valuetext={'Frame ' + range.start} style={{ left: left(range.start) }}
        onKeyDown={e => {
          const step = e.shiftKey ? 100 : 1
          const frame = { ArrowLeft: range.start - step, ArrowRight: range.start + step,
            Home: zones[i - 1].trimFrames.start + 1, End: range.end - 1 }[e.key]
          if (frame == null) return
          e.preventDefault()
          move(i, frame)
          select(i)
        }}
        onPointerDown={e => {
          if (e.button || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { id: e.pointerId, x: e.clientX, frame: range.start }
          select(i)
        }}
        onPointerMove={e => {
          const d = drag.current
          if (d?.id === e.pointerId) move(i, d.frame + (e.clientX - d.x) * (end - start) / canvas.current.clientWidth)
        }}
        onLostPointerCapture={() => { drag.current = null }} />}
    </React.Fragment>)}
    {mark != null && <i style={{ left: left(mark) }} />}
  </div>
}

// Schedule on the studio audio clock, using the same cut group as the
// generated Strudel pattern. The animation frame only highlights steps.
async function sequence(signal, live, bpm, volume, show) {
  const ctx = liveContext(signal)
  let synth, output, timer, paint
  try {
    await startTransport(ctx, signal)
    signal.throwIfAborted()
    output = ctx.createGain()
    output.gain.value = volume
    output.connect(ctx.destination)
    synth = createSynth(ctx, output)
    const cycle = 240 / bpm, duration = cycle / live.current.steps.length
    const origin = ctx.currentTime + .04
    let step = 0
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', resolve, { once: true })
      function schedule() {
        try {
          const { steps, pads } = live.current
          const now = ctx.currentTime
          step = Math.max(step, Math.ceil((now - origin) / duration))
          while (origin + step * duration < now + .1) {
            const pad = pads.find(p => p.slug === steps[step % steps.length])
            if (pad) synth.trigger({ s:pad.slug, cut:1, velocity:.8 }, origin + step * duration,
              duration, 1 / cycle, { sample:pad, buffer:pad.buffer })
            step++
          }
        } catch (e) { reject(e) }
      }
      function highlight() {
        show(Math.floor((ctx.currentTime - origin) / duration) % live.current.steps.length)
        paint = requestAnimationFrame(highlight)
      }
      schedule()
      timer = setInterval(schedule, 25)
      highlight()
    })
  } finally {
    clearInterval(timer)
    cancelAnimationFrame(paint)
    synth?.stop()
    output?.disconnect()
    releaseAudio(signal)
  }
}

export default function Chopper({ instrument: p, buffer, voices, asset, edit, sendCode, close,
  bpm = 120, volume = .8, captureActive = false }) {
  const [zones, setZones] = useState(() => {
    if (p.zones.length) return p.zones
    const { start, end } = p.trimFrames
    const count = Math.min(4, end - start)
    return cutZones(p, Array.from({ length: count - 1 }, (_, i) => start + Math.floor((i + 1) * (end - start) / count)), voices)
  })
  const [active, setActive] = useState(0)
  const [mark, setMark] = useState(null)
  const [sensitivity, tune] = useState(60)
  const [steps, setSteps] = useState(() => p.steps ?? Array(8).fill(null))
  const [position, show] = useState(null)
  const [error, fail] = useState('')
  const [notice, inform] = useState('')
  const player = useRef(), live = useRef(), audition = useRef(false)
  const pads = useMemo(() => sampleSounds([{ ...p, zones }]).slice(1).map(pad => ({ ...pad, buffer })), [p, zones, buffer])
  useLayoutEffect(() => { live.current = { pads, steps } }, [pads, steps])
  const zone = zones[active]
  const fx = zone.padFx ?? clean
  const { start, end } = zone.trimFrames
  const point = mark > start && mark < end ? mark : Math.floor((start + end) / 2)
  const removed = p.zones.filter(old => !zones.some(z => z.slug === old.slug))
  const compatible = zones.every((z, i) => z.assetId === asset.id && (!i || z.trimFrames.start === zones[i - 1].trimFrames.end))
  const playing = position != null
  const populated = steps.some(Boolean)
  function stop() {
    player.current?.abort()
    player.current = null
    if (audition.current) stopPreview()
    audition.current = false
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
  useEffect(() => { if (captureActive || !populated && player.current) stop() }, [captureActive, populated])
  function select(i, frame = null) {
    setActive(i)
    setMark(frame)
  }
  function playPad(i) {
    select(i)
    try {
      if (audition.current) stopPreview()
      audition.current = true
      previewNote(pads[i])()
    } catch (e) { fail(e.message) }
  }
  function play() {
    stop()
    if (playing) return
    const control = player.current = new AbortController()
    fail('')
    show(-1)
    sequence(control.signal, live, bpm, volume, show).catch(e => {
      if (control.signal.aborted) return
      stop()
      fail(e.message)
    })
  }
  function replace(next, i) {
    setZones(next)
    setSteps(keepSteps(steps, next))
    select(i)
    fail('')
    inform('')
  }
  function detect() {
    const samples = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
    const markers = detectTransients(samples, buffer.sampleRate, p.trimFrames, sensitivity)
    if (!markers.length) return inform('No distinct attacks found. Increase sensitivity or place a cut manually.')
    replace(cutZones({ ...p, zones }, markers, voices), 0)
    inform('Found ' + markers.length + ' attacks in the instrument trim.')
  }
  function move(i, frame) {
    setZones(current => moveMarker(current, i, frame))
    setMark(null)
  }
  function effect(changes) {
    setZones(zones.map((z, i) => i === active ? { ...z, padFx: { ...fx, ...changes } } : z))
  }
  function save(pattern) {
    stop()
    try {
      if (pattern) sendCode(patternCode(steps), { zones, steps })
      else { edit({ zones, steps }); close() }
    } catch (e) { fail(e.message) }
  }
  const dismiss = () => { stop(); close() }
  return <Modal title="Chopper" width={826} onClose={dismiss}>
    <div className="chop">
      {!compatible ? <>
        <p>These pads use separate recordings or ranges. Reset the pads to slice the current instrument trim. The original samples stay in the library.</p>
        <button className="secondary" onClick={() => replace(cutZones({ ...p, zones }, [], voices), 0)}>Reset to trim</button>
      </> : <>
        <div className="chop-row">
          <strong>{p.name}</strong><small>{zones.length} / 16 pads</small>
          <span className="spacer" />
          <label className="chop-sense">Sensitivity <input type="range" aria-label="Sensitivity" min={0} max={100}
            value={sensitivity} onChange={e => tune(+e.target.value)} /><output>{sensitivity}</output></label>
          <button onClick={detect}><AudioLines />Detect transients</button>
        </div>
        <SliceWave {...{ buffer, zones, active, select, move, mark }} />
        <div className="chop-row">
          <small>Click the waveform to place a cut. Drag a marker to adjust it.</small>
          <span className="spacer" />
          <button disabled={zones.length >= maxPads || end - start < 2}
            onClick={() => replace(splitPad(p, zones, active, point, voices), active + 1)}><Scissors />Add slice</button>
          <button disabled={zones.length < 2} onClick={() => replace(removePad(zones, active), Math.max(0, active - 1))}>
            <Trash2 />Remove slice</button>
        </div>
        {notice && <small role="status">{notice}</small>}
        <div className="chop-pads" role="group" aria-label="Slice pads">
          {zones.map((z, i) => <button key={z.slug} aria-label={'Pad ' + (i + 1)} title={z.slug}
            aria-pressed={i === active} disabled={captureActive} onClick={() => playPad(i)}>
            <Play />{number(i)}
            <span>{Math.round((z.trimFrames.end - z.trimFrames.start) * 1000 / asset.sampleRate)} ms</span>
          </button>)}
        </div>
        <div className="chop-row chop-fx-title">
          <strong>Pad {number(active)}</strong><code>{zone.slug}</code><span className="spacer" />
          <button aria-pressed={fx.reverse} onClick={() => effect({ reverse: !fx.reverse })}>Reverse</button>
          <button onClick={() => effect(clean)}><Undo2 />Reset FX</button>
        </div>
        <div className="chop-values" key={zone.slug}>
          <NumberField label="Start frame" min={active ? zones[active - 1].trimFrames.start + 1 : start} max={end - 1}
            value={start} disabled={!active} change={v => move(active, v)} />
          <NumberField label="End frame" min={start + 1} max={zones[active + 1]?.trimFrames.end - 1 || end}
            value={end} disabled={active === zones.length - 1} change={v => move(active + 1, v)} />
          <NumberField label="Semitones" min={-24} max={24} value={fx.semitones} change={semitones => effect({ semitones })} />
          <NumberField label="Gain" min={0} max={2} step={.01} value={fx.gain} change={gain => effect({ gain })} />
          <NumberField label="Pan" min={-1} max={1} step={.01} value={fx.pan} change={pan => effect({ pan })} />
          <NumberField label="Low-pass Hz" min={20} max={20000} value={fx.lowpass} change={lowpass => effect({ lowpass })} />
        </div>
        <div className="chop-row chop-sequence">
          <strong>Sequence</strong><small>1 cycle · {+bpm.toFixed(2)} BPM</small><span className="spacer" />
          <label>Steps <select value={steps.length} onChange={e => {
            stop()
            setSteps(Array.from({ length: +e.target.value }, (_, i) => steps[i] ?? null))
          }}>{stepCounts.map(n => <option key={n}>{n}</option>)}</select></label>
          <button disabled={!populated} onClick={() => setSteps(steps.map(() => null))}>Clear steps</button>
          <button disabled={captureActive || !populated} onClick={play}>
            {playing ? <><Square />Stop sequence</> : <><Play />Play sequence</>}
          </button>
        </div>
        <div className="chop-steps" role="group" aria-label="Slice sequence">
          {steps.map((slug, i) => <button key={i} aria-label={'Step ' + (i + 1)} aria-pressed={!!slug}
            aria-current={position === i ? 'step' : undefined} title={slug ?? 'Rest'}
            aria-description={slug ?? 'Rest'} onClick={() => setSteps(steps.map((s, j) => i !== j ? s : slug === zone.slug ? null : zone.slug))}>
            {slug ? number(zones.findIndex(z => z.slug === slug)) : '·'}
          </button>)}
        </div>
        <small>Choose a pad, then tap steps to place it. Tap the same pad on a step again for a rest.</small>
        <code className="chop-code">{patternCode(steps)}</code>
        {removed.length > 0 && <div role="status" className="chop-warning">
          Removed {removed.map(z => z.slug).join(', ')}. Their steps become rests. Existing code using these names will need updating.
        </div>}
        {error && <div className="failure" role="alert">{error}</div>}
        <footer>
          <button className="secondary" onClick={dismiss}>Cancel</button>
          <button className="secondary" onClick={() => save(false)}>Save slices</button>
          <button className="primary" disabled={!populated} onClick={() => save(true)}><Plus />Add pattern</button>
        </footer>
      </>}
    </div>
  </Modal>
}
