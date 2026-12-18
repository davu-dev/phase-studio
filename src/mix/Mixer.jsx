import React, { useEffect, useRef, useState } from 'react'
import { getActiveEvents } from '../engine.js'
import { mixLevel } from '../project.js'
import { Range } from '../ui.jsx'
import './mixer.css'

function Routing({ track, files, strudel, onMix }) {
  const panel = useRef(null)
  useEffect(() => {
    panel.current.scrollIntoView({ block:'nearest' })
  }, [])
  const sources = files.filter(f => f.id !== track.id)
  const buses = new Map(files.map(f => [f.id, f.busFrom]))
  function wouldFeedBack(id) {
    for (let from = id; from != null; from = buses.get(from)) {
      if (from === track.id) return true
    }
    return false
  }
  function level(field, label, fallback = 0, disabled = false) {
    const value = track[field] ?? fallback
    return <label>
      {label} <small>{Math.round(value * 100)}%</small>
      <Range title={track.name + ' ' + label.toLowerCase()} value={value} disabled={disabled}
        onChange={next => onMix(track, { [field]:next })} />
    </label>
  }
  function source(field, label) {
    const bus = field === 'busFrom'
    const selected = track[field] ?? ''
    return <label>
      {label}
      <select aria-label={track.name + ' ' + label.toLowerCase()}
        title={bus ? 'Receive .bus(n) from another track in matching s("bus:n") voices'
          : 'Lower this track while the selected track is audible'}
        value={selected} onChange={e => onMix(track, { [field]:e.target.value || null })}>
        <option value="">{bus ? 'Local only' : 'Off'}</option>
        {selected && !buses.has(selected) && <option value={selected}>Arrange only</option>}
        {sources.map(f => <option key={f.id} value={f.id} disabled={bus && wouldFeedBack(f.id)}>{f.name}</option>)}
      </select>
    </label>
  }
  return (
    <div className="mix-routing" ref={panel} role="group" aria-label={track.name + ' routing'}>
      {level('reverbSend', 'Reverb send')}
      {level('delaySend', 'Delay send')}
      {source('duckFrom', 'Duck from')}
      {level('duckDepth', 'Duck depth', .7, !buses.has(track.duckFrom))}
      {strudel && source('busFrom', 'Receive buses from')}
    </div>
  )
}

export default function Mixer({ files, onMix, playing, strudel }) {
  const [expanded, setExpanded] = useState(null)
  const container = useRef(null)
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      const events = getActiveEvents()
      for (const el of container.current.querySelectorAll('[data-track]')) {
        el.classList.toggle(
          'lit',
          events.some((event) => event.trackId === el.dataset.track),
        )
      }
    }, 50)
    return () => clearInterval(timer)
  }, [playing])
  return (
    <div className="mixer" ref={container}>
      {files.map((f) => (
        <div key={f.id} style={{ '--track': f.color }}>
          <div className="channel">
            <span title={f.name}>
              <i data-track={f.id} className={playing && mixLevel(f, files) ? '' : 'off'} />
              {f.name}
            </span>
            <button
              title={'Mute ' + f.name}
              aria-pressed={f.muted}
              onClick={() => onMix(f, { muted: !f.muted, solo: false })}
            >
              M
            </button>
            <button
              title={'Solo ' + f.name}
              aria-pressed={f.solo}
              onClick={() => onMix(f, { solo: !f.solo, muted: false })}
            >
              S
            </button>
            <button
              title={'Sends and routing for ' + f.name}
              aria-label={'Sends and routing for ' + f.name}
              className={f.reverbSend || f.delaySend || f.duckFrom || (strudel && f.busFrom) ? 'routed' : ''}
              aria-expanded={expanded === f.id}
              onClick={() => setExpanded(expanded === f.id ? null : f.id)}
            >
              FX
            </button>
            <Range title={f.name + ' level'} value={f.volume} onChange={(volume) => onMix(f, { volume })} />
            <small>{Math.round(f.volume * 100)}%</small>
          </div>
          {expanded === f.id && <Routing track={f} files={files} strudel={strudel} onMix={onMix} />}
        </div>
      ))}
    </div>
  )
}
