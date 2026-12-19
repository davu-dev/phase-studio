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
  Maximize2,
  Minimize2,
} from 'lucide-react'
import { IconButton, MenuButton, Select } from './ui'
import Sampler from './sampler/Sampler'
import { clamp } from './project'
import { waveSamples, waveTables, newPatch, previewNote, updatePreview, stopPreview } from './synth'
import { Toolbox } from './workshop/Workshop'
import { engineSpecs, modulationRoute, newDesign, sourceNames } from './workshop/model'
import { player } from './workshop/performance'
import { defaultOscillator, oscillatorFields } from './synthPatches'
import { OscillatorStrip, OscillatorDetails } from './sound/OscillatorPanel'
import { SourcePanel, Routing } from './sound/VoiceOverview'
import './sound/voiceOverview.css'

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
function Knob({ label, value, reset, onChange, min = 0, max = 1, unit, curve = 'linear', hint, name, mapped, connect }) {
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
    <div className={'knob' + (mapped ? ' has-mapping' : '')}
      onDragOver={connect && (event => {
        if (event.dataTransfer.types.includes('phase/source')) event.preventDefault()
      })}
      onDrop={connect && (event => {
        event.preventDefault()
        connect(event.dataTransfer.getData('phase/source'))
      })}>
      <label>{label}</label>
      <div
        className="dial"
        role="slider"
        tabIndex="0"
        aria-label={name ?? label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        title={[hint || label, mapped, 'Drag vertically or use arrow keys. Shift for fine adjustments. Double-click to reset.'].filter(Boolean).join(' · ')}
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
const tuning = {
  position: 'Morph between wavetable frames',
  octave: 'Shift by whole octaves',
  semitone: 'Transpose in semitones',
  fine: 'Fine tune in cents, 100 cents per semitone',
  level: 'Oscillator level before the shared filter',
}
function Oscillator({ osc, id, change, openWave, detailed, focus }) {
  const set = (fields) => change({ [id]: fields })
  const letter = id[3]
  const advanced = 'Unison, detuning, FM, sync, wave shaping and modulation for oscillator ' + letter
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
        <h3>OSC {letter}</h3>
        <Select
          title={'Wavetable ' + id[3]}
          value={osc.table}
          options={osc.frames ? [...waveTables, 'Custom'] : waveTables}
          onChange={(table) => set({ table })}
        />
        <button className="open-wave" aria-label={'Wave editor ' + letter}
          title={'Wave editor ' + letter + ' · Draw frames, edit harmonics or extract a cycle from a recording.'}
          onClick={() => openWave(id, osc)}><PencilLine size={14} />{detailed && <span>Wave editor</span>}</button>
        {!detailed && <IconButton aria-label={'Edit oscillator ' + letter} title={advanced} onClick={() => focus(id)}>
          <Maximize2 />
        </IconButton>}
      </header>
      <div className="osc-display">
        <Wavetable osc={osc} change={(position) => set({ position })} />
        {!detailed && <button className="osc-unison" title={advanced}
          aria-label={'Unison and shaping ' + letter} onClick={() => focus(id)}>
          {osc.voices ? osc.voices + (osc.voices === 1 ? ' voice' : ' voices') : 'Auto unison'}
          {osc.fm > 0 && ' · FM'}
          {osc.sync > 1 && ' · Sync'}
        </button>}
      </div>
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
            hint={tuning[key]}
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
function Plot({ d, points, id, title, adjust }) {
  return (
    <svg className="plot" viewBox="0 0 320 100" preserveAspectRatio="none"
      onPointerDown={e => {
        const box = e.currentTarget.getBoundingClientRect()
        const point = event => [
          clamp((event.clientX - box.left) / box.width, 0, 1) * 320,
          clamp((event.clientY - box.top) / box.height, 0, 1) * 100,
        ]
        const move = adjust(...point(e))
        drag(e, m => move(...point(m)))
      }}>
      <title>{title}</title>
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
function FilterGraph({ patch: p, edit }) {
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
  return <Plot d={linePath(data, 320, 100)} id="filter-curve"
    title="Drag horizontally to change cutoff and vertically to change resonance"
    adjust={(startX, startY) => (mx, my) => edit({
      cutoff: Math.round(clamp(p.cutoff * 500 ** ((mx - startX) / 320), 40, 20000)),
      resonance: clamp(r + (startY - my) / 100, 0, 1),
    })} />
}
function Envelope({ patch: p, edit }) {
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
  const points = [[a, 10], [d, y], [r, y]]
  return <Plot d={path} points={points} id="amp-curve"
    title="Drag the attack, decay or release handle. Move either sustain point vertically to change its level."
    adjust={(x0, y0) => {
      const dist = points.map(([x, y]) => Math.hypot(x0 - x, y0 - y))
      const handle = dist.indexOf(Math.min(...dist))
      return (mx, my) => {
        const dx = mx - x0
        const sustain = clamp(p.sustain + (y0 - my) / 79, 0, 1)
        if (!handle) edit({ attack: 4 * clamp((a + dx - 9) / 69, 0, 1) ** 2 })
        else if (handle === 1) edit({ decay: 4 * clamp((d + dx - a - 14) / 72, 0, 1) ** 2, sustain })
        else edit({ release: 8 * clamp((306 - r - dx) / 86, 0, 1) ** 2, sustain })
      }
    }} />
}
function Lfo({ patch: p, edit }) {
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
  return <Plot d={linePath(samples, 320, 100)} id="lfo-curve"
    title="Drag horizontally for speed and vertically for modulation depth"
    adjust={(startX, startY) => (mx, my) => edit({
      lfoRate: clamp(p.lfoRate * 400 ** ((mx - startX) / 320), 0.05, 20),
      lfoAmount: clamp(p.lfoAmount + (startY - my) / 100, 0, 1),
    })} />
}
function Keyboard({ patch, modal, bpm=120 }) {
  const [sounding, showNotes] = useState([])
  const performance = useMemo(() => player(previewNote, undefined, showNotes), [])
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
    const played = sounding.includes(12 * (1 + octave) + i)
    return (
      <button
        className={'key ' + (isWhite ? 'white' : 'black') + (down.includes(i) ? ' held' : '') + (played ? ' sounding' : '')}
        key={i}
        aria-label={key}
        aria-pressed={down.includes(i)}
        aria-keyshortcuts={binding[i]}
        title={key + (binding[i] ? ' · ' + binding[i].toUpperCase() + ' on the computer keyboard' : '')}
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
        </label> : <span className="key-octave" title="Play the labeled keys with the computer keyboard"><Piano size={16} />Octave</span>}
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
  const [expanded, expand] = useState('')
  const [showBank, viewBank] = useState(false)
  const [routeError, report] = useState('')
  const empty = useMemo(newDesign, [])
  const design = p.design ?? empty
  const source = design.layers.length ? 'Hybrid' : design.engine && engineSpecs[design.engine.type][0]
  const activeBank = !source || showBank
  const tool = design.layers.length ? 'hybrid' : ['texture', 'drum'].includes(design.engine?.type) ? 'drums' : 'engines'
  const editDesign = fields => edit({ design: { ...design, ...fields } })
  function connect(from, to) {
    const { route, error } = modulationRoute(design, from, to)
    report(error ?? '')
    if (route) editDesign({ routes: [route, ...design.routes] })
  }
  function mapping(target) {
    const labels = sourceNames(design)
    return {
      mapped: design.routes.filter(row => row.target === target).map(row => labels[row.source]).join(', '),
      connect: from => connect(from, target),
    }
  }
  function zoom(id) {
    return (
      <IconButton title={expanded === id ? 'Restore overview' : 'Focus ' + id}
        onClick={() => expand(expanded === id ? '' : id)}>
        {expanded === id ? <Minimize2 /> : <Maximize2 />}
      </IconButton>
    )
  }
  useEffect(() => { if (!p.assetId) updatePreview(p) }, [p])
  useEffect(() => {
    if (modal || (!field && !expanded)) return
    function restore(event) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        focus(null)
        expand('')
      }
    }
    document.addEventListener('keydown', restore)
    return () => document.removeEventListener('keydown', restore)
  }, [modal, field, expanded])
  // A dormant C or D costs nothing in a saved patch. Looking at a tab
  // is not a project edit. Enable it on the first control change.
  function editOsc(fields) {
    const id = oscillatorFields.find(id => fields[id])
    edit(!id || p[id] ? fields : { ...fields, [id]:{ ...defaultOscillator(id), enabled:true, ...fields[id] } })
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
    <div className={'lab voice-lab' + (p.assetId ? ' sample-voice' : ' synth-voice')}>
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
      {source && <div className="voice-source-bar">
        <button title="Edit the source currently heard on the keyboard" onClick={() => workshop(tool)}>
          <AudioLines /> Playing · {source}
        </button>
        <span>{showBank ? 'Stored settings only. Select Oscillators in Engines to use them.' : 'This source replaces the oscillator bank.'}</span>
        <button onClick={() => { viewBank(!showBank); focus(null); expand('') }}>
          {showBank ? 'Show active source' : 'Show stored oscillators'}
        </button>
      </div>}
      {field && <OscillatorStrip patch={p} field={field} focus={focus} />}
      {field ? <OscillatorDetails patch={p} field={field} edit={edit} change={editOsc}>
        <Oscillator osc={p[field] ?? defaultOscillator(field)} id={field} change={editOsc} openWave={openWave} detailed />
      </OscillatorDetails> : <div className="modules voice-bank" data-focus={expanded}>
        {activeBank ? oscillatorFields.map(id => (
          <Oscillator key={id} osc={p[id] ?? defaultOscillator(id)} id={id} change={editOsc} openWave={openWave} focus={focus} />
        )) : <SourcePanel design={design} change={editDesign} open={workshop} />}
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
            {zoom('filter')}
          </header>
          <FilterGraph patch={p} edit={edit} />
          <div className="knobs">
            {knob('cutoff', 'Cutoff', { min: 40, max: 20000, curve: 'log', unit: 'Hz', ...mapping('cutoff') })}
            {knob('resonance', 'Resonance')}
            {knob('envAmount', 'Envelope', { min: -1 })}
            {knob('drive', 'Drive')}
          </div>
        </section>
        <section className="module envelope">
          <header>
            <h3>Volume envelope</h3>
            <small title="Attack, decay, sustain and release">ADSR</small>
            {zoom('envelope')}
          </header>
          <Envelope patch={p} edit={edit} />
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
            <h3 title="The synth LFO modulates one target and oscillator motion. The rack has its own LFO.">LFO</h3>
            <Select
              title="LFO shape"
              value={p.lfoShape}
              onChange={(lfoShape) => edit({ lfoShape })}
              options={['sine', 'triangle', 'sawtooth', 'square'].map((k) => [
                k,
                k[0].toUpperCase() + k.slice(1),
              ])}
            />
            {zoom('LFO')}
          </header>
          <Lfo patch={p} edit={edit} />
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
            {zoom('effects')}
          </header>
          <div className="fx-grid">
            {['delay', 'reverb', 'width', 'volume'].map((k, i) => (
              <div key={k}>{knob(k, ['Delay', 'Reverb', 'Width', 'Output'][i], k === 'volume' ? mapping('level') : {})}</div>
            ))}
          </div>
        </section>
        <Routing design={design} change={editDesign} open={workshop} knob={knob} connect={connect} />
      </div>}
      {routeError && <div className="voice-route-error" role="alert">{routeError}
        <button onClick={() => report('')}>Dismiss</button>
      </div>}
      <Keyboard patch={p} modal={modal} bpm={bpm} />
      </>}
    </div>
  )
}
