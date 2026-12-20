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
  Play,
  Circle,
} from 'lucide-react'
import { IconButton, MenuButton, Select } from './ui'
import Sampler from './sampler/Sampler'
import { clamp } from './project'
import { waveSamples, waveTables, newPatch, previewNote, updatePreview, stopPreview, onPreviewStop } from './synth'
import { MatrixPage, EffectsPage, InsertFilter, secondFilter } from './workshop/LabPages'
import { Toolbox } from './workshop/Workshop'
import { keys as rootKeys, scales, chords, engineSpecs, effects, modulationRoute, modEnvelopes, newDesign, sourceNames, targets } from './workshop/model'
import { player } from './workshop/performance'
import { DirectMidi, MidiToggle } from './workshop/DirectMidi'
import { auxiliaryDefaults, subShapes, noiseColors, defaultOscillator, oscillatorFields, oscillatorDefaults, oscillatorLimits, oscillatorRoutes } from './synthPatches'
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
function Knob({ label, value, reset, onChange, min = 0, max = 1, unit, curve = 'linear', hint, name, mapped, connect, step, format }) {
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
    if (step) return clamp(+(min + Math.round((num - min) / step) * step).toFixed(5), min, max)
    return unit === 'int' ? Math.round(num) : +num.toFixed(4)
  }
  const text = format ? format(value) : pretty(value, unit)
  return (
    <div className={'knob' + (mapped ? ' has-mapping' : '')}
      data-destination={connect ? true : undefined}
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
          const delta = step ? step / (max - min) : unit === 'int' ? 1 / (max - min) : e.shiftKey ? 0.002 : 0.015
          const next = {
            ArrowUp: fraction + delta,
            ArrowDown: fraction - delta,
            ArrowRight: fraction + delta,
            ArrowLeft: fraction - delta,
            Home: 0,
            End: 1,
          }[e.key]
          if (next != null) {
            e.preventDefault()
            onChange(step && e.key.startsWith('Arrow') ? clamp(+(value + (next > fraction ? step : -step)).toFixed(5), min, max) : toValue(next))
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
const oscillatorControls = { position: 'Morph', fm: 'FM index', ratio: 'FM ratio', sync: 'Sync', bend: 'Bend', skew: 'Skew', fold: 'Fold' }
const tuning = {
  position: 'Morph between wavetable frames',
  octave: 'Shift by whole octaves',
  semitone: 'Transpose in semitones',
  fine: 'Fine tune in cents, 100 cents per semitone',
  level: 'Oscillator level before filter routing',
}
const routeLabels = {
  serial: 'Serial · Filter 1 → Filter 2',
  filter1: 'Filter 1 only',
  filter2: 'Filter 2 only',
  parallel: 'Parallel · Filter 1 + Filter 2',
  bypass: 'Bypass both filters',
}

function FilterRoute({ name, value = 'serial', filter, change }) {
  const usesSecond = route => route === 'filter2' || route === 'parallel'
  const off = usesSecond(value) && !filter.active
  const info = {
    serial: 'Serial sends this source through Filter 1, then Filter 2 when enabled.',
    filter1: 'Only Filter 1 shapes this source. It skips Filter 2.',
    filter2: 'Only Filter 2 shapes this source. It skips Filter 1.',
    parallel: 'Parallel mixes equal parts Filter 1 and Filter 2. A bypassed filter passes its half through dry.',
    bypass: 'Out skips both filters. The other effects still apply.',
  }
  const hint = info[value] + (filter.full ? ' Free an FX slot to add Filter 2.' :
    !filter.active ? ' Filter 2 is off.' : '')
  return <label className="filter-route" data-off={off}>
    <span aria-hidden="true">{value === 'serial' && !filter.active ?
      <>F1 <span className="inactive-filter">→ F2</span></> : oscillatorRoutes[value]}</span>
    <ChevronDown aria-hidden="true"/>
    <select aria-label={name + ' routing'} aria-description={hint} data-tip={hint}
      value={value} onChange={e => change(e.target.value)}>
      {Object.entries(routeLabels).map(([key, label]) => (
        <option key={key} value={key} disabled={filter.full && usesSecond(key)}>
          {label}{usesSecond(key) && !filter.active && (filter.full ? ' · Rack full' : filter.index < 0 ? ' · Add Filter 2' : ' · Filter 2 off')}
        </option>
      ))}
    </select>
  </label>
}

function Oscillator({ osc, id, change, openWave, detailed, focus, routing }) {
  const set = (fields) => change({ [id]: fields })
  const letter = id[3]
  const [shape, showShape] = useState(!detailed && osc.fm > 0 ? 'fm' : 'position')
  const [low, high] = oscillatorLimits[shape] ?? [0, 1]
  const table = <Select title={'Wavetable ' + letter}
    value={osc.table} options={osc.frames ? [...waveTables, 'Custom'] : waveTables}
    onChange={table => set({ table })}/>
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
        {detailed ? table : <select aria-label={'Shape control ' + letter} value={shape}
          title="Pick a parameter for the second dial. Morph, FM, sync and folding can be used together."
          onChange={e => showShape(e.target.value)}>
          {Object.entries(oscillatorControls).map(([key, name]) =>
            <option key={key} value={key}>{key === 'position' ? 'Wavetable' : name}</option>)}
        </select>}
        <button className="open-wave" aria-label={'Wave editor ' + letter}
          title={'Wave editor ' + letter + ' · Draw frames, edit harmonics or extract a cycle from a recording.'}
          onClick={() => openWave(id, osc)}><PencilLine size={14} />{detailed && <span>Wave editor</span>}</button>
        {!detailed && <IconButton aria-label={'Edit oscillator ' + letter} title={advanced} onClick={() => focus(id)}>
          <Maximize2 />
        </IconButton>}
      </header>
      <div className="lab-osc-row">
        {detailed ? <span>Filter routing</span> : <>
        {table}
        <select className="osc-voices" aria-label={'Oscillator ' + letter + ' unison'} value={osc.voices ?? 'auto'}
          title="Unison voices. Auto follows stereo width."
          onChange={e => set({ voices: e.target.value === 'auto' ? null : +e.target.value })}>
          <option value="auto">Auto</option>
          {[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>{n} {n === 1 ? 'voice' : 'voices'}</option>)}
        </select>
        </>}
        {routing(id, 'Oscillator ' + letter, osc.route)}
      </div>
      <div className="osc-display">
        <Wavetable osc={osc} change={(position) => set({ position })} />
      </div>
      <div className="knobs">
        {[
          ['semitone', 'Tune', 12],
          [shape, oscillatorControls[shape]],
          ['octave', 'Octave', 3],
          ['fine', 'Fine', 100],
          ['level', 'Level'],
        ].map(([key, label, range]) => (
          <Knob
            key={key}
            label={label}
            hint={tuning[key]}
            reset={defaultOscillator(id)[key] ?? oscillatorDefaults[key]}
            value={osc[key] ?? oscillatorDefaults[key]}
            {...(key === shape && shape !== 'position' ? { min: low, max: high,
              format: n => +n.toFixed(3) + (shape === 'sync' ? '×' : '') } : {})}
            onChange={(n) => set({ [key]: n })}
            {...(range ? { min: -range, max: range, unit: 'int' } : {})}
          />
        ))}
      </div>
    </section>
  )
}
function SubNoise({ patch, edit, knob, focusEffects, routing }) {
  const p = { ...auxiliaryDefaults, ...patch }
  return <section className="module lab-auxiliary" aria-label="Sub oscillator and noise">
    {['sub','noise'].map(key => {
      const isSub = key === 'sub'
      const name = isSub ? 'Sub' : 'Noise'
      const active = key + 'Enabled'
      const level = key + 'Level'
      const shape = isSub ? 'subShape' : 'noiseColor'
      const change = fields => edit({ [active]: true, ...fields })
      return <div key={key} className="aux-row" data-enabled={p[active]}>
        <div className="aux-source">
          <IconButton title={(p[active] ? 'Disable ' : 'Enable ') + key} aria-pressed={p[active]}
            onClick={() => edit({ [active]: !p[active] })}><Power/></IconButton>
          <h3>{name}</h3>
          {routing(key, name, p[key + 'Route'])}
        </div>
        <select aria-label={isSub ? 'Sub waveform' : 'Noise color'} value={p[shape]}
          title={isSub ? 'Waveform one or two octaves below the note' : 'Noise spectrum before filter routing'}
          onChange={e => change({ [shape]: e.target.value })}>
          {(isSub ? subShapes : noiseColors).map(value =>
            <option value={value} key={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
        </select>
        {isSub ? <select aria-label="Sub octave" title="Octaves below the played pitch"
          value={p.subOctave} onChange={e => change({subOctave: +e.target.value})}>
          <option value="-1">−1</option><option value="-2">−2</option>
        </select> : <button title="Focus effects" aria-label="Focus effects" onClick={focusEffects}>FX <Maximize2/></button>}
        {knob(level, '', { name: name + ' level', hint: name + ' level', reset: auxiliaryDefaults[level],
          value: p[level], onChange: value => change({ [level]: value }) })}
      </div>
    })}
  </section>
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
const filterHz = value => value < 1000 ? Math.round(value) : +(value / 1000).toFixed(2) + 'k'
function FilterGraph({ patch: p, edit, id = 'filter-curve', max = 20000 }) {
  const x = (320 * Math.log(p.cutoff / 40)) / Math.log(max / 40),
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
  return <Plot d={linePath(data, 320, 100)} id={id}
    title="Drag horizontally to change cutoff and vertically to change resonance"
    adjust={(startX, startY) => (mx, my) => edit({
      cutoff: Math.round(clamp(p.cutoff * (max / 40) ** ((mx - startX) / 320), 40, max)),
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

const contourNames = ['env', 'env2', 'env3']
function EnvelopeBank({ patch, design, edit, editDesign, knob, selected, choose, openMatrix, zoom, focused }) {
  const banks = modEnvelopes(design)
  const gain = selected === 'env'
  const index = contourNames.indexOf(selected) - 1
  const contour = gain ? patch : banks[index]
  const reset = gain ? defaults : modEnvelopes()[index]
  const name = gain ? 'Amplitude envelope' : 'Envelope ' + (index + 2)
  const options = targets(design)
  const links = design.routes.filter(r => r.source === selected).map(r => options[r.target])
  const help = (gain ? 'Env 1 controls note volume.' : name + ' shapes only the destinations you assign.') +
    (links.length ? ' Routed to ' + links.join(', ') + '.' : ' Drag onto a highlighted dial or choose a destination in Matrix.')
  function update(fields) {
    if (gain) return edit(fields)
    editDesign({ envelopes: banks.map((row, i) => i === index ? { ...row, ...fields } : row) })
  }
  return <section className="module envelope" aria-label="Envelopes" data-bank={selected}>
    <header>
      <div className="envelope-tabs" role="group" aria-label="Edit envelope">
        {contourNames.map((key, i) => !i && patch.assetId ? null :
          <button key={key} aria-label={'Edit envelope ' + (i + 1)} aria-pressed={selected === key}
            data-tip={i ? 'Edit an independent modulation envelope. Drag to a destination or assign it in Matrix.' :
              'Edit the amplitude envelope. It controls the volume of each note.'}
            draggable onDragStart={e => e.dataTransfer.setData('phase/source', key)}
            onClick={() => choose(key)}>Env {i + 1}</button>)}
      </div>
      <button className="source-tag" draggable aria-label={'Route envelope ' + (index + 2)}
        data-tip={help + ' Click to open Matrix.'} aria-description={help}
        onDragStart={event => event.dataTransfer.setData('phase/source', selected)}
        onClick={() => openMatrix(selected)}>↔ {gain ? 'Amp' : links.length ? '×' + links.length : 'Route'}</button>
      {zoom('envelope')}
    </header>
    {focused && <p className="envelope-help">{help}</p>}
    <Envelope patch={contour} edit={update}/>
    <div className="knobs">
      {['attack', 'decay', 'sustain', 'release'].map(key => {
        const label = key[0].toUpperCase() + key.slice(1)
        return knob(key, label, {
          value: contour[key], reset: reset[key], name: gain ? label : name + ' ' + key,
          hint: name + ' · ' + label, onChange: value => update({ [key]:value }),
          ...(key !== 'sustain' && { unit:'s', max:key === 'release' ? 8 : 4, curve:'square' }),
        })
      })}
    </div>
  </section>
}

function Lfo({ patch: p, edit, rack }) {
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
    title={rack ? "Drag horizontally for speed. Set each destination’s depth in the matrix." : "Drag horizontally for speed and vertically for modulation depth"}
    adjust={(startX, startY) => (mx, my) => edit({
      lfoRate: clamp(p.lfoRate * 400 ** ((mx - startX) / 320), 0.05, 20),
      lfoAmount: clamp(p.lfoAmount + (startY - my) / 100, 0, 1),
    })} />
}
function Keyboard({ patch, modal, bpm=120, workshop }) {
  const [sounding, showNotes] = useState([])
  const [error, problem] = useState('')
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
    const releaseKeys = () => {
      if (!voices.current.size) return
      voices.current.clear()
      performance.stop()
      mark([])
    }
    const unsubscribe = onPreviewStop(releaseKeys)
    // A rest can schedule an arpeggio before the audio context installs
    // its first blur listener. Cancel pending keyboard input immediately.
    window.addEventListener('blur', releaseKeys)
    return () => {
      window.removeEventListener('blur', releaseKeys)
      unsubscribe()
      releaseKeys()
      stopPreview()
    }
  }, [octave, octaves, modal, patch.id, performance])
  useEffect(() => {
    const keyDown = (e) => {
      if (modal || e.repeat || e.metaKey || e.ctrlKey || e.altKey ||
          e.target.closest?.('input:not([type=range]), select, textarea, [contenteditable=true]')) return
      const key = e.key.toLowerCase()
      if (binding.includes(key)) {
        e.preventDefault()
        press(key, binding.indexOf(key))
      }
      if (key === '.') stopPreview()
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
        aria-pressed={down.includes(i) || played}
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
    <>
    <DirectMidi controller={performance} patch={patch} bpm={bpm} held={sounding} inactive={modal}
      problem={problem} record={() => workshop('playing', { recordMidi: true, buffer: patch.buffer })} />
    {error && <small className="failure" role="alert">{error}</small>}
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
    </>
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
  const [page, selectPage] = useState(p.assetId ? 'Sampler' : 'Synth')
  const isEditor = page === 'FX' || page === 'Matrix'
  const [matrixSource, setMatrixSource] = useState(null)
  const [envelope, selectEnvelope] = useState(p.assetId ? 'env2' : 'env')
  const [rackLfo, selectRackLfo] = useState(false)
  const sample = patches.find(s => s.assetId)
  const synth = patches.find(s => !s.assetId)
  const voice = p.assetId ? sampler.voices.find(v => v.slug === p.slug) : p
  function showPage(next) {
    focus(null)
    expand('')
    report('')
    if (next === 'Sampler' && !p.assetId) return sample ? selectSound(sample.id) : resample()
    if (next === 'Synth' && p.assetId) return synth ? selectSound(synth.id) : createSound()
    selectPage(next)
  }
  function listen(solo) {
    let patch = voice
    if (solo) {
      patch = { ...p, subEnabled: false, noiseEnabled: false }
      // Audition a temporary bank without muting the saved patch or altering a hybrid.
      if (source) delete patch.design
      for (const id of oscillatorFields) {
        if (p[id] || id === solo) patch[id] = { ...(p[id] ?? defaultOscillator(id)), enabled: id === solo }
      }
    }
    const release = previewNote(patch, patch.slug === 'sub_drift' ? 41 : 60)
    setTimeout(release, 650)
  }
  const [expanded, expand] = useState('')
  const [showBank, viewBank] = useState(false)
  const [routeError, report] = useState('')
  const [midiError, midiProblem] = useState('')
  const empty = useMemo(newDesign, [])
  const design = p.design ?? empty
  const filter = secondFilter(design.rack)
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
    if (modal || (!field && !expanded && !isEditor && page !== 'Tools')) return
    function restore(event) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        if (!field && !expanded) showPage(p.assetId ? 'Sampler' : 'Synth')
        else {
          focus(null)
          expand('')
        }
      }
    }
    document.addEventListener('keydown', restore)
    return () => document.removeEventListener('keydown', restore)
  }, [modal, field, expanded, page])
  // A dormant C or D costs nothing in a saved patch. Looking at a tab
  // is not a project edit. Enable it on the first control change.
  function editOsc(fields) {
    const id = oscillatorFields.find(id => fields[id])
    edit(!id || p[id] ? fields : { ...fields, [id]:{ ...defaultOscillator(id), enabled:true, ...fields[id] } })
  }
  function routing(id, name, value) {
    function change(route) {
      const fields = oscillatorFields.includes(id) ? { [id]:{ route } } : { [id + 'Route']:route }
      // Only explicit F2 or parallel routing adds a missing filter. Keep a
      // bypassed insert bypassed, and put both edits in a single undo step.
      if ((route === 'filter2' || route === 'parallel') && filter.index < 0) {
        if (filter.full) return report('Free an FX slot to add Filter 2.')
        fields.design = { ...design, rack:[...design.rack, filter.fx] }
      }
      report('')
      editOsc(fields)
    }
    return <FilterRoute {...{name, value, filter, change}}/>
  }
  function chooseMatrixSource(key) {
    setMatrixSource(key)
    if (contourNames.includes(key) && (!p.assetId || key !== 'env')) selectEnvelope(key)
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
        <div className="lab-pages" role="group" aria-label="Sound Lab views">
          <strong>Sound Lab</strong>
          {['Synth','Matrix','FX','Sampler','Tools'].map(name => <button key={name}
            aria-pressed={page === name} onClick={() => showPage(name)}
            title={name === 'Sampler' && !sample ? 'Resample audio to create your first sampler' :
              name === 'Synth' && !synth ? 'Create a synth sound' : 'Open ' + name}>{name}</button>)}
          <MidiToggle problem={midiProblem}/>
        </div>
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
        <button className="lab-listen" title="Preview the current instrument" aria-label="Preview instrument"
          onClick={() => listen()}><Play/><span>Preview</span></button>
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
      {midiError && <small className="failure" role="alert">{midiError}</small>}
      {(page === 'Tools' || (p.assetId && !isEditor)) &&
        <Toolbox open={workshop} patch={p} expanded={page === 'Tools'}/>}
      {page === 'Tools' ? <Keyboard patch={voice} modal={modal} bpm={bpm} workshop={workshop}/> :
        p.assetId && !isEditor ? <Sampler bpm={bpm} {...sampler} instrument={p} edit={edit} modal={modal} Keyboard={Keyboard} workshop={workshop} /> : <>
      {source && !isEditor && <div className="voice-source-bar">
        <button title="Edit the source currently heard on the keyboard" onClick={() => workshop(tool)}>
          <AudioLines /> Playing · {source}
        </button>
        <span>{showBank ? 'Stored settings only. Select Oscillators in Engines to use them.' : 'This source replaces the oscillator bank.'}</span>
        <button onClick={() => { viewBank(!showBank); focus(null); expand('') }}>
          {showBank ? 'Show active source' : 'Show stored oscillators'}
        </button>
      </div>}
      {field && <div className="lab-osc-nav">
        <OscillatorStrip patch={p} field={field} focus={focus} />
        <button title="Audition only this oscillator without changing the patch" onClick={() => listen(field)}>
          <Play/>Solo {field[3]}
        </button>
        <button className="primary" onClick={() => focus(null)}>Done</button>
      </div>}
      {field ? <OscillatorDetails patch={p} field={field} edit={edit} change={editOsc}>
        <Oscillator osc={p[field] ?? defaultOscillator(field)} id={field} change={editOsc} openWave={openWave} routing={routing} detailed />
      </OscillatorDetails> : <div className="modules voice-bank" data-focus={expanded} data-page={page}>
        {page === 'Matrix' ? <MatrixPage from={matrixSource ?? 'lfo'} pick={chooseMatrixSource} knob={knob} design={design} change={editDesign} report={report} open={workshop}/> :
          page === 'FX' ? <EffectsPage routeMacro={id => { setMatrixSource(id); showPage('Matrix') }} design={design} change={editDesign} knob={knob} mapping={mapping}/> :
          activeBank ? oscillatorFields.map(id => (
          <Oscillator key={id} osc={p[id] ?? defaultOscillator(id)} id={id} change={editOsc} openWave={openWave} focus={focus} routing={routing} />
        )) : <SourcePanel design={design} change={editDesign} open={workshop} />}
        {!p.assetId && <>
        <section className="module filter">
          <header>
            <h3 data-tip="Serial, F1 and parallel sources feed this filter. Choose a path beside each oscillator, sub or noise source.">Filter 1</h3>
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
          <div className="filter-response">
            <FilterGraph patch={p} edit={edit} />
            <div className="knobs">
              {knob('cutoff', 'Cutoff', { min: 40, max: 20000, curve: 'log', unit: 'Hz',
                format: expanded ? undefined : filterHz, ...mapping('cutoff') })}
              {knob('resonance', expanded ? 'Resonance' : 'Res', { name: 'Resonance', hint: 'Resonance' })}
              {knob('envAmount', expanded ? 'Envelope' : 'Env', { name: 'Envelope', hint: 'Filter envelope amount', min: -1 })}
              {knob('drive', 'Drive')}
            </div>
          </div>
        </section>
        <InsertFilter design={design} change={editDesign} knob={knob} mapping={mapping}
          Graph={FilterGraph} format={filterHz} open={workshop}/>
        </>}
        <EnvelopeBank patch={p} {...{ design, edit, editDesign, knob, zoom }}
          selected={envelope} choose={chooseMatrixSource} focused={expanded === 'envelope'}
          openMatrix={key => { chooseMatrixSource(key); showPage('Matrix') }}/>
        {!p.assetId && <>
        <section className="module lfo">
          <header>
            <button aria-pressed={!rackLfo} title="Synth LFO · Modulate one target and oscillator motion"
              onClick={() => selectRackLfo(false)}>LFO 1</button>
            <button aria-pressed={rackLfo} draggable title="Rack LFO · Drag to a destination or set depths in the matrix"
              onDragStart={e => e.dataTransfer.setData('phase/source', 'lfo')}
              onClick={() => selectRackLfo(true)}>↔ LFO 2</button>
            <Select
              title={rackLfo ? 'LFO 2 shape' : 'LFO shape'}
              value={rackLfo ? design.shape : p.lfoShape}
              onChange={shape => rackLfo ? editDesign({ shape }) : edit({ lfoShape: shape })}
              options={['sine', 'triangle', 'sawtooth', 'square'].map((k) => [
                k,
                k[0].toUpperCase() + k.slice(1),
              ])}
            />
            {zoom('LFO')}
          </header>
          {rackLfo ? <>
            <Lfo rack patch={{lfoRate: design.rate, lfoShape: design.shape, lfoAmount: 0}}
              edit={({lfoRate}) => editDesign({ rate: Math.min(16, lfoRate) })}/>
            <div className="knobs">
              {knob('rackSpeed', 'Rate', { name: 'LFO 2 rate', value: design.rate, reset: 1,
                min: .05, max: 16, curve: 'log', unit: 'Hz', onChange: rate => editDesign({ rate }) })}
              <button className="lab-depths" onClick={() => { setMatrixSource('lfo'); showPage('Matrix') }}>
                Depths · {design.routes.filter(r => r.source === 'lfo').length} routes <ChevronRight/>
              </button>
            </div>
          </> : <>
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
          </>}
        </section>
        {page === 'Synth' && !source && expanded !== 'effects' ?
          <SubNoise patch={p} edit={edit} knob={knob} routing={routing} focusEffects={() => expand('effects')}/> :
        <section className="module effects">
          <header>
            <h3>Effects &amp; output</h3>
            <MenuButton title="Toggle inserts or open rack" aria-label="Instrument inserts" align="right"
              menu={<>
                {design.rack.map((fx, i) => <button key={fx.id} aria-pressed={fx.enabled}
                  title={'Toggle ' + effects[fx.type][0] + ' · ' + Math.round(fx.mix * 100) + '% wet'}
                  className={fx.enabled ? 'chosen' : ''}
                  onClick={() => editDesign({rack: design.rack.map(row => row === fx ? {...row, enabled: !row.enabled} : row)})}>
                  <Power/>{i+1} · {effects[fx.type][0]}
                </button>)}
                <button onClick={() => showPage('FX')}><Plus/>Add an effect</button>
              </>}>
              <AudioLines size={16}/>{design.rack.length}<ChevronDown/>
            </MenuButton>
            {zoom('effects')}
          </header>
          <div className="fx-grid">
            {['delay', 'reverb', 'width', 'volume'].map((k, i) => (
              <div key={k}>{knob(k, ['Delay', 'Reverb', 'Width', 'Output'][i], k === 'volume' ? mapping('level') : {})}</div>
            ))}
          </div>
        </section>}
        </>}
        {!isEditor && <Routing design={design} change={editDesign} open={workshop} knob={knob} connect={connect}
          from={matrixSource ?? 'm0'} pick={chooseMatrixSource}/>}
      </div>}
      {routeError && <div className="voice-route-error" role="alert">{routeError}
        <button onClick={() => report('')}>Dismiss</button>
      </div>}
      <Toolbox open={workshop} patch={p}/>
      <div className="lab-playing">
        <span><Piano/>Keys</span>
        <select aria-label="Preview root" value={design.play.key}
          onChange={e => editDesign({ play: { ...design.play, key: +e.target.value } })}>
          {rootKeys.map((name,i) => <option key={name} value={i}>{name}</option>)}
        </select>
        {['scale','chord'].map(key => <select key={key} aria-label={'Preview ' + key} value={design.play[key]}
          onChange={e => editDesign({ play: { ...design.play, [key]: e.target.value } })}>
          {Object.keys(key === 'scale' ? scales : chords).map(name =>
            <option key={name} value={name}>{key === 'chord' && name === 'Off' ? 'Chord off' : name}</option>)}
        </select>)}
        <button title="Open Playing tools to record keyboard notes to Piano Roll" onClick={() => workshop('playing')}>
          <Circle/>Record notes…
        </button>
      </div>
      <Keyboard patch={voice} modal={modal} bpm={bpm} workshop={workshop} />
      </>}
    </div>
  )
}
