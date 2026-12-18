import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Square, Trash2 } from 'lucide-react'
import { useRecording } from '../sampler/Sampler'
import { gridFor } from '../studio/conductor'
import { instruments } from '../synthVoices'
import { IconButton, Modal } from '../ui'
import { NumberBox } from '../visual/EditorTools'
import { editNotes } from '../visual/phraseEdits'
import { recordingTempoMap } from './comp'
import { notePreview } from './notePreview'
import { arrangeNotes, reviewThreshold } from './transcribe'
import './noteReview.css'

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const pitchName = midi => names[midi % 12] + (Math.floor(midi / 12) - 1)

function useAnalysis(buffer, start, end, bpm, tempoMap) {
  const [result, set] = useState(null)
  useEffect(() => {
    if (!buffer) return
    set(null)
    const worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = e => { set(e.data); worker.terminate() }
    worker.onerror = () => {
      set({ error: 'Unable to analyze this recording. Try a shorter section.' })
      worker.terminate()
    }
    const channels = Array.from({ length: buffer.numberOfChannels },
      (_, i) => buffer.getChannelData(i).slice(start, end))
    const rate = buffer.sampleRate
    worker.postMessage({ channels, rate, bpm, options: { tempoMap, offsetSeconds: start / rate } },
      channels.map(c => c.buffer))
    return () => worker.terminate()
  }, [buffer, start, end, bpm, tempoMap])
  return result
}

function NoteGrid({ rows, length, grid, update }) {
  return <div className="note-review-grid">
    <div className="note-headings" aria-hidden="true">
      <span>Note</span><span>MIDI</span><span>Start tick</span><span>Length</span><span />
    </div>
    {rows.map(({ id, confidence, event: e }, i) => {
      const label = 'Note ' + (i + 1)
      return <div key={id}>
        <span className={confidence < reviewThreshold ? 'note-weak' : ''}>
          <strong>{pitchName(e.midi)}</strong>
          <small>{Math.round(confidence * 100)}%{confidence < reviewThreshold && ' ?'}</small>
        </span>
        <NumberBox name={label + ' pitch'} value={e.midi} max={127}
          change={midi => update(i, { midi })} />
        {grid ? <><span>{e.tick}</span><span>{e.duration}</span></> : <>
          <NumberBox name={label + ' start tick'} value={e.tick} min={rows[i - 1]?.event.tick ?? 0}
            max={Math.min(rows[i + 1]?.event.tick ?? Infinity, length - e.duration)}
            change={tick => update(i, { tick })} />
          <NumberBox name={label + ' duration'} value={e.duration} min={1} max={length - e.tick}
            change={duration => update(i, { duration })} />
        </>}
        <IconButton title={'Remove note ' + (i + 1)} onClick={() => update(i)}><Trash2 /></IconButton>
      </div>
    })}
  </div>
}

function Review({ result, asset, buffer, start, end, voices, bpm, tempoMap, clock, tick, volume, close, save }) {
  const { phrase, confidence, uncertainRanges } = result
  const initial = () => phrase.events.map((event, id) => ({ id, event, confidence: confidence[id] }))
  const [notes, setNotes] = useState(initial)
  const [sound, setSound] = useState('piano')
  const [grid, setGrid] = useState(0)
  const [playing, setPlaying] = useState('')
  const [error, fail] = useState('')
  const preview = useRef()
  useEffect(() => () => preview.current?.abort(), [])

  const choices = voices.filter(v => /^(?!_$)[a-z_][a-z0-9_]*$/.test(v.slug))
  const raw = { length: phrase.length, events: notes.map(({ event }) => ({ ...event, sound })) }
  const proposal = grid ? editNotes(raw, raw.events.map((_, i) => i), { type: 'quantize', grid, strength: 1 }) : raw
  const rows = notes.map((n, i) => ({ ...n, event: proposal.events[i] }))
  function stop() {
    preview.current?.abort()
    setPlaying('')
    fail('')
  }
  function listen(mode) {
    stop()
    if (mode === playing) return
    const control = new AbortController()
    preview.current = control
    setPlaying(mode)
    function done(error) {
      if (control.signal.aborted) return
      stop()
      if (error) fail(error.message)
    }
    notePreview({
      buffer, start, end, volume, bpm, tempoMap, assetId: asset.id,
      voice: choices.find(v => v.slug === sound),
      phrase: mode === 'notes' ? proposal : null,
    }, control.signal, done).catch(done)
  }
  function update(index, values) {
    stop()
    setNotes(prev => values ? prev.map((n, i) =>
      i === index ? { ...n, event: { ...n.event, ...values } } : n) : prev.filter((_, i) => i !== index))
  }
  function insert() {
    stop()
    try {
      save(arrangeNotes(proposal, clock, tempoMap, start / buffer.sampleRate, tick))
      close()
    } catch (error) { fail(error.message) }
  }
  return <div className="note-review">
    <p role="status">{phrase.events.length ? notes.length + (notes.length === 1 ? ' note' : ' notes')
      : 'No steady notes detected. Try a clearer single melody.'}</p>
    <div className="note-actions">
      {['original', 'notes'].map(mode =>
        <button key={mode} className="secondary" disabled={mode === 'notes' && !notes.length}
          onClick={() => listen(mode)}>
          {playing === mode ? <Square /> : <Play />}{playing === mode ? 'Stop' : 'Play'} {mode}
        </button>)}
    </div>
    {phrase.events.length > 0 && <>
      <label className="dialog-line">Instrument
        <select aria-label="Instrument" value={sound} onChange={e => { stop(); setSound(e.target.value) }}>
          {choices.map(v => <option key={v.slug} value={v.slug}>{v.name}</option>)}
          {instruments.filter(s => !choices.some(v => v.slug === s)).map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
      <label className="dialog-line">Timing
        <select aria-label="Timing" value={grid} onChange={e => { stop(); setGrid(+e.target.value) }}>
          <option value="0">Original</option>
          <option value="240">Snap starts to 1/16</option>
          <option value="480">Snap starts to 1/8</option>
        </select>
      </label>
    </>}
    {uncertainRanges.length > 0 &&
      <details>
        <summary>Check pitch or overlapping sounds · {uncertainRanges.length} uncertain {uncertainRanges.length === 1 ? 'section' : 'sections'}</summary>
        <small>{uncertainRanges.map(r => r.start.toFixed(2) + '–' + r.end.toFixed(2) + ' s').join(', ')}</small>
      </details>}
    {!!notes.length && <>
      <NoteGrid rows={rows} length={phrase.length} grid={grid} update={update} />
      <small>Pitch confidence shown under each note. Timing uses 960 ticks per quarter note.
        {grid ? ' Choose Original to edit ticks.' : ''}</small>
    </>}
    {error && <p className="failure" role="alert">{error}</p>}
    <footer>
      {!!phrase.events.length && <button className="secondary"
        onClick={() => { stop(); setNotes(initial()); setGrid(0) }}>Reset notes</button>}
      <button className="secondary" onClick={close}>Cancel</button>
      <button className="primary" disabled={!notes.length} onClick={insert}>Insert notes</button>
    </footer>
  </div>
}

export default function NoteReview({ asset, trimFrames, readAsset, voices, bpm, tempoMap: recorded, song, tick = 0, volume = .8, close, save }) {
  const { buffer, error } = useRecording(asset, readAsset)
  const { start, end } = trimFrames ?? { start: 0, end: asset.frames }
  const map = song?.tempoMap
  const clock = useMemo(() => gridFor({ tempoMap: map }, bpm), [map, bpm])
  // For an imported sample, review and snap on the grid where it will be
  // inserted. A take retains its original clock even after being moved.
  const tempoMap = useMemo(() => recorded ?? recordingTempoMap({ tempoMap: map }, {
    start: tick, sampleRate: asset.sampleRate, offsetFrames: start, frames: end,
  }), [recorded, map, tick, asset.sampleRate, start, end])
  const result = useAnalysis(buffer, start, end, bpm, tempoMap)
  return <Modal title="Hum to notes" width={540} onClose={close}>
    <p>{asset.name} · {((end - start) / asset.sampleRate).toFixed(2)} s · {recorded?.length ? 'Recorded tempo'
      : map?.length ? 'Project tempo map' : bpm + ' BPM'}</p>
    <small>Review a single melody before adding it to the piano roll. The original recording stays unchanged.</small>
    {error || result?.error ? <p className="failure" role="alert">{error || result.error}</p> :
      !result || !buffer ? <p role="status">Listening for notes…</p> :
        <Review {...{ result, asset, buffer, start, end, voices, bpm, tempoMap, clock, tick, volume, close, save }} />}
  </Modal>
}
