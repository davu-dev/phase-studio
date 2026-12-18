import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ClipboardPaste, Copy, Crop, Piano, Play, Redo2, Save, Scissors, Split, Square, Undo2 } from 'lucide-react'
import { Modal, IconButton } from '../ui'
import { baseName, cleanName, unique } from '../project'
import { decodeWav, verifyWav } from '../platform/media'
import { asWave, changeRegion, checkLength, copyRegion, frames, joinParts, movePart, parts, splitRegion, steps, whole } from './edit'
import { preview } from './preview'
import WaveCanvas from './WaveCanvas'
import './resample.css'

const modes = { select:'Edit', gain:'Gain', pitch:'Pitch', warp:'Warp', spectrum:'Spectrum', effects:'Effects' }
const effects = {
  reverse:'Reverse', fadeIn:'Fade in', fadeOut:'Fade out', declick:'Remove clicks',
  silence:'Remove silence', lowpass:'Low-pass filter', highpass:'High-pass filter', saturate:'Saturation',
}
const seconds = (n, rate) => (n / rate).toFixed(3) + ' s'

function processAudio(audio, edit, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./edit.worker.js', import.meta.url), { type:'module' })
    const abort = () => finish(null, signal.reason)
    function finish(data, error) {
      signal.removeEventListener('abort', abort)
      worker.terminate()
      if (error) reject(error)
      else resolve(data)
    }
    worker.onmessage = ({ data }) => finish(data, data.error && Error(data.error))
    worker.onerror = () => finish(null, Error('Could not process audio. Try a shorter selection.'))
    signal.addEventListener('abort', abort, { once:true })
    // Only copied samples are transferred. The original and undo buffers stay live.
    try { worker.postMessage({ audio, edit }, audio.channels.map(c => c.buffer)) }
    catch (error) { finish(null, error) }
  })
}

function useSpectrum(audio, enabled, fail) {
  const [result, set] = useState(null)
  useEffect(() => {
    if (!enabled) return
    const control = new AbortController()
    const copy = copyRegion({ audio, range:whole(audio) })
    processAudio(copy, { type:'analyze', width:960, height:384 }, control.signal)
      .then(image => set({ audio, image }))
      .catch(e => { if (!control.signal.aborted) fail(e.message) })
    return () => { control.abort(); set(null) }
  }, [audio, enabled, fail])
  return result?.audio === audio ? result.image : null
}

function Numeric({ label, value, set, min, max, step = 1 }) {
  return <label>{label}
    <input type="number" value={value} onChange={e => set(e.target.value)}
      min={min} max={max} step={step} required />
  </label>
}

function Sections({ doc, select, edit, save }) {
  const [fade, setFade] = useState('10')
  const list = parts(doc)
  const current = list.findIndex(p => p.start === doc.range.start && p.end === doc.range.end)
  return <div className="rs-sections">
    <div className="rs-row rs-parts" role="group" aria-label="Split sections">
      {list.map((p, i) =>
        <button key={i} aria-label={'Section ' + (i+1)} aria-pressed={current === i} onClick={() => select(p)}>
          {i+1} <span>{seconds(p.end-p.start, doc.audio.rate)}</span>
        </button>)}
    </div>
    <div className="rs-row rs-tools">
      <button disabled={current < 1} onClick={() => edit(() => movePart(doc,-1))}><ArrowLeft />Earlier</button>
      <button disabled={current < 0 || current === list.length-1} onClick={() => edit(() => movePart(doc,1))}>Later<ArrowRight /></button>
      <Numeric label="Overlap (ms)" min={.01} step="any" value={fade} set={setFade} />
      <button disabled={current < 1} onClick={() => edit(() => joinParts(doc,Math.round(+fade * doc.audio.rate / 1000)))}>
        Crossfade with previous
      </button>
      <button className="rs-apply" onClick={() => save(list)}>Save sections</button>
    </div>
  </div>
}

function EffectControls({ mode, points, band, doc, run, duration, setDuration }) {
  const [effect, choose] = useState('reverse')
  const [drive, setDrive] = useState('6')
  const [hz, setHz] = useState('1200')
  const [db, setDb] = useState('-12')
  const [threshold, setThreshold] = useState('-48')
  const [minimum, setMinimum] = useState('100')
  const filter = effect === 'highpass' || effect === 'lowpass'
  const { start, end } = doc.range
  function apply(e) {
    e.preventDefault()
    if (mode === 'spectrum') run({ type:mode, low:band[0], high:band[1], db:+db })
    else if (mode === 'warp') run({ type:mode, points, duration:(end-start) * Number(duration) / (100 * doc.audio.rate) })
    else if (mode !== 'effects') run({ type:mode, points })
    else if (filter) run({ type:'filter', mode:effect, hz:+hz })
    else run({ type:effect, drive:+drive, db:+threshold, ms:+minimum })
  }
  return <form onSubmit={apply} className="rs-row rs-tools">
    {mode === 'effects' && <>
      <label>Selection effect
        <select value={effect} onChange={e => choose(e.target.value)}>
          {Object.entries(effects).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {filter && <Numeric label="Cutoff (Hz)" min={1} max={Math.floor(doc.audio.rate/2)-1} value={hz} set={setHz} />}
      {effect === 'saturate' && <Numeric label="Drive (dB)" min={0} max={48} value={drive} set={setDrive} />}
      {effect === 'silence' && <>
        <Numeric label="Threshold (dB)" min={-96} max={0} value={threshold} set={setThreshold} />
        <Numeric label="Minimum (ms)" min={1} max={60000} value={minimum} set={setMinimum} />
      </>}
    </>}
    {mode === 'spectrum' && <Numeric label="Band gain (dB)" min={-120} max={36} step="any" value={db} set={setDb} />}
    {mode === 'warp' && <Numeric label="Duration (%)" min={25} max={400} step="any" value={duration} set={setDuration} />}
    <button type="submit" className="rs-apply" disabled={['gain','pitch'].includes(mode) && !points.length}>Apply to selection</button>
  </form>
}

function Editor({ original, asset, assets, range:initial, open, save, saveSections, make, close, volume, warnings }) {
  const [state, setState] = useState(() => ({
    current:{ audio:original, splits:[], range:initial ?? whole(original) }, past:[], future:[],
  }))
  const doc = state.current
  const { audio, range, splits } = doc
  const [mode, setMode] = useState('select')
  const [points, setPoints] = useState([])
  const [stretch, setStretch] = useState('100')
  const [band, setBand] = useState([0,Math.floor(audio.rate / 2)])
  const [name, rename] = useState(() => baseName(unique(baseName(asset.name).slice(0,56) + ' edit.wav', assets, true)))
  const [clipboard, copy] = useState(null)
  const [cursor, setCursor] = useState(null)
  const [error, fail] = useState('')
  const [busy, report] = useState('')
  const [message, inform] = useState('')
  const [leaving, ask] = useState(null)
  const [useSelection, trim] = useState(!!initial)
  const spectrum = useSpectrum(audio, mode === 'spectrum', fail)
  const listening = useRef()
  const operation = useRef()
  const changed = audio !== original
  const partial = range.start > 0 || range.end < frames(audio)
  const clipped = useMemo(() => audio.channels.some(c => c.some(n => Math.abs(n) > 1)), [audio])
  const parent = assets.find(a => a.id === asset.derivedFrom)

  useEffect(() => () => {
    listening.current?.abort()
    operation.current?.abort()
  }, [])
  function stop() {
    listening.current?.abort()
    listening.current = null
    setCursor(null)
  }
  function leave(next) {
    stop()
    if (operation.current) return operation.current.abort()
    if (changed || splits.length || points.length) ask(() => next)
    else next()
  }
  async function play() {
    if (listening.current) return stop()
    fail('')
    const control = new AbortController()
    listening.current = control
    setCursor(range.start)
    try { await preview(audio, range, volume, control.signal, setCursor) }
    catch (e) { if (!control.signal.aborted) fail(e.message) }
    finally { if (listening.current === control) stop() }
  }
  function select(range) {
    stop()
    fail('')
    setState(s => ({ ...s, current:{ ...s.current, range } }))
  }
  function edit(action) {
    stop()
    fail('')
    inform('')
    try {
      const next = typeof action === 'function' ? action() : action
      setState(s => steps(s, next))
      setPoints([])
    } catch (e) { fail(e.message) }
  }
  async function work(label, task) {
    if (operation.current) return
    const control = new AbortController()
    operation.current = control
    stop()
    fail('')
    report(label)
    try { await task(control.signal) }
    catch (e) { if (!control.signal.aborted) fail(e.message) }
    finally {
      operation.current = null
      report('')
    }
  }
  function process(effect) {
    work('Applying edit…', async signal => {
      if (effect.type === 'warp') {
        const length = frames(audio) - (range.end-range.start) + Math.round(effect.duration * audio.rate)
        checkLength(audio, length)
      }
      const result = await processAudio(copyRegion(doc), effect, signal)
      signal.throwIfAborted()
      const next = changeRegion(doc, result)
      edit(() => next)
      if (effect.type === 'warp') setStretch('100')
      inform('Applied to selection')
    })
  }
  function exportParts(list) {
    work('Saving sections…', async signal => {
      const files = list.map((range, i) => {
        const name = unique(baseName(asset.name).slice(0, 52) + ' part ' + (i+1) + '.wav', assets, true)
        return new File([asWave(copyRegion({ audio, range }))], name, { type:'audio/wav' })
      })
      await saveSections(files, signal)
      signal.throwIfAborted()
      inform('Sections saved to Sample library. Identical audio shares one WAV.')
    })
  }
  function finish(instrument) {
    work('Saving audio…', async signal => {
      let target = asset
      if (changed) {
        const label = cleanName(name.replace(/\.wav$/i, '').trim())
        const filename = unique(cleanName(label + '.wav'), assets, true)
        target = await save(asWave(audio), filename, signal, asset.id)
        signal.throwIfAborted()
        if (target.id === asset.id && !instrument) return inform('Identical audio. The source is already in Sample library.')
      }
      if (instrument) make(target, partial && useSelection ? { start:range.start, end:range.end } : undefined)
      else open(target, undefined, [target.derivedFrom === asset.id ? 'Saved a new version in Sample library.' : 'Opened existing identical audio.'])
    })
  }
  const duration = seconds(range.end-range.start, audio.rate)
  return <Modal title="Recording editor" width={896} onClose={() => leave(close)}>
    <div className="rs-editor">
      <fieldset disabled={!!busy || !!leaving}>
        <div className="rs-row rs-summary">
          <select aria-label="Recording" value={asset.id} onChange={e => {
            const next = assets.find(a => a.id === e.target.value)
            leave(() => open(next))
          }}>
            {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <small>{audio.channels.length === 1 ? 'Mono' : 'Stereo'} · {audio.bits}-bit · {audio.rate/1000} kHz · {seconds(frames(audio), audio.rate)}</small>
          {parent && <button className="rs-parent" onClick={() => leave(() => open(parent))}>Source · {parent.name}</button>}
        </div>
        {!!warnings?.length && <small className="rs-notice">{warnings.join(' ')}</small>}
        <div className="rs-row rs-play">
          <button className="secondary" onClick={play}>{cursor == null ? <><Play />Play selection</> : <><Square />Stop preview</>}</button>
          <output>{cursor == null ? duration : seconds(cursor-range.start, audio.rate)}</output>
          <button disabled={!partial} onClick={() => select(whole(audio))}>Select all</button>
          <span className="spacer" />
          <IconButton title="Undo recording edit" disabled={!state.past.length} onClick={() => edit('undo')}><Undo2 /></IconButton>
          <IconButton title="Redo recording edit" disabled={!state.future.length} onClick={() => edit('redo')}><Redo2 /></IconButton>
        </div>
        <div role="group" aria-label="Recording tools" className="rs-row rs-modes">
          {Object.entries(modes).map(([key,label]) =>
            <button key={key} aria-pressed={key === mode} onClick={() => {
              if (key !== mode) { setMode(key); setPoints([]); fail(''); inform('') }
            }}>{label}</button>)}
        </div>
        <WaveCanvas {...{ audio, range, setRange:select, points, setPoints, band, setBand, cursor, spectrum, splits }}
          targetFrames={Math.round((range.end - range.start) * +stretch / 100)}
          mode={mode === 'effects' ? 'select' : mode} />
        {mode === 'select' ? <>
          <div className="rs-row rs-tools">
            <button disabled={!partial} onClick={() => edit(() => {
              copy(copyRegion(doc))
              return changeRegion(doc,null)
            })}><Scissors />Cut</button>
            <button onClick={() => { copy(copyRegion(doc)); inform('Copied ' + duration) }}><Copy />Copy</button>
            <button disabled={!clipboard} title={range.atEnd ? 'Append at end' : 'Insert before the selection'} onClick={() => edit(() => changeRegion(doc,clipboard,true))}><ClipboardPaste />Paste</button>
            <button disabled={!clipboard} onClick={() => edit(() => changeRegion(doc,clipboard))}>Replace</button>
            <button disabled={!partial} onClick={() => edit(() => {
              const audio = copyRegion(doc)
              return { audio, range:whole(audio), splits:[] }
            })}><Crop />Keep selection</button>
            <button onClick={() => edit(() => splitRegion(doc))}><Split />Split</button>
            <button onClick={() => process({ type:'reverse' })}>Reverse</button>
          </div>
          {!!splits.length && <Sections {...{ doc, select, edit }} save={exportParts} />}
        </> : <EffectControls {...{ mode, points, band, doc, run:process }} duration={stretch} setDuration={setStretch} />}
        {clipped && <small className="rs-warn">Above 0 dBFS. Lower the gain before saving to avoid clipping.</small>}
        {changed && <label className="rs-name">New sample name
          <input maxLength={68} value={name} onChange={e => rename(e.target.value)} />
        </label>}
        {partial && <label className="rs-trim"><input type="checkbox" checked={useSelection}
          onChange={e => trim(e.target.checked)} />Use just the selection for the instrument</label>}
        <div className="rs-row rs-save">
          <small role="status">{points.length ? 'Apply your points to hear and save the changes.' : message ||
            (changed ? 'Save the edited audio as a new WAV. The original stays available.' :
            'Edits affect the selection. The source stays in Sample library.')}</small>
          <button className="secondary" disabled={!changed || !!points.length} onClick={() => finish(false)}><Save />Save copy</button>
          <button className="primary" disabled={!!points.length} onClick={() => finish(true)}><Piano />{changed ? 'Save and make instrument' : 'Make instrument'}</button>
        </div>
      </fieldset>
      {busy && <div className="rs-row"><span role="status">{busy}</span>
        <button className="secondary" onClick={() => operation.current?.abort()}>Cancel</button></div>}
      {error && <p role="alert" className="failure">{error}</p>}
      {leaving && <div className="rs-row rs-confirm">
        <span>Discard unsaved edits?</span>
        <button className="secondary" onClick={() => ask(null)}>Keep editing</button>
        <button className="danger" onClick={leaving}>Discard edits</button>
      </div>}
    </div>
  </Modal>
}

export default function RecordingEditor(props) {
  const { asset, readAsset, close } = props
  const [original, set] = useState(null)
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      const bytes = await readAsset(asset.id)
      await verifyWav(asset, bytes)
      if (!active) return
      const { channelData, sampleRate, bits } = decodeWav(bytes)
      set({ channels:channelData, rate:sampleRate, bits })
    }
    load().catch(e => { if (active) fail(e.message) })
    return () => { active = false }
  }, [asset, readAsset])
  if (!original) return <Modal title="Recording editor" onClose={close}>
    {error ? <p role="alert" className="failure">{error}</p> : <p role="status">Opening {asset.name}…</p>}
  </Modal>
  return <Editor {...props} original={original} />
}
