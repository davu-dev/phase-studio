import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Copy, LoaderCircle, Play, Search, Square } from 'lucide-react'
import { onPreviewStop } from '../synth'
import { IconButton } from '../ui'
import { filterSounds, soundCatalog, soundCode } from '../strudel/soundCatalog'
import { previewSound } from './soundPreview'
import './strudelSounds.css'

const pageSize = 60
const groups = ['Synths', 'Drums', 'Drum machines', 'Instruments', 'General MIDI', 'Dirt', 'Wavetables']

function SoundRow({ row, choice, selected, active, loading, play, move }) {
  const size = row.choices?.length ?? 1
  const pitched = row.pitched
  const type = pitched ? 'note' : 'variant'
  const change = by => play(row, (choice + by + size) % size)
  function keys(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') move(e.key === 'ArrowDown' ? 1 : -1)
    else if (size > 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) change(e.key === 'ArrowRight' ? 1 : -1)
    else return
    e.preventDefault()
  }
  const label = row.name + (row.program != null ? ' program ' + row.program : '')
  return <li className="strudel-sound" aria-current={selected || undefined}>
    <button className="strudel-play" aria-pressed={active} onClick={() => play(row, choice, true)}
      aria-label={(active ? 'Stop ' : 'Preview ') + label} onKeyDown={keys}>
      <span className="strudel-play-icon">
        {loading ? <LoaderCircle className="sound-loading"/> : active ? <Square fill="currentColor"/> : <Play fill="currentColor"/>}
      </span>
      <span>
        <strong>{row.name}</strong>
        <small>{row.detail}{size > 1 && ' · ' + size + ' ' + type + 's'}{loading && ' · Loading…'}</small>
      </span>
    </button>
    {size > 1 && <div className="sound-choices">
      <IconButton title={'Previous ' + type + ' for ' + row.name} onClick={() => change(-1)}><ChevronLeft/></IconButton>
      <select aria-label={(pitched ? 'Note' : 'Variant') + ' for ' + row.name} value={choice}
        onChange={e => play(row, +e.target.value)}>
        {row.choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
      </select>
      <IconButton title={'Next ' + type + ' for ' + row.name} onClick={() => change(1)}><ChevronRight/></IconButton>
    </div>}
  </li>
}

function Code({ row, choice, song, openPacks }) {
  const source = soundCode(row, choice)
  const [feedback, setFeedback] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(source)
      setFeedback('Copied')
    } catch {
      setFeedback('Select the code to copy it manually.')
    }
  }
  const program = row.program
  const needsPreset = program != null && !song.samplePacks?.folders.some(f => f.map._soundfont?.download === program)
  return <div className="sound-code">
    <div>
      <code>{source}</code>
      <button className="secondary" aria-label="Copy Strudel code" onClick={copy}>
        {feedback === 'Copied' ? <><Check/>Copied</> : <><Copy/>Copy</>}
      </button>
    </div>
    <small role="status">
      {feedback && feedback !== 'Copied' ? feedback : needsPreset ?
        <>To use this preset, <button onClick={() => openPacks(program)}>download program {program} in Packs</button>.</> :
        row.entry && !song.samplePacks?.defaults ?
          <>To use this sample, <button onClick={() => openPacks()}>enable Strudel samples in Packs</button>.</> :
          row.value ? 'Built-in synth · Available offline' : 'Samples load on demand. Pin played samples in Packs for offline use.'}
    </small>
  </div>
}

export default function StrudelSounds({ song, host, readAsset, volume, openPacks, initialQuery = '' }) {
  const [rows, setRows] = useState([])
  const [query, search] = useState(initialQuery)
  const [group, setGroup] = useState('')
  const [bank, setBank] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const [choices, choose] = useState({})
  const [selected, select] = useState()
  const [active, setActive] = useState()
  const [error, fail] = useState('')
  const pending = useRef()
  const list = useRef()
  const cache = useMemo(() => new Map(), [host])
  const banks = useMemo(() => [...new Set(rows.map(row => row.bank).filter(Boolean))].sort(), [rows])
  const matches = useMemo(() => filterSounds(rows, query, group, bank), [rows, query, group, bank])
  const current = selected ?? matches[0]
  const choiceFor = row => choices[row.key] ?? row.initial ?? 0

  useEffect(() => {
    let closed = false
    soundCatalog().then(data => { if (!closed) setRows(data) }, err => { if (!closed) fail(err.message) })
    const stop = () => pending.current?.abort()
    const unsubscribe = onPreviewStop(stop)
    window.addEventListener('pagehide', stop)
    return () => {
      closed = true
      unsubscribe()
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [])

  function filter(text, category, machine = '') {
    pending.current?.abort()
    fail('')
    select(undefined)
    search(text)
    setGroup(category)
    setBank(machine)
    setLimit(pageSize)
    if (list.current) list.current.scrollTop = 0
  }

  async function play(row, choice, toggle = false) {
    pending.current?.abort()
    if (toggle && row.key === active?.key) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    const key = row.key
    fail('')
    select(row)
    choose(old => ({ ...old, [key]:choice }))
    setActive({ key, loading:true })
    try {
      await previewSound({ song, host, readAsset, volume, cache }, row, choice, signal,
        () => { if (!signal.aborted) setActive({ key }) })
    } catch (err) {
      if (!signal.aborted) fail(err.message)
    } finally {
      controller.abort()
      if (pending.current === controller) {
        pending.current = undefined
        setActive(undefined)
      }
    }
  }

  function move(index) {
    const row = matches[index]
    if (!row) return
    if (index >= limit) setLimit(limit + pageSize)
    play(row, choiceFor(row))
    requestAnimationFrame(() => list.current?.children[index]?.querySelector('.strudel-play')?.focus())
  }

  return <section className="strudel-sounds" aria-label="Strudel sounds">
    <div className="sample-toolbar">
      <label className="sample-search"><Search size={17}/>
        <input type="search" data-initial="" aria-label="Search Strudel sounds" placeholder="Search sounds"
          value={query} onChange={e => filter(e.target.value, group, bank)}
          onKeyDown={e => {
            if (!e.nativeEvent.isComposing && ['Enter','ArrowDown'].includes(e.key)) {
              e.preventDefault()
              move(0)
            }
          }}/>
      </label>
      <select aria-label="Sound category" value={group} onChange={e => filter(query, e.target.value)}>
        <option value="">All sounds</option>
        {groups.map(name => <option key={name}>{name}</option>)}
      </select>
    </div>
    <div className="sound-summary">
      <small>{matches.length.toLocaleString()} {matches.length === 1 ? 'sound' : 'sounds'}</small>
      {group === 'Drum machines' ?
        <select aria-label="Drum bank" value={bank} onChange={e => filter(query, group, e.target.value)}>
          <option value="">All banks</option>
          {banks.map(name => <option key={name}>{name}</option>)}
        </select> :
        <small className="sound-keys">↑ ↓ Preview &nbsp; · &nbsp; ← → Change note or variant</small>}
    </div>
    {matches.length ? <ul ref={list} className="sound-results" aria-label="Matching sounds">
      {matches.slice(0,limit).map((row, i) =>
        <SoundRow key={row.key} row={row} choice={choiceFor(row)} selected={row === current}
          active={active?.key === row.key} loading={active?.key === row.key && active.loading}
          play={play} move={step => move(i+step)}/>)}
      {matches.length > limit && <li><button className="secondary" onClick={() => setLimit(limit+pageSize)}>Show more sounds</button></li>}
    </ul> : !rows.length ? !error && <small role="status">Loading sound list…</small> :
      <div className="sample-empty">
        <Search/><strong>No matching sounds</strong>
        <button className="secondary" onClick={() => filter('', '')}>Clear filters</button>
      </div>}
    {error && <p role="alert" className="failure">{error}</p>}
    {current && <Code key={current.key+'-'+choiceFor(current)} row={current} choice={choiceFor(current)}
      song={song} openPacks={openPacks}/>}
  </section>
}
