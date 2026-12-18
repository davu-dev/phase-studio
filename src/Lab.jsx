import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Plus,
  Shuffle,
  Undo2,
  Redo2,
  Power,
  CodeXml,
  Minus,
  AudioLines,
  Piano,
  PencilLine,
} from 'lucide-react'
import { IconButton, MenuButton, Select } from './ui'
import Sampler from './sampler/Sampler'
import { clamp } from './project'
import { waveSamples, waveTables, newPatch, previewNote, updatePreview, stopPreview } from './synth'
import { Toolbox } from './workshop/Workshop'
import { player } from './workshop/performance'
import { defaultOscillator } from './synthPatches'
import { OscillatorStrip, OscillatorDetails } from './sound/OscillatorPanel'

const defaults = newPatch('Init')
const pretty = (v, unit) => {
  if (unit === 's') return v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s'
  if (unit === 'Hz')
    return v >= 1000 ? (v / 1000).toFixed(2) + ' kHz' : (v < 25 ? v.toFixed(2) : Math.round(v)) + ' Hz'
  if (unit === 'int') return (v > 0 ? '+' : '') + Math.round(v)
  return Math.round(v * 100) + '%'
}
function drag(e, move) {
  if (e.button !== 0) return
  e.preventDefault()
  const el = e.currentTarget
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  const onMove = (event) => move(event)
  function done() {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('lostpointercapture', done)
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('lostpointercapture', done)
}
function Knob({ label, value, reset, onChange, min = 0, max = 1, unit, curve = 'linear' }) {
  const dragState = useRef()
  const fraction =
    curve === 'log'
      ? Math.log(value / min) / Math.log(max / min)
      : curve === 'square'
        ? Math.sqrt(value / max)
        : (value - min) / (max - min)
  const toValue = (t) => {
    const z = clamp(t, 0, 1)
    const num =
      curve === 'log' ? min * (max / min) ** z : curve === 'square' ? z * z * max : min + z * (max - min)
    return unit === 'int' ? Math.round(num) : +num.toFixed(4)
  }
  const text = pretty(value, unit)
  return (
    <div className="knob">
      <label>{label}</label>
      <div
        className="dial"
        role="slider"
        tabIndex="0"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        title={label + ' · Drag up or down, or use the arrow keys. Hold Shift for fine adjustments. Double-click to reset.'}
        onDoubleClick={() => onChange(reset)}
        onKeyDown={(e) => {
          const step = unit === 'int' ? 1 / (max - min) : e.shiftKey ? 0.002 : 0.015
          const next = {
            ArrowUp: fraction + step,
            ArrowDown: fraction - step,
            ArrowRight: fraction + step,
            ArrowLeft: fraction - step,
            Home: 0,
            End: 1,
          }[e.key]
          if (next != null) {
            e.preventDefault()
            onChange(toValue(next))
          }
        }}
        onPointerDown={(e) => {
          dragState.current = fraction
          drag(e, (m) =>
            onChange(
              toValue(
                dragState.current +
                  (e.clientY - m.clientY + (m.clientX - e.clientX) * 0.5) / (m.shiftKey ? 750 : 155),
              ),
            ),
          )
        }}
      >
        <svg viewBox="0 0 44 44">
          <circle cx="22" cy="22" r="19" pathLength="360" stroke="#36404d" strokeDasharray="272 360" />
          <circle
            cx="22"
            cy="22"
            r="19"
            pathLength="360"
            stroke="currentColor"
            strokeDasharray={272 * fraction + ' 360'}
          />
        </svg>
        <i style={{ transform: 'rotate(' + (-136 + fraction * 272) + 'deg)' }} />
      </div>
      <span>{text}</span>
    </div>
  )
}
function linePath(samples, width, height, offsetX = 0, offsetY = 0) {
  return Array.from(
    samples,
    (v, i) =>
      (i ? 'L' : 'M') +
      (offsetX + (i * width) / (samples.length - 1)).toFixed(2) +
      ' ' +
      (offsetY + height * (1 - v) * 0.5).toFixed(2),
  ).join('')
}
const Wavetable = memo(function Wavetable({ osc, change }) {
  const paths = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => {
        const z = 1 - i / 15
        return linePath(
          waveSamples({ ...osc, position: z }, 144),
          258,
          55,
          10 + 42 * z,
          37 - 32 * z,
        )
      }),
    [osc.table, osc.frames, osc.bend, osc.skew, osc.fold, osc.sync, osc.fm, osc.ratio],
  )
  const p = osc.position
  return (
    <svg
      className="plot wave-plot"
      viewBox="0 0 320 100"
      preserveAspectRatio="none"
      onPointerDown={(e) => {
        drag(e, (m) => change(clamp(p + (e.clientY - m.clientY + m.clientX - e.clientX) / 125, 0, 1)))
      }}
    >
      <title>Drag to morph the wavetable</title>
      {paths.map((d, i) => (
        <path key={i} d={d} opacity={0.13 + i * 0.017} strokeWidth=".85" />
      ))}
      <path
        className="bright-curve"
        d={linePath(waveSamples(osc, 192), 258, 55, 10 + 42 * p, 37 - 32 * p)}
        strokeWidth="2"
      />
    </svg>
  )
})
function Oscillator({ osc, id, change, openWave, detailed }) {
  const set = (fields) => change({ [id]: fields })
  return (
    <section className={'module oscillator ' + id + (osc.enabled ? '' : ' disabled')} aria-label={'Oscillator ' + id[3]}>
      <header>
        <IconButton
          title={(osc.enabled ? 'Disable' : 'Enable') + ' oscillator ' + id[3]}
          aria-pressed={osc.enabled}
          onClick={() => set({ enabled: !osc.enabled })}
        >
          <Power />
        </IconButton>
        <h3><span>Oscillator </span>{id[3]}</h3>
        <button className="open-wave" aria-label={'Wave editor ' + id[3]} title={'Wave editor ' + id[3]}
          onClick={() => openWave(id, osc)}><PencilLine size={14} />{detailed && <span>Wave editor</span>}</button>
        <Select
          title={'Wavetable ' + id[3]}
          value={osc.table}
          options={osc.frames ? [...waveTables, 'Custom'] : waveTables}
          onChange={(table) => set({ table })}
        />
      </header>
      <Wavetable osc={osc} change={(position) => set({ position })} />
      <div className="knobs">
        {[
          ['position', 'Morph'],
          ['octave', 'Octave', 3],
          ['semitone', 'Tune', 12],
          ['fine', 'Fine', 100],
          ['level', 'Level'],
        ].map(([key, label, range]) => (
          <Knob
            key={key}
            label={label}
            reset={defaultOscillator(id)[key]}
            value={osc[key]}
            onChange={(n) => set({ [key]: n })}
            {...(range ? { min: -range, max: range, unit: 'int' } : {})}
          />
        ))}
      </div>
    </section>
  )
}
function Plot({ d, points, id }) {
  return (
    <svg className="plot" viewBox="0 0 320 100" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".33" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={d + ' L320 100 L0 100 Z'} fill={'url(#' + id + ')'} stroke="none" />
      <path className="bright-curve" d={d} strokeWidth="2" />
      {points?.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="3.7" fill="currentColor" stroke="#17181c" strokeWidth="1.2" />
      ))}
    </svg>
  )
}
function FilterGraph({ patch: p }) {
  const x = (320 * Math.log(p.cutoff / 40)) / Math.log(500),
    r = p.resonance
  const data = Array.from({ length: 161 }, (_, i) => {
    const z = (2 * i - x) / 22,
      low = 1 / (1 + Math.exp(z * 1.7)),
      band = Math.exp(-z * z * 0.48)
    const peak = 0.47 * r * Math.exp(-z * z * 2)
    const response = {
      lowpass: low * 0.72 + peak,
      highpass: (1 - low) * 0.72 + peak,
      bandpass: band * (0.52 + 0.4 * r),
      notch: 0.76 - band * 0.73,
    }[p.filter]
    return 2 * clamp(response, 0.06, 0.94) - 1
  })
  return <Plot d={linePath(data, 320, 100)} id="filter-curve" />
}
function Envelope({ patch: p }) {
  const a = 9 + Math.sqrt(p.attack / 4) * 69,
    d = a + 14 + Math.sqrt(p.decay / 4) * 72,
    y = 91 - p.sustain * 79,
    r = 306 - 86 * Math.sqrt(p.release / 8)
  const path =
    'M0 92 L' +
    a +
    ' 10 Q' +
    (a + 5) +
    ' ' +
    y +
    ' ' +
    d +
    ' ' +
    y +
    ' H' +
    r +
    ' Q' +
    (r + 12) +
    ' 92 320 92'
  return (
    <Plot
      d={path}
      points={[
        [a, 10],
        [d, y],
        [r, y],
      ]}
      id="amp-curve"
    />
  )
}
function Lfo({ patch: p }) {
  const count = 1 + (Math.log(p.lfoRate / 0.05) / Math.log(400)) * 5
  const samples = Array.from({ length: 400 }, (_, i) => {
    const x = ((i * count) / 399) % 1,
      sin = Math.sin(Math.PI * 2 * x)
    return (
      { sine: sin, triangle: (2 * Math.asin(sin)) / Math.PI, square: x < 0.5 ? 1 : -1, sawtooth: x * 2 - 1 }[
        p.lfoShape
      ] * 0.75
    )
  })
  return <Plot d={linePath(samples, 320, 100)} id="lfo-curve" />
}
function Keyboard({ patch, modal, bpm=120 }) {
  const performance = useMemo(() => player(previewNote), [])
  const [velocity, setVelocity] = useState(102)
  const mapped = !!patch.keymap?.length
  const [octave, setOctave] = useState(3),
    [octaves, setOctaves] = useState(3),
    [down, mark] = useState([])
  const voices = useRef(new Map())
  const keys = useRef(null)
  const white = [0, 2, 4, 5, 7, 9, 11],
    binding = 'awsedftgyhujkolp;'
  const cards = Array.from({ length: 12 * octaves }, (_, i) => i)
  // Keep the keys playable on a narrow screen. Shift the range with the
  // octave controls so the highest and lowest notes stay reachable.
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const count = clamp(Math.floor(entry.contentRect.width / 240), 1, 3)
      setOctaves(count)
      setOctave(current => Math.min(current, 9 - count))
    })
    observer.observe(keys.current)
    return () => observer.disconnect()
  }, [])
  function press(key, i, strength) {
    if (voices.current.has(key)) return
    const midi=12*(1+octave)+i
    if(patch.design){
      performance.down(key,patch,midi,mapped?velocity/127:strength??patch.design.play.velocity,bpm)
      voices.current.set(key,{ i,release:()=>performance.up(key) })
    }else voices.current.set(key, { i, release: previewNote(patch, midi, mapped ? velocity / 127 : undefined) })
    mark(Array.from(voices.current.values(), (v) => v.i))
  }
  function release(key) {
    voices.current.get(key)?.release()
    voices.current.delete(key)
    mark(Array.from(voices.current.values(), (v) => v.i))
  }
  useEffect(() => {
    const silence = () => {
      voices.current.clear()
      performance.stop()
      stopPreview()
      mark([])
    }
    window.addEventListener('blur', silence)
    return () => {
      window.removeEventListener('blur', silence)
      silence()
    }
  }, [octave, octaves, modal, patch.id])
  useEffect(() => {
    const keyDown = (e) => {
      if (modal || e.repeat || e.metaKey || e.ctrlKey || e.altKey ||
          e.target.closest?.('input:not([type=range]), select, textarea, [contenteditable=true]')) return
      const key = e.key.toLowerCase()
      if (binding.includes(key)) {
        e.preventDefault()
        press(key, binding.indexOf(key))
      }
      if (key === '.') {
        performance.stop()
        voices.current.clear()
        mark([])
      }
    }
    const keyUp = (e) => {
      const key = e.key.toLowerCase()
      if (voices.current.has(key)) release(key)
    }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    return () => {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
    }
  })
  function renderKey(i) {
    const step = i % 12,
      isWhite = white.includes(step)
    const oct = octave + Math.floor(i / 12)
    const key = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][step] + oct
    return (
      <button
        className={'key ' + (isWhite ? 'white' : 'black') + (down.includes(i) ? ' held' : '')}
        key={i}
        aria-label={key}
        aria-pressed={down.includes(i)}
        aria-keyshortcuts={binding[i]}
        title={key}
        style={
          isWhite ? {} : { '--position': ((Math.floor(i / 12) * 7 + white.indexOf(step - 1) + 1) / (7 * octaves)) * 100 + '%' }
        }
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          const box=e.currentTarget.getBoundingClientRect()
          press(e.pointerId, i, clamp((e.clientY-box.top)/box.height,.1,1))
        }}
        onLostPointerCapture={(e) => release(e.pointerId)}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') press('focus', i)
        }}
        onKeyUp={() => release('focus')}
        onBlur={() => release('focus')}
      >
        {step === 0 && <small>{key}</small>}
        <span>{binding[i]?.toUpperCase()}</span>
      </button>
    )
  }
  return (
    <div className="piano" role="group" aria-label="Preview sound">
      <div className="octave">
        {mapped ? <label className="sampler-velocity">Velocity {velocity}
          <input type="range" min="1" max="127" aria-label="Keyboard velocity" value={velocity}
            onChange={e => setVelocity(+e.target.value)} />
        </label> : <><Piano size={18} /><span>Octave</span></>}
        <div>
          <IconButton title="Octave down" disabled={octave <= 0} onClick={() => setOctave(octave - 1)}>
            <Minus />
          </IconButton>
          {octave}
          <IconButton title="Octave up" disabled={octave >= 9 - octaves} onClick={() => setOctave(octave + 1)}>
            <Plus />
          </IconButton>
        </div>
      </div>
      <div className="keys" ref={keys} style={{ '--black-key': 9 / octaves + '%' }}>{cards.map(renderKey)}</div>
    </div>
  )
}

export default function Lab({
  patch: p,
  patches,
  change: edit,
  selectSound,
  createSound,
  useSound,
  soundMenu,
  modal,
  projectHistory,
  sampler,
  resample,
  openWave,
  workshop,
  bpm,
}) {
  const [field, focus] = useState(null)
  useEffect(() => { if (!p.assetId) updatePreview(p) }, [p])
  // A dormant C or D costs nothing in a saved patch. Looking at a tab
  // is not a project edit. Enable it on the first control change.
  function editOsc(fields) {
    edit(p[field] ? fields : { ...fields, [field]:{ ...defaultOscillator(field), enabled:true, ...fields[field] } })
  }
  const knob = (key, label, params = {}) => (
    <Knob
      key={key}
      label={label}
      reset={defaults[key]}
      value={p[key]}
      onChange={(n) => edit({ [key]: n })}
      {...params}
    />
  )
  function randomize() {
    const rand = Math.random
    const osc = (old) => ({
      ...old,
      enabled: true,
      table: waveTables[Math.floor(rand() * waveTables.length)],
      position: rand(),
      fine: Math.round(rand() * 18 - 9),
    })
    edit({
      oscA: osc(p.oscA),
      oscB: osc(p.oscB),
      cutoff: 300 + rand() ** 2 * 8500,
      resonance: rand() * 0.55,
      envAmount: rand() * 0.5,
      attack: rand() ** 3 * 0.7,
      decay: 0.1 + rand() * 0.8,
      sustain: rand() * 0.7 + 0.1,
      release: 0.2 + rand() * 1.55,
      lfoRate: 0.3 + rand() * 5,
      lfoAmount: rand() * 0.14,
      reverb: rand() * 0.43,
      delay: rand() * 0.28,
      width: rand(),
    })
  }
  const position = patches.findIndex((s) => s.id === p.id)
  const cycle = (dir) => selectSound(patches[(position + dir + patches.length) % patches.length].id)
  return (
    <div className="lab">
      <div className="lab-toolbar" role="group" aria-label="Sound controls">
        <div className="lab-switch">
          <IconButton title="Previous sound" disabled={patches.length < 2} onClick={() => cycle(-1)}>
            <ChevronLeft />
          </IconButton>
          <MenuButton
            className="lab-name"
            title="Select sound"
            menu={patches.map((s) => (
              <button key={s.id} className={s.id === p.id ? 'chosen' : ''} onClick={() => selectSound(s.id)}>
                <AudioLines />
                {s.name}
              </button>
            ))}
          >
            <span>{p.name}</span>
            <ChevronDown />
          </MenuButton>
          <IconButton title="Next sound" disabled={patches.length < 2} onClick={() => cycle(1)}>
            <ChevronRight />
          </IconButton>
        </div>
        <code title="Pattern selector">.s("{p.slug}")</code>
        <div className="spacer" />
        <IconButton title="Resample to Sound Lab" className="lab-resample" onClick={resample}>
          <AudioLines />
        </IconButton>
        <IconButton
          title="Undo project edit"
          disabled={!projectHistory.canUndo}
          onClick={() => projectHistory.travel('undo')}
        >
          <Undo2 />
        </IconButton>
        <IconButton
          title="Redo project edit"
          disabled={!projectHistory.canRedo}
          onClick={() => projectHistory.travel('redo')}
        >
          <Redo2 />
        </IconButton>
        {!p.assetId && <button className="lab-randomize" title="Randomize sound" aria-label="Randomize sound" onClick={randomize}>
          <Shuffle /><span>Randomize</span>
        </button>}
        <IconButton title="New sound" onClick={() => createSound()}>
          <Plus />
        </IconButton>
        <MenuButton
          className="icon"
          align="right"
          title="Sound options"
          aria-label="Sound options"
          menu={soundMenu(p)}
        >
          <Ellipsis />
        </MenuButton>
        <button className="primary insert" title={'Create a code pattern using ' + p.name} onClick={() => useSound(p)}>
          <CodeXml />
          Add pattern
        </button>
      </div>
      <Toolbox open={workshop} patch={p}/>
      {p.assetId ? <Sampler bpm={bpm} {...sampler} instrument={p} edit={edit} modal={modal} Keyboard={Keyboard} /> : <>
      <OscillatorStrip patch={p} field={field} focus={focus} />
      {field ? <OscillatorDetails patch={p} field={field} edit={edit} change={editOsc}>
        <Oscillator osc={p[field] ?? defaultOscillator(field)} id={field} change={editOsc} openWave={openWave} detailed />
      </OscillatorDetails> : <div className="modules">
        <Oscillator osc={p.oscA} id="oscA" change={edit} openWave={openWave} />
        <Oscillator osc={p.oscB} id="oscB" change={edit} openWave={openWave} />
        <section className="module filter">
          <header>
            <h3>Filter</h3>
            <Select
              title="Filter type"
              value={p.filter}
              onChange={(filter) => edit({ filter })}
              options={['lowpass', 'highpass', 'bandpass', 'notch'].map((id, i) => [
                id,
                ['Low pass', 'High pass', 'Band pass', 'Notch'][i],
              ])}
            />
          </header>
          <FilterGraph patch={p} />
          <div className="knobs">
            {knob('cutoff', 'Cutoff', { min: 40, max: 20000, curve: 'log', unit: 'Hz' })}
            {knob('resonance', 'Resonance')}
            {knob('envAmount', 'Envelope', { min: -1 })}
            {knob('drive', 'Drive')}
          </div>
        </section>
        <section className="module envelope">
          <header>
            <h3>Volume envelope</h3>
            <small title="Attack, decay, sustain and release">ADSR</small>
          </header>
          <Envelope patch={p} />
          <div className="knobs">
            {['attack', 'decay', 'sustain', 'release'].map((k, i) =>
              knob(
                k,
                k[0].toUpperCase() + k.slice(1),
                i === 2 ? {} : { unit: 's', max: i === 3 ? 8 : 4, curve: 'square' },
              ),
            )}
          </div>
        </section>
        <section className="module lfo">
          <header>
            <h3 title="Low-frequency oscillator">LFO modulation</h3>
            <Select
              title="LFO shape"
              value={p.lfoShape}
              onChange={(lfoShape) => edit({ lfoShape })}
              options={['sine', 'triangle', 'sawtooth', 'square'].map((k) => [
                k,
                k[0].toUpperCase() + k.slice(1),
              ])}
            />
          </header>
          <Lfo patch={p} />
          <div className="knobs">
            {knob('lfoRate', 'Rate', { min: 0.05, max: 20, unit: 'Hz', curve: 'log' })}
            {knob('lfoAmount', 'Amount')}
            <div className="target">
              <label>Target</label>
              <Select
                title="LFO target"
                value={p.lfoTarget}
                onChange={(lfoTarget) => edit({ lfoTarget })}
                options={['pitch', 'level', 'cutoff', 'pan'].map((k) => [k, k[0].toUpperCase() + k.slice(1)])}
              />
            </div>
          </div>
        </section>
        <section className="module effects">
          <header>
            <h3>Effects &amp; output</h3>
            <AudioLines size={16} />
          </header>
          <div className="fx-grid">
            {['delay', 'reverb', 'width', 'volume'].map((k, i) => (
              <div key={k}>{knob(k, ['Delay', 'Reverb', 'Width', 'Output'][i])}</div>
            ))}
          </div>
        </section>
      </div>}
      <Keyboard patch={p} modal={modal} bpm={bpm} />
      </>}
    </div>
  )
}
