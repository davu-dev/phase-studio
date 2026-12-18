import React, { useEffect, useRef, useState } from 'react'
import { AudioLines } from 'lucide-react'
import { Modal } from '../ui'
import { baseName, cleanName, mixTracks, unique } from '../project'
import { songEnd } from '../studio/transport'
import { ticksPerBeat } from '../studio/time'
import { renderSample } from './render'
import './resample.css'

const beats = n => +(n / ticksPerBeat).toFixed(6)
const sources = { pattern:'Pattern', track:'Track', mix:'Studio mix', delay:'Delay return', reverb:'Reverb return' }

export default function Resample({ song, patternId, trackId, selection, sampleHost, readAsset, save, open, close }) {
  const tracks = mixTracks(song)
  const arrange = song.mode === 'arrange'
  const defaultPattern = patternId || song.active || song.patterns[0]?.id
  const [kind, setKind] = useState(patternId || (!arrange && defaultPattern) || (arrange && !song.clips.length && defaultPattern)
    ? 'pattern' : 'mix')
  const [pattern, pickPattern] = useState(defaultPattern)
  const [track, pickTrack] = useState(trackId || tracks[0]?.id)
  const [start, setStart] = useState(selection && !patternId ? 1 + beats(selection.start) : 1)
  const [length, setLength] = useState(selection && !patternId ? beats(selection.end - selection.start) : 4)
  const [tail, setTail] = useState(0)
  const [name, rename] = useState(null)
  const [error, fail] = useState('')
  const [progress, report] = useState(null)
  const controller = useRef()
  const busy = progress !== null
  const rows = kind === 'pattern' ? song.patterns : kind === 'track' ? tracks : null
  const id = kind === 'pattern' ? pattern : track
  const part = rows?.find(row => row.id === id)
  const title = part ? baseName(part.name) : song.name + ' ' + sources[kind].toLowerCase()
  const proposed = unique((title || 'Sound').slice(0, 55) + ' render.wav', song.assets, true)
  useEffect(() => () => controller.current?.abort(), [])
  function cancel() {
    controller.current?.abort()
    close()
  }
  async function render(e) {
    e.preventDefault()
    if (controller.current) return
    const control = new AbortController()
    controller.current = control
    const { signal } = control
    const warnings = new Set()
    try {
      fail('')
      const label = cleanName((name ?? baseName(proposed)).replace(/\.wav$/i, '').trim())
      const filename = unique(cleanName(label + '.wav'), song.assets, true)
      const first = Math.round((Number(start) - 1) * ticksPerBeat)
      const range = { start:first, end:first + Math.round(Number(length) * ticksPerBeat) }
      report(0)
      const bytes = await renderSample(song, {
        kind, patternId:pattern, trackId:track, range, tailSeconds:Number(tail),
        signal, sampleHost, readAsset, onProgress:report, onWarning:w => warnings.add(w.message),
      })
      signal.throwIfAborted()
      report(1)
      const asset = await save(bytes, filename, signal)
      signal.throwIfAborted()
      if (asset.name !== filename) warnings.add('Identical audio already exists. Opened ' + asset.name + '.')
      open(asset, undefined, [...warnings])
    } catch (err) {
      if (!signal.aborted) {
        fail([err.message, ...warnings].join(' '))
        report(null)
        controller.current = null
      }
    }
  }
  return <Modal title="Resample to Sound Lab" width={506} onClose={cancel}>
    <form className="resample-form" onSubmit={render}>
      <fieldset disabled={busy}>
        <label>Source
          <select value={kind} onChange={e => { setKind(e.target.value); fail('') }}>
            {Object.entries(sources).map(([value, label]) =>
              <option key={value} value={value} disabled={value === 'pattern' ? !song.patterns.length : value === 'track' && !tracks.length}>{label}</option>)}
          </select>
        </label>
        {rows && <label>{sources[kind]}
          <select value={id} onChange={e => (kind === 'pattern' ? pickPattern : pickTrack)(e.target.value)}>
            {rows.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>}
        <small>{kind === 'pattern' ? 'Plays the pattern on its own, including when muted or unplaced.' :
          kind === 'track' ? 'Isolates this track at its mixer level, including when muted.' :
          kind === 'mix' ? 'Uses the current mix, including solos and mutes.' :
          'Captures only the wet mixer return. Turn up its send on an audible track.'}</small>
        <div className="rs-row rs-ranges">
          <label>Start beat<input required type="number" step="any" min="1" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label>Beats<input required type="number" step="any" min=".001" value={length} onChange={e => setLength(e.target.value)} /></label>
          <label>Tail (s)<input type="number" required min="0" max="30" step="any" value={tail} onChange={e => setTail(e.target.value)} /></label>
        </div>
        <div className="rs-row rs-presets">
          {[1,2,4,8].map(n => <button key={n} type="button" aria-pressed={+length === n*4}
            onClick={() => setLength(n*4)}>{n} bar{n === 1 ? '' : 's'}</button>)}
          {arrange && songEnd(song) > 0 && <button type="button" onClick={() => {
            setStart(1); setLength(beats(songEnd(song)))
          }}>Full song</button>}
          {selection && <button type="button" onClick={() => {
            setStart(1 + beats(selection.start)); setLength(beats(selection.end - selection.start))
          }}>Use selection</button>}
        </div>
        <label>Sample name<input required maxLength={68} value={name ?? baseName(proposed)} onChange={e => rename(e.target.value)} /></label>
        <small>Stereo WAV · 44.1 kHz · Original levels · 64 MiB limit</small>
      </fieldset>
      {error && <p className="failure" role="alert">{error}</p>}
      {busy && <progress aria-label="Rendering sample" max="1" value={progress} />}
      <footer>
        <button type="button" className="secondary" onClick={cancel}>Cancel</button>
        <button type="submit" className="primary" disabled={busy}><AudioLines />{busy ? 'Rendering…' : 'Render and edit'}</button>
      </footer>
    </form>
  </Modal>
}
