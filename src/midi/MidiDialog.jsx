import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from '../ui.jsx'
import { download } from '../project.js'
import { instruments } from '../synthVoices.js'
import { programs } from '../strudel/programs.js'
import { maxBytes, parseMidi, writeMidi } from './file.js'
import { defaultVoice, importMidi, importWarnings } from './import.js'
import { exportMidi } from './export.js'
import './midi.css'

function Report({ midi, voices, setVoice, patches, warnings = midi.warnings }) {
  const { parts, count, meterMap, tempoMap } = midi
  const { numerator, denominator } = meterMap[0]
  return <>
    <div className="midi-report">
      <strong>{count ? count.toLocaleString() + (count === 1 ? ' note' : ' notes') + ' · ' +
        parts.length + (parts.length === 1 ? ' part' : ' parts') : 'No MIDI notes in this range'}</strong>
      <small>{tempoMap[0].bpm} BPM · {numerator}/{denominator}
        {tempoMap.length > 1 && ' · ' + tempoMap.length + ' tempos'}
        {meterMap.length > 1 && ' · ' + meterMap.length + ' meters'}</small>
    </div>
    <div className="midi-parts">
      {parts.map(({ channel, program, name, notes }, i) => (
        <div className="dialog-line" key={i}>
          <span>{name}<small>Ch {channel} · {channel === 10 ? 'Drums' :
            'GM ' + (program + 1) + ' ' + programs[program].slice(3).replaceAll('_', ' ')} · {notes.length} {notes.length === 1 ? 'note' : 'notes'}</small></span>
          {voices && <select aria-label={'Voice for ' + name} value={voices[i]} onChange={e => setVoice(i, e.target.value)}>
            <optgroup label="Built-in">
              {['drums', ...instruments].map(voice => <option key={voice} value={voice}>{voice}</option>)}
            </optgroup>
            {!!patches.length && <optgroup label="Sound Lab">
              {patches.map(p => <option key={p.id} value={'patch:' + p.id}>{p.name}</option>)}
            </optgroup>}
          </select>}
        </div>
      ))}
    </div>
    {warnings.length > 0 && <ul className="midi-warnings">{warnings.map(text => <li key={text}>{text}</li>)}</ul>}
  </>
}

function Import({ initial, song, close, onImport }) {
  const input = useRef()
  const patches = song.patches.filter(p => /^(?!_$)[a-z_][a-z0-9_]{0,95}$/.test(p.slug))
  const [file, select] = useState(initial)
  const [midi, load] = useState()
  const [voices, setVoices] = useState([])
  const [error, fail] = useState('')
  useEffect(() => {
    if (!file) return
    let current = true
    async function read() {
      try {
        if (file.size > maxBytes) throw Error('Choose a MIDI file up to 8 MB.')
        const bytes = await file.arrayBuffer()
        if (!current) return
        const result = parseMidi(bytes)
        setVoices(result.parts.map(defaultVoice))
        load(result)
      } catch (e) {
        if (current) fail(e.message)
      }
    }
    read()
    return () => { current = false }
  }, [file])
  function submit() {
    try {
      if (onImport(importMidi(midi, file.name, voices, patches)) !== false) close()
    } catch (e) { fail(e.message) }
  }
  return <>
    <p>Open a type 0 or 1 MIDI file in a new Arrange project. Choose a voice for each part. Channel 10 defaults to drums.</p>
    <input hidden ref={input} aria-label="MIDI file" type="file" accept=".mid,.midi,audio/midi,audio/x-midi" onChange={e => {
      if (!e.target.files.length) return
      select(e.target.files[0])
      e.target.value = ''
      load(null)
      fail('')
    }} />
    <button className="secondary" onClick={() => input.current.click()}>{file ? 'Choose another file' : 'Choose MIDI file'}</button>
    {!file && <small className="midi-file">.mid or .midi · up to 8 MB</small>}
    {file && <small className="midi-file">{file.name}{midi && ' · Type ' + midi.format + ' · ' + midi.ppq + ' PPQ'}</small>}
    {midi && <Report midi={midi} voices={voices} patches={patches} warnings={importWarnings(midi, voices)}
      setVoice={(index, value) => setVoices(voices.map((v, i) => i === index ? value : v))} />}
    {midi && !!patches.length && <small className="midi-file">Selected Sound Lab patches are copied into the new project.</small>}
    {error && <p role="alert" className="failure">{error}</p>}
    <footer>
      <button className="secondary" onClick={close}>Cancel</button>
      <button className="primary" disabled={!midi} onClick={submit}>Create project</button>
    </footer>
  </>
}

function Export({ song, trace: currentTrace, selection, close, openImport }) {
  // Keep the pass and its end stable while the transport continues to run.
  const [trace] = useState(currentTrace)
  const [source, choose] = useState('all')
  const [cycles, setCycles] = useState(song.loopCycles ?? 8)
  const [format, setFormat] = useState(1)
  const [error, fail] = useState('')
  const live = song.mode === 'live'
  const passes = trace?.mode === song.mode ? [...new Set(trace.events.map(e => e.pass))].reverse() : []
  const result = useMemo(() => {
    try {
      const options = source.startsWith('pass') ? { trace, pass: +source.slice(4) } :
        { cycles: +cycles, range: source === 'loop' ? song.loop : source === 'selection' ? selection : null }
      return { midi: exportMidi(song, options) }
    } catch (e) { return { error: e.message } }
  }, [source, cycles, song, trace, selection])
  function save() {
    try {
      download(song.name + '.mid', writeMidi(result.midi, format), 'audio/midi')
      close()
    } catch (e) { fail(e.message) }
  }
  return <>
    <label className="dialog-line">Source
      <select value={source} onChange={e => choose(e.target.value)}>
        <option value="all">{live ? 'Live patterns' : 'Full arrangement'}</option>
        {!live && selection && <option value="selection">Selection</option>}
        {!live && song.loop && <option value="loop">Loop once</option>}
        {passes.map(pass => <option key={pass} value={'pass' + pass}>Last playback · pass {pass + 1}</option>)}
      </select>
    </label>
    {live && source === 'all' && <label className="dialog-line">Cycles
      <input type="number" min="1" max="4096" value={cycles} onChange={e => setCycles(e.target.value)} />
    </label>}
    <label className="dialog-line">MIDI format
      <select value={format} onChange={e => setFormat(+e.target.value)}>
        <option value={1}>Type 1 · separate tracks</option>
        <option value={0}>Type 0 · single track</option>
      </select>
    </label>
    {result.midi && <Report midi={result.midi} />}
    {(result.error || error) && <p className="failure" role="alert">{result.error || error}</p>}
    <p>Exports notes, velocity, GM drum hits, tempo and meter. Instruments use approximate GM programs. Audio, effects and automation stay in Phase.</p>
    <small>For generative code, play the project first and choose a playback pass above. Timing rounds to 960 ticks per quarter.</small>
    <footer>
      {openImport && <button className="secondary" onClick={openImport}>Import MIDI</button>}
      <button className="primary" disabled={!result.midi?.count} onClick={save}><Download /> Download MIDI</button>
    </footer>
  </>
}

export default function MidiDialog({ song, file, mode = 'export', onImport, close, trace, selection }) {
  const [importing, showImport] = useState(!!file || mode === 'import')
  return <Modal title={importing ? 'Import MIDI' : 'Export MIDI'} width={540} onClose={close}>
    {importing ? <Import initial={file} song={song} close={close} onImport={onImport} /> :
      <Export song={song} trace={trace} selection={selection} close={close} openImport={onImport && (() => showImport(true))} />}
  </Modal>
}
