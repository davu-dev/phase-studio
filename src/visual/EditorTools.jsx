import { sampleKey } from '../strudel/sampleRegistry'
import { controls } from './sample'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, CodeXml, Copy, Dices, Plus, Redo2, Undo2 } from 'lucide-react'
import { IconButton } from '../ui'
import { getTick } from '../engine'
import { previewEvent, stopPreview } from '../synth'
import { ticksPerCycle as bar } from '../studio/time'
import { appendBar } from './phraseEdits'
import { PatternIcon } from './CodePreview'
import './editors.css'

export function NumberBox({ label, name = label, value, min = 0, max, change }) {
  const [draft, set] = useState(null)
  return <label>{label}
    <input type="number" inputMode="numeric" min={min} max={max} aria-label={name} value={draft ?? value}
      onChange={e => set(e.target.value)} onFocus={e => e.target.select()}
      onKeyDown={e => {
        if (e.key === 'Enter') e.target.blur()
        if (e.key === 'Escape') set(null)
      }}
      onBlur={() => {
        if (draft) {
          const next = Math.min(max, Math.max(min, Math.round(+draft)))
          if (next !== value) change(next)
        }
        set(null)
      }} />
  </label>
}

export function Choice({ label, name = label, value, options, change, disabled }) {
  return <label>{label}
    <select aria-label={name} value={value} onChange={e => change(e.target.value)} disabled={disabled}>
      {options.map(item => {
        const [key, text] = Array.isArray(item) ? item : [item, item]
        return <option key={key} value={key}>{text}</option>
      })}
    </select>
  </label>
}

// Trigger through the Lab output without affecting playback or recording a
// performance event. Release each held note even if a pointer is cancelled.
export function audition(event, audio, hold = false) {
  const release = previewEvent(event, audio)
  if (!hold) setTimeout(release, 235)
  return release
}

export function Audition({ label, event, audio, children, ...props }) {
  const release = useRef()
  function end() {
    release.current?.()
    release.current = null
  }
  return <button {...props} aria-label={'Audition ' + label} title={'Audition ' + label}
    onPointerDown={e => {
      if (e.button !== 0) return
      end()
      e.currentTarget.setPointerCapture(e.pointerId)
      release.current = audition(event, audio, true)
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onClick={e => { if (!e.detail) audition(event, audio) }}>{children}</button>
}

function Needle({ playing, position, length, clips, arrange, start }) {
  const ref = useRef()
  useEffect(() => {
    let frame
    function draw() {
      const tick = playing ? getTick() : position
      const clip = arrange && clips.find(c => !c.muted && tick >= c.start && tick < c.start + c.length)
      const origin = clip ? (clip.clock === 'song' ? 0 : clip.start) - clip.offset : 0
      const t = (tick - origin) % length - start
      ref.current.hidden = (arrange && !clip) || t < 0 || t >= bar
      ref.current.style.left = t / bar * 100 + '%'
      if (playing) frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [playing, position, length, clips, arrange, start])
  return <i className="grid-needle" ref={ref} />
}

export function Grid({ clock, steps, children, scroll, title, width = 36, className = '', ...props }) {
  const { length, start } = clock
  return <div className={'music-scroll ' + className} ref={scroll} {...props}>
    <div className="music-grid" style={{ '--min': width * steps + 'px', '--steps': steps }}>
      <div className="grid-ruler">
        <strong>{title}</strong>
        <div>{Array.from({ length: steps }, (_, i) => <span key={i} className={i % (steps/4) ? '' : 'beat'}>
          {i + 1}
        </span>)}</div>
      </div>
      {children}
      <div className="grid-overlay">
        {length - start < bar && <div className="grid-end" style={{ left: 100 * (length - start) / bar + '%' }} />}
        <Needle {...clock} />
      </div>
    </div>
  </div>
}

export function VisualEditor({ file, project, voices, audio, history, travel, preview, unmute, back, playing, position,
  update, notify, visible, editor: Editor }) {
  const pattern = project.patterns.find(p => p.id === file.id)
  const { phrase } = pattern
  const { events, length } = phrase
  const clips = project.clips.filter(c => c.patternId === file.id)
  const [current, setPage] = useState(() => events.length ? Math.floor(Math.min(...events.map(e => e.tick)) / bar) : 0)
  const pages = Math.ceil(length / bar)
  const page = Math.min(pages - 1, current)
  const start = page * bar
  const drums = pattern.kind === 'drums'
  const clock = { start, length, clips, playing: playing && visible, position, arrange: !!back }
  const [selection, select] = useState()
  const localEdit = useRef()
  // Event indexes remain meaningful for edits made by the active editor.
  // A code replacement or history jump can put another event at that index.
  useLayoutEffect(() => {
    if (localEdit.current !== phrase) select(undefined)
    localEdit.current = undefined
  }, [phrase])
  useEffect(() => {
    if (visible) return stopPreview
  }, [visible])
  function save(next) {
    try {
      const phrase = typeof next === 'function' ? next() : next
      update({ phrase })
      // The history command clones its payload before storing it.
      localEdit.current = history.current.patterns.find(p => p.id === file.id).phrase
      return true
    } catch (error) {
      notify(error.message)
      return false
    }
  }
  function append(mode) {
    if (save(() => mode === 'blank' ? { ...phrase, length: (pages + 1) * bar }
      : appendBar(phrase, page, mode === 'variation'))) {
      setPage(pages)
      if (clips.length) notify('Pattern extended · Resize clips in Timeline to play the new bar')
    }
  }
  const filled = events.some(e => e.tick >= start && e.tick < start + bar)
  return <section className="visual-editor" style={{ '--track': file.color }}>
    <div className="phrase-heading">
      {back && <button onClick={back} title="Back to timeline" aria-label="Timeline"><ArrowLeft /><span>Timeline</span></button>}
      <strong><PatternIcon kind={file.kind} />{drums ? 'Drums' : 'Piano Roll'}</strong>
      <span>{events.length} {events.length === 1 ? 'event' : 'events'} · {length} ticks</span>
      {clips.length > 1 && <em>Edits all {clips.length} linked clips</em>}
      {file.muted && <button className="phrase-muted" onClick={unmute}>Muted layer · Unmute</button>}
      <div className="grid-tools bar-tools">
        <IconButton title="Previous bar" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft /></IconButton>
        <Choice label="Bar" value={page} options={Array.from({ length: pages }, (_, i) => [i, (i + 1) + ' / ' + pages])}
          change={v => setPage(+v)} />
        <IconButton title="Next bar" disabled={page === pages - 1} onClick={() => setPage(page + 1)}><ChevronRight /></IconButton>
        <button aria-label="Add bar" title="Append a blank bar" disabled={pages === 64} onClick={() => append('blank')}>
          <Plus /><span>Add bar</span></button>
        <button aria-label="Duplicate bar" title="Append a copy of this bar" disabled={pages === 64}
          onClick={() => append('copy')}><Copy /><span>Duplicate</span></button>
        {drums && <button aria-label="Variation" title="Append a copy with new accents and a pickup"
          disabled={pages === 64 || !filled} onClick={() => append('variation')}><Dices /><span>Variation</span></button>}
      </div>
      <div className="spacer" />
      <IconButton title="Undo project edit" disabled={!history.canUndo} onClick={() => travel('undo')}><Undo2 /></IconButton>
      <IconButton title="Redo project edit" disabled={!history.canRedo} onClick={() => travel('redo')}><Redo2 /></IconButton>
      <button className="secondary" onClick={preview}><CodeXml />View Code</button>
    </div>
    <Editor audio={audio} phrase={phrase} voices={voices} clock={clock} save={save} project={project} notify={notify}
      selection={selection} select={select} />
  </section>
}

export function voiceChoice(audio,sound) {
  const direct = audio.registry.has(sound) || audio.local.has(sound)
  const bank = !direct && audio.banks.find(bank=>audio.registry.has(sampleKey(sound,bank)))
  if (bank && !audio.patches.some(p=>p.slug===sound)) return {sound,sample:{version:1,bank}}
  return direct ? {sound,sample:{version:1}} : {sound}
}

function Control({label,value,change}) {
  return <label>{label}<input key={String(value)} aria-label={label} defaultValue={value ?? ''}
    onKeyDown={e=>{if (e.key==='Enter') e.currentTarget.blur()}}
    onBlur={e=>{
      const text = e.target.value.trim()
      const next = !text ? undefined : Number.isFinite(+text) ? +text : text
      e.target.value = value ?? ''
      if (value!==next) change(next)
    }}/></label>
}

export function SampleSettings({event,audio,change}) {
  const {sound,sample,midi} = event
  const banks = audio.banks.filter(b=>audio.registry.has(sampleKey(sound,b)))
  const hit = audio.selected({...sample,s:sound,note:midi})
  if (!banks.length && !hit) return null
  function edit(key,value) {
    let next = {...sample,version:1}
    if (value==null || value==='') delete next[key]
    else next[key] = value
    if (key==='bank' && !value && !audio.registry.has(sound) && !audio.local.has(sound)) next = null
    if (change(next)) audition({...event,sample:next},audio)
  }
  return <>
    {!!banks.length && <Choice label="Bank" value={sample?.bank ?? ''} change={v=>edit('bank',v)}
      options={[['','Default'],...new Set([...(sample?.bank?[sample.bank]:[]),...banks])]} />}
    {hit && <>
      <Control label="Variant" value={sample?.n ?? 0} change={n=>edit('n',n)}/>
      {!hit.local && <span>{hit.index} · {hit.rootHz.toFixed(1)} Hz {hit.assetId ? '' : '· unpinned'}</span>}
      <details className="control-list">
        <summary>Sample controls</summary>
        <div className="grid-tools">{controls.slice(2).map(key=>
          <Control label={key} key={key} value={sample?.[key]} change={v=>edit(key,v)}/>)}</div>
      </details>
    </>}
  </>
}
