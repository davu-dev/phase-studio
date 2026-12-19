import { sampleKey } from '../strudel/sampleRegistry'
import { controls } from './sample'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, CodeXml, Copy, Dices, Minus, MoveHorizontal, Plus, Redo2, Undo2 } from 'lucide-react'
import { IconButton } from '../ui'
import ZoomControls, { useWheelZoom, zoomLevel } from '../ZoomControls'
import { getVisualTick } from '../engine'
import { previewEvent, stopPreview } from '../synth'
import { ticksPerCycle as bar } from '../studio/time'
import { appendBar, removeBar } from './phraseEdits'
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

function Needle({ playing, position, length, clips, arrange, bars }) {
  const ref = useRef()
  useEffect(() => {
    let frame
    function draw() {
      const tick = playing ? getVisualTick() : position
      const clip = arrange && clips.find(c => !c.muted && tick >= c.start && tick < c.start + c.length)
      const origin = clip ? (clip.clock === 'song' ? 0 : clip.start) - clip.offset : 0
      const t = (tick - origin) % length
      ref.current.hidden = (arrange && !clip) || t < 0
      ref.current.style.left = t / (bars * bar) * 100 + '%'
      if (playing) frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [playing, position, length, clips, arrange, bars])
  return <i className="grid-needle" ref={ref} />
}

// The sticky pitch/kit column takes no time. Measure the timeline itself so
// zooming, native scrollbars and narrower sidebars all use the same scale.
function dimensions(node, bars) {
  const track = node.querySelector('.grid-overlay')
  return { unit: track.offsetWidth / bars, width: node.clientWidth - track.offsetLeft }
}

export function revealTick(node, tick, bars) {
  const { unit, width } = dimensions(node, bars)
  const x = tick / bar * unit
  const margin = Math.min(width / 4, 48)
  if (x < node.scrollLeft + margin) node.scrollLeft = x - margin
  else if (x > node.scrollLeft + width - margin) node.scrollLeft = x - width + margin
}

function Ruler({ scroll, title, bars, barIndex, focusBar, steps, first, last }) {
  const drag = useRef()
  const dragged = useRef(false)
  const ruler = useRef()
  function moveHighlight(e, i) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = i + (e.key === 'ArrowRight' ? 1 : -1)
    const marker = ruler.current.querySelectorAll('.bar-marker')[next]
    if (!marker) return
    marker.focus({ preventScroll: true })
    marker.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    focusBar(next)
  }
  useEffect(() => {
    const element = ruler.current
    const wheel = e => {
      const node = scroll.current
      if (e.ctrlKey || e.altKey || e.shiftKey || e.deltaX || node.scrollWidth <= node.clientWidth) return
      e.preventDefault()
      node.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientWidth : 1)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [scroll])
  return <div className="grid-ruler" ref={ruler} title="Drag or scroll the ruler to move through the pattern"
    onPointerDown={e => {
      dragged.current = false
      if (e.button || e.pointerType === 'touch') return
      const handle = e.target.closest('.bar-marker') ?? e.currentTarget
      handle.setPointerCapture(e.pointerId)
      drag.current = { id: e.pointerId, x: e.clientX, left: scroll.current.scrollLeft }
    }}
    onPointerMove={e => {
      const d = drag.current
      if (d?.id !== e.pointerId) return
      if (Math.abs(d.x - e.clientX) > 4) dragged.current = true
      if (dragged.current) scroll.current.scrollLeft = d.left + d.x - e.clientX
    }}
    onLostPointerCapture={() => { drag.current = null }}>
    <strong>{title}<MoveHorizontal size={14} aria-hidden="true" /></strong>
    <div className="ruler-bars">
      {Array.from({ length: bars }, (_, i) =>
        <div key={i} className="ruler-bar" aria-current={i === barIndex ? 'true' : undefined}>
          <button className="bar-marker" aria-pressed={i === barIndex}
            tabIndex={i === barIndex ? 0 : -1} onKeyDown={e => moveHighlight(e, i)}
            title={'Highlight bar ' + (i + 1) + ' for bar edits'}
            onClick={e => { if (!e.detail || !dragged.current) focusBar(i) }}>Bar {i + 1}</button>
          {i >= first && i < last && <div className="ruler-steps" aria-hidden="true">
            {Array.from({ length: steps }, (_, j) =>
              <span key={j} className={j % (steps / 4) ? '' : 'beat'}>{j + 1}</span>)}
          </div>}
        </div>)}
    </div>
  </div>
}

export function Grid({ clock, steps, children, scroll, title, width = 36, className = '', ...props }) {
  const { length, bars, barIndex, focusBar, viewport, zoom } = clock
  // Render the visible pads plus neighboring bars. A 64-bar pattern can
  // otherwise create over 32,000 buttons for the default kit alone.
  useWheelZoom(scroll, (closer, x) => {
    const gutter = scroll.current.querySelector('.grid-overlay').offsetLeft
    clock.changeZoom(zoomLevel(zoom, closer), Math.max(0,x - gutter))
  })
  const [leftBar, setLeftBar] = useState(barIndex)
  const first = bars <= 4 ? 0 : Math.max(0, Math.min(leftBar, bars - 1) - 1)
  const last = bars <= 4 ? bars : Math.min(bars, leftBar + Math.ceil((clock.compact ? 4 : 1.5) / zoom) + 2)
  useLayoutEffect(() => {
    const node = scroll.current
    const view = viewport.current
    view.node = node
    let previousWidth
    function restore() {
      const { unit, width } = dimensions(node, bars)
      if (!unit || width <= 0 || width === previousWidth) return
      previousWidth = width
      // Preserve the left tick on zoom and resize unless the focused bar
      // would disappear from the narrower viewport.
      // Undo can remove the focused bar while a partial bar is still visible.
      if (view.target >= bars) view.left = view.target = bars - 1
      const target = view.target
      const outside = view.left + width / unit <= target || view.left >= target + 1
      node.scrollLeft = (outside ? target : view.left) * unit
      view.editedAt = undefined
      view.x = node.scrollLeft
      view.left = view.x / unit
      setLeftBar(Math.floor(view.left))
    }
    restore()
    const observer = new ResizeObserver(restore)
    observer.observe(node)
    return () => observer.disconnect()
  }, [bars, steps, scroll, viewport, zoom])
  function pan(e) {
    const node = e.currentTarget
    const view = viewport.current
    if (node.scrollLeft === view.x || !node.clientWidth) return
    const { unit, width } = dimensions(node, bars)
    view.x = node.scrollLeft
    view.left = view.x / unit
    setLeftBar(Math.floor(view.left))
    // A keyboard edit can reveal a note before its scroll event arrives.
    if (view.x !== view.editedAt) focusBar(Math.floor((view.x + width / 2) / unit))
    view.editedAt = undefined
  }
  const style = { '--min': width * steps * bars + 'px', '--bars': bars, '--steps': steps * bars, '--grid-zoom': zoom }
  return <div className={'music-scroll ' + className} ref={scroll} onScroll={pan} {...props}>
    <div className="music-grid" style={style}>
      <Ruler {...{ scroll, title, bars, barIndex, focusBar, steps, first, last }} />
      {typeof children === 'function' ? children({ firstStep: first * steps, lastStep: last * steps }) : children}
      <div className="grid-overlay" aria-hidden="true">
        {Array.from({ length: bars - 1 }, (_, i) =>
          <i key={i} className="bar-divider" style={{ left: 100 * (i + 1) / bars + '%' }} />)}
        {length < bar * bars && <div className="grid-end" style={{ left: 100 * length / (bars * bar) + '%' }} />}
        <Needle {...clock} />
      </div>
    </div>
  </div>
}

export function VisualEditor({ file, project, voices, audio, history, travel, preview, unmute, back, playing, position,
  update, notify, visible, compact, offset = 0, editor: Editor }) {
  const pattern = project.patterns.find(p => p.id === file.id)
  const { phrase } = pattern
  const { events, length } = phrase
  const clips = project.clips.filter(c => c.patternId === file.id)
  const [current, setCurrent] = useState(() => compact ? Math.floor(offset % length / bar) : events.length ? Math.floor(Math.min(...events.map(e => e.tick)) / bar) : 0)
  const bars = Math.ceil(length / bar)
  const barIndex = Math.min(bars - 1, current)
  const viewport = useRef({ left: current, target: current })
  function focusBar(index) {
    viewport.current.editedAt = viewport.current.node?.scrollLeft
    viewport.current.target = Math.max(0, Math.min(bars - 1, index))
    setCurrent(viewport.current.target)
  }
  const drums = pattern.kind === 'drums'
  const [zoom, setZoom] = useState(1)
  const clock = { bars, barIndex, focusBar, viewport, zoom, changeZoom, length, clips, playing: playing && visible, position, arrange: !!back || compact, compact }
  const [selection, select] = useState()
  function changeZoom(next, pointer) {
    if (next === zoom) return
    const view = viewport.current
    const { unit, width } = dimensions(view.node, bars)
    // Keep a visible selection in place. Otherwise zoom around the middle
    // of the view, keeping the start pinned when we're at the beginning.
    const event = events[drums ? selection : selection?.[0]]
    const left = view.node.scrollLeft
    let anchor = pointer ?? (left ? width / 2 : 0)
    if (pointer == null && event && Math.floor(event.tick / bar) === barIndex) {
      const x = event.tick / bar * unit - left
      if (x >= 0 && x < width) anchor = x
    }
    view.left = Math.max(0, (left + anchor * (1 - zoom / next)) / unit)
    setZoom(next)
  }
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
    if (save(() => mode === 'blank' ? { ...phrase, length: (bars + 1) * bar }
      : appendBar(phrase, barIndex, mode === 'variation'))) {
      select(undefined)
      viewport.current.left = bars
      viewport.current.target = bars
      setCurrent(bars)
      if (clips.length) notify('Bar added. Extend the clips in Arrange to hear it.')
    }
  }
  function remove() {
    if (bars <= 1 || !save(() => removeBar(phrase, barIndex))) return
    select(undefined)
    const next = Math.min(barIndex, bars - 2)
    viewport.current.left = Math.min(viewport.current.left, next)
    focusBar(next)
    notify('Removed bar ' + (barIndex + 1) + (clips.length ? ' · Clip lengths unchanged' : ''))
  }
  const filled = events.some(e => Math.floor(e.tick / bar) === barIndex)
  return <section className={'visual-editor' + (compact ? ' clip-editor' : '')} style={{ '--track': file.color }}>
    <div className="phrase-heading">
      {back && <button onClick={back} title="Back to timeline" aria-label="Timeline"><ArrowLeft /><span>Timeline</span></button>}
      <div className="phrase-info">
        <strong><PatternIcon kind={file.kind} />{compact ? file.name.replace(/\.strudel$/, "") : drums ? 'Drums' : 'Piano Roll'}</strong>
        <span>{events.length} {events.length === 1 ? 'event' : 'events'} · {length % bar ? length + ' ticks' : bars === 1 ? '1 bar' : bars + ' bars'}</span>
      </div>
      {!compact && clips.length > 1 && <em>Edits all {clips.length} linked clips</em>}
      {file.muted && <button className="phrase-muted" onClick={unmute}>Unmute pattern</button>}
      {!compact && <div className="grid-tools bar-tools">
        <button aria-label="Add bar" title="Append a blank bar" disabled={bars === 64} onClick={() => append('blank')}>
          <Plus /><span>Add bar</span></button>
        <button aria-label="Duplicate bar" title={'Append a copy of bar ' + (barIndex + 1)} disabled={bars === 64}
          onClick={() => append('copy')}><Copy /><span>Duplicate bar {barIndex + 1}</span></button>
        {drums && <button aria-label="Variation" title={'Append a variation of bar ' + (barIndex + 1) + ' with new accents and a pickup'}
          disabled={bars === 64 || !filled} onClick={() => append('variation')}><Dices /><span>Variation</span></button>}
        <button className="remove-bar" aria-label="Remove bar" disabled={bars === 1} onClick={remove}
          title={bars === 1 ? 'Keep at least one bar' : 'Remove bar ' + (barIndex + 1) + ' and close the gap'}>
          <Minus /><span>Remove bar {barIndex + 1}</span></button>
      </div>}
      <div className="grid-zoom" role="group" aria-label="Horizontal zoom">
        {visible && <ZoomControls compact={compact} value={zoom} onChange={changeZoom} />}
      </div>
      {!compact && <><IconButton title="Undo project edit" disabled={!history.canUndo} onClick={() => travel('undo')}><Undo2 /></IconButton>
      <IconButton title="Redo project edit" disabled={!history.canRedo} onClick={() => travel('redo')}><Redo2 /></IconButton></>}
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
  const mapped = midi != null && !sample?.bank && audio.local.get(sound)?.keymap?.length
  const hit = audio.selected({...sample,s:sound,note:midi,...(mapped && {velocity:event.velocity})})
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
        <div className="grid-tools">
          {mapped && <Control label="Sample gain" value={sample?.gain ?? 1} change={v=>edit('gain',v)}/>}
          {controls.slice(2).map(key=>
          <Control label={key} key={key} value={sample?.[key]} change={v=>edit(key,v)}/>)}</div>
      </details>
    </>}
  </>
}
