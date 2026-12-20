import React, { useState, useEffect, useRef } from 'react'
import { Boxes, AudioLines, SlidersHorizontal, Mic2, Dices, KeyboardMusic, Drum, Play, Square } from 'lucide-react'
import { motionCode } from './pattern.js'
import { noteRecorder } from './performance.js'
import { devices } from '../platform/devices.js'
import { Modal } from '../ui'
import { previewNote, stopPreview, updatePreview } from '../synth'
import { useRecording } from '../sampler/Sampler'
import { newDesign, engineSpecs } from './model'
import { Engines, Hybrid, Variations, Memories } from './Sources'
import RackPanel from './RackPanel'
import Playing from './Playing'
import './workshop.css'

const tools = {
  rack: ['FX rack', SlidersHorizontal],
  hybrid: ['Hybrid', Boxes],
  vocals: ['Vocals', Mic2],
  engines: ['Engines', AudioLines],
  drums: ['Drums', Drum],
  generate: ['Variations', Dices],
  playing: ['Playing tools', KeyboardMusic],
}
const help = {
  rack: 'Order effects, map macros and connect modulation to synth, effect or layer controls.',
  hybrid: 'Blend up to four synths, engines or samples. Set key ranges, velocity zones and layer effects.',
  vocals: 'Open the recording editor to process vocals, detect syllables and map chops to pads.',
  engines: 'Choose wavetable oscillators, granular, spectral, additive or physical modeling.',
  drums: 'Design a drum or a procedural texture from a repeatable seed.',
  generate: 'Lock parameters, generate variations and recall previous seeds.',
  playing: 'Set scale, chord, arpeggiator and glide. Capture keyboard notes into Piano Roll.',
}
export function Toolbox({ open, patch, expanded }) {
  const d = patch.design
  const activeSource = d?.layers.length ? 'hybrid' : d?.engine ?
    (['drum', 'texture'].includes(d.engine.type) ? 'drums' : 'engines') : null
  return (
    <div className="ws-tools" data-expanded={expanded || undefined} role="group" aria-label="Sound design">
      {Object.entries(tools).map(([key, [name, Icon]]) => (
        <button key={key} onClick={() => open(key)} title={help[key]} data-source={key === activeSource || undefined}>
          <Icon />
          {name}
          {key === 'rack' && d?.rack.length > 0 ? ' · ' + d.rack.length : ''}
          {key === 'hybrid' && d?.layers.length > 0 ? ' · ' + d.layers.length : ''}
          {expanded && <small aria-hidden="true">{help[key]}</small>}
        </button>
      ))}
    </div>
  )
}
function Recording({ asset, readAsset, mediaRevision, ready }) {
  const { buffer, error } = useRecording(asset, readAsset, mediaRevision)
  useEffect(() => {
    ready({ id: asset.id, buffer })
  }, [buffer, asset.id])
  return error ? <small role="alert">{error}</small> : null
}
export default function Workshop({
  initial,
  mode,
  assets,
  voices,
  readAsset,
  mediaRevision,
  bpm,
  save,
  close,
  fresh,
  sourceId,
  recordMidi = false,
  timeline,
}) {
  const [patch, change] = useState(() => ({ ...initial, design: initial.design ?? newDesign() }))
  const original = useRef(patch)
  const [page, show] = useState(mode)
  const [name, setName] = useState(initial.name)
  const [id, select] = useState(sourceId ?? assets[0]?.id)
  const [loaded, ready] = useState({})
  const [error, problem] = useState('')
  const [playing, mark] = useState(false)
  const [note, pitch] = useState(57)
  const [capture] = useState(() => noteRecorder(undefined, timeline))
  const [autoRecord, arm] = useState(recordMidi)
  const [grid, snap] = useState(() => devices.snapshot().connections.midi?.direct ? 0 : 240)
  const [pending, confirm] = useState(null)
  const timer = useRef(),
    voice = useRef(),
    retry = useRef()
  const d = patch.design
  const source = {
    assets,
    selected: id,
    asset: assets.find(a => a.id === id),
    select,
    buffer: loaded.id === id ? loaded.buffer : null,
  }
  function stop() {
    clearTimeout(timer.current)
    clearTimeout(retry.current)
    voice.current?.()
    voice.current = null
    stopPreview()
    mark(false)
  }
  useEffect(() => {
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      stop()
    }
  }, [])
  function audition(p) {
    stop()
    try {
      voice.current = previewNote(p, note, p.design.play.velocity)
      mark(true)
      timer.current = setTimeout(stop, 5000)
    } catch (e) {
      problem(e.message)
    }
  }
  function set(p, live = false) {
    change(p)
    problem('')
    clearTimeout(retry.current)
    if (voice.current && !live) retry.current = setTimeout(() => audition(p), 160)
  }
  function edit(fields) {
    const next = { ...patch, design: { ...d, ...fields } }
    const live = !patch.assetId && ('x' in fields || 'y' in fields)
    set(next, live)
    if (voice.current && live) {
      try {
        updatePreview(next)
      } catch (e) {
        problem(e.message)
      }
    }
  }
  function guard(action) {
    if (!capture.notes.length) return action()
    stop()
    confirm(() => action)
  }
  function submit(p, pattern) {
    if (capture.notes.length && !pattern?.phrase) return guard(() => submit(p, pattern))
    try {
      const clean = fresh ? { ...p, name: name.trim() } : p
      if (!clean.name) throw Error('Choose a name for the new sound.')
      if (!p.design.play.steps) throw Error('Enter a rhythm in Playing tools.')
      const names = p.design.macros.map(m => m.name)
      if (new Set(names).size !== 4 || names.some(name => !/^[a-z]/.test(name)))
        throw Error('Use four distinct macro names starting with a letter.')
      save(clean, pattern, fresh || p !== original.current)
    } catch (e) {
      problem(e.message)
    }
  }
  const props = { patch, d, edit, set, problem, voices, source, audition, bpm, save: submit, capture }
  const synth = !patch.assetId
  const sourceName = !synth
    ? 'Sampler'
    : d.layers.length
      ? d.layers.length + ' layers'
      : d.engine
        ? engineSpecs[d.engine.type][0]
        : 'Oscillators'
  const automated = d.routes.some(r => /^m[0-3]$/.test(r.source))
  return (
    <Modal
      title={tools[page][0] + ' · ' + patch.name}
      width={964}
      onClose={() => (pending ? confirm(null) : guard(close))}
    >
      <div className="workshop">
        {pending ? (
          <section className="ws-block" role="alert">
            <h3>Discard the captured notes?</h3>
            <small>Use Add to Piano Roll in Playing tools to keep this take with your sound.</small>
            <div className="ws-row">
              <button
                onClick={() => {
                  show('playing')
                  confirm(null)
                }}
              >
                Return to take
              </button>
              <button
                onClick={() => {
                  capture.reset()
                  confirm(null)
                  pending()
                }}
              >
                Discard take
              </button>
            </div>
          </section>
        ) : (
          <>
            <nav className="ws-row">
              {Object.entries(tools)
                .filter(([key]) => key !== 'vocals' && (synth || ['rack', 'playing'].includes(key)))
                .map(([k, [title]]) => (
                  <button
                    key={k}
                    title={help[k]}
                    aria-pressed={page === k}
                    onClick={() => {
                      if (page !== k) {
                        stop()
                        arm(false)
                        show(k)
                        problem('')
                      }
                    }}
                  >
                    {title}
                  </button>
                ))}
            </nav>
            {fresh && (
              <label>
                New synth name <input value={name} maxLength={64} onChange={e => setName(e.target.value)} />
              </label>
            )}
            {source.asset && ['rack', 'engines', 'hybrid'].includes(page) && (
              <Recording key={id} {...{ asset: source.asset, readAsset, mediaRevision, ready }} />
            )}
            {page === 'rack' ? (
              <RackPanel {...props} />
            ) : page === 'hybrid' ? (
              <Hybrid {...props} />
            ) : page === 'generate' ? (
              <Variations {...props} />
            ) : page === 'playing' ? (
              <Playing {...props} autoRecord={autoRecord && !capture.notes.length}
                grid={grid} snap={snap} newTake={() => guard(() => arm(true))} />
            ) : (
              <Engines key={page} {...props} drums={page === 'drums'} />
            )}
            {synth && page !== 'playing' && <Memories {...props} />}
            {page !== 'playing' && (
              <div className="ws-code">
                <code>{motionCode(patch)}</code>
                <button onClick={() => submit(patch, { code: true })}>Add pattern</button>
                {!automated && <small>Connect a macro in FX rack to hear the macro sequence.</small>}
              </div>
            )}
            <div className="ws-foot ws-row">
              {error && (
                <p className="failure" role="alert">
                  {error}
                </p>
              )}
              {page !== 'playing' && (
                <>
                  <button onClick={() => (playing ? stop() : audition(patch))}>
                    {playing ? <Square /> : <Play />}
                    {playing ? 'Stop note' : 'Play note'}
                  </button>
                  <select
                    aria-label="Audition pitch"
                    value={note}
                    onChange={e => {
                      stop()
                      pitch(+e.target.value)
                    }}
                  >
                    {[36, 45, 48, 57, 60, 69, 72].map(m => (
                      <option key={m} value={m}>
                        {m % 12 ? 'A' : 'C'}
                        {Math.floor(m / 12) - 1}
                      </option>
                    ))}
                  </select>
                  <small>{sourceName}</small>
                </>
              )}
              <span className="spacer" />
              <button onClick={() => guard(close)}>Cancel</button>
              <button className="primary" onClick={() => submit(patch)}>
                {fresh ? 'Create sound' : 'Save sound'}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
