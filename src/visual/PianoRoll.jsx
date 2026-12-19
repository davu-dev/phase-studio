import React, { useLayoutEffect, useRef, useState } from 'react'
import { Eraser, ListChecks, MousePointer2, Pencil, Plus, Trash2 } from 'lucide-react'
import { ticksPerCycle as bar } from '../studio/time'
import { instruments } from '../synthVoices'
import { editNotes } from './phraseEdits'
import { audition, Audition, Choice, Grid, NumberBox, revealTick, SampleSettings, voiceChoice } from './EditorTools'

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const label = n => names[n % 12] + (Math.floor(n / 12) - 1)
const chords = { Single: [0], Major: [0, 4, 7], Minor: [0, 3, 7], Maj7: [0, 4, 7, 11], Min7: [0, 3, 7, 10], Fifth: [0, 7] }
const scales = { Major: [0, 2, 4, 5, 7, 9, 11], Minor: [0, 2, 3, 5, 7, 8, 10] }
const pitches = Array.from({ length: 128 }, (_, i) => 127 - i)
const tools = [['Draw', Pencil], ['Select', MousePointer2], ['Erase', Eraser]]
const hints = {
  Draw: 'Tap to draw · Drag notes or their right edge · Shift-click to select more',
  Select: 'Tap notes to toggle selection · Drag the group · Tap empty space to clear',
  Erase: 'Tap a note to remove it',
}

export default function PianoRoll({ audio, project, voices: patches, phrase, clock, save, notify, selection = [], select }) {
  const { bars, barIndex, focusBar } = clock
  const { patterns, active } = project
  const { events, length } = phrase
  const [tool, setTool] = useState('Draw')
  const [chord, setChord] = useState('Single')
  const [steps, setSteps] = useState(16)
  const [strength, setStrength] = useState(100)
  const [scale, setScale] = useState('Off')
  const [root, setRoot] = useState(0)
  const [ghost, setGhost] = useState('')
  const [voice, setVoice] = useState(events[0]?.sound ?? 'piano')
  const [draft, preview] = useState(null)
  const drag = useRef()
  const scroll = useRef()
  const step = bar / steps
  const columns = bars * steps
  const percent = ticks => ticks / (bars * bar) * 100 + '%'
  const selected = selection.filter(i => events[i])
  const first = events[selected[0]]
  const sound = first?.sound ?? voice
  const sample = first ? first.sample : events.find(e=>e.sound===sound)?.sample ?? voiceChoice(audio,sound).sample
  const choice = {sound,...(sample && {sample})}
  const others = patterns.filter(p => p.kind === 'notes' && p.id !== active)
  const ghosts = others.find(p => p.id === ghost)?.phrase.events ?? []
  const voices = [...new Set([...instruments, ...audio.names, ...patches.map(p => p.slug).filter(s => /^[a-z_]/.test(s) && s !== '_'),
    ...events.map(e => e.sound), voice])]
  const shown = draft?.events ?? events
  const at = shown[selected[0]]
  const row = midi => scroll.current.querySelector('[data-pitch="' + midi + '"]')
  function center(midi) {
    if (!scroll.current) return
    const lane = row(midi)
    const ruler = scroll.current.querySelector('.grid-ruler')
    scroll.current.scrollTop = lane.offsetTop + lane.offsetHeight / 2 -
      (scroll.current.clientHeight + ruler.offsetHeight) / 2
  }
  // Opening and resizing can center pitches. Panning through the phrase must
  // leave the vertical position and the current selection alone.
  const firstTick = Math.min(...events.map(e => e.tick))
  const opening = events.filter(e => e.tick === firstTick).map(e => e.midi)
  const middle = opening.length ? Math.round((Math.min(...opening) + Math.max(...opening)) / 2) : 62
  const focusPitch = useRef(middle)
  focusPitch.current = first?.midi ?? middle
  useLayoutEffect(() => {
    const recenter = () => center(focusPitch.current)
    let previous = 0
    const observer = new ResizeObserver(entries => {
      const width = entries[0].contentRect.width
      if (width && width !== previous) recenter()
      previous = width
    })
    observer.observe(scroll.current)
    recenter()
    window.addEventListener('resize', recenter)
    return () => {
      if (drag.current) {
        cancelAnimationFrame(drag.current.frame)
        drag.current.release()
        drag.current = null
      }
      observer.disconnect()
      window.removeEventListener('resize', recenter)
    }
  }, [])

  function apply(operation, indexes = selected) {
    let next
    if (save(() => next = editNotes(phrase, indexes, operation))) {
      if (operation.type === 'erase') select([])
      if (['move', 'resize', 'quantize'].includes(operation.type)) {
        const event = next.events[indexes[0]]
        revealTick(scroll.current, operation.type === 'resize' ? event.tick + event.duration - 1 : event.tick, bars)
        focusBar(Math.floor(event.tick / bar))
      }
      return next
    }
  }
  function draw(midi, tick) {
    if (tick >= length) return
    const note = { tick, midi, duration: Math.min(step, length - tick), ...choice, velocity: 0.8 }
    const next = apply({ type: 'draw', note, intervals: chords[chord] })
    if (next) {
      focusBar(Math.floor(tick / bar))
      const added = next.events.slice(events.length)
      select(added.map((_, i) => i + events.length))
      if (added.length > 1) {
        // The inspector opens in the same frame and reduces usable height.
        requestAnimationFrame(() => center(Math.round((midi + added.at(-1).midi) / 2)))
      }
      for (const event of added) audition(event, audio)
      scroll.current.focus({ preventScroll: true })
    }
  }
  function toggle(i) {
    select(selected.includes(i) ? selected.filter(n => n !== i) : [i, ...selected])
  }
  function startDrag(e, i) {
    if (e.button || drag.current) return
    e.stopPropagation()
    const target = scroll.current
    target.focus({ preventScroll: true })
    focusBar(Math.floor(events[i].tick / bar))
    if (tool === 'Erase') return apply({ type: 'erase' }, [i])
    if (e.shiftKey || e.ctrlKey || e.metaKey) return toggle(i)
    const multi = tool === 'Select'
    const indexes = selected.includes(i) ? [i, ...selected.filter(n => n !== i)] : multi ? [i, ...selected] : [i]
    select(indexes)
    const box = e.currentTarget.parentElement.getBoundingClientRect()
    const resize = !!e.target.closest('.note-grip')
    target.setPointerCapture(e.pointerId)
    drag.current = {
      id: e.pointerId, indexes, i, x: e.clientX, y: e.clientY, box, resize, phrase,
      scrollLeft: target.scrollLeft, right: target.getBoundingClientRect().left + target.clientWidth,
      deselect: multi && selected.includes(i), release: audition(events[i], audio, true),
    }
  }
  function dragTo(d, x, y) {
    const dx = x - d.x + scroll.current.scrollLeft - d.scrollLeft
    const ticks = Math.round(dx / d.box.width * columns) * step
    const semitones = d.resize ? 0 : Math.round((d.y - y) / d.box.height)
    if (ticks === d.ticks && d.pitch === semitones) return
    d.pitch = semitones
    d.ticks = ticks
    const next = editNotes(d.phrase, d.indexes, { type: d.resize ? 'resize' : 'move', ticks, semitones })
    if (next.events[d.i].midi !== (d.next ?? d.phrase).events[d.i].midi) {
      d.release()
      d.release = audition(next.events[d.i], audio, true)
    }
    d.next = next
    preview(next)
  }
  function move(e) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const { clientX: x, clientY: y } = e
    cancelAnimationFrame(d.frame)
    dragTo(d, x, y)
    // Scroll at the edges while dragging, including behind the sticky keys.
    if (Math.abs(x - d.x) < 5) return
    const left = d.box.left + d.scrollLeft
    const over = Math.min(0, x - left - 24) || Math.max(0, x - d.right + 24)
    if (!over) return
    const speed = Math.max(-16, Math.min(16, over / 2))
    function pan() {
      const target = scroll.current
      if (!target || drag.current !== d) return
      const previous = target.scrollLeft
      target.scrollLeft += speed
      if (target.scrollLeft === previous) return
      dragTo(d, x, y)
      d.frame = requestAnimationFrame(pan)
    }
    d.frame = requestAnimationFrame(pan)
  }
  function finish(e) {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    if (e.type === 'lostpointercapture' && scroll.current.hasPointerCapture(e.pointerId)) return
    cancelAnimationFrame(d.frame)
    d.release()
    if (e.type === 'pointerup' && d.phrase === phrase) {
      if (d.next && (d.ticks || d.pitch)) {
        if (save(d.next)) focusBar(Math.floor(d.next.events[d.i].tick / bar))
      } else if (d.deselect) toggle(d.i)
      else if (tool === 'Draw') select([d.i])
    }
    drag.current = null
    preview(null)
  }
  function key(e) {
    if (e.target.closest('.bar-marker')) return
    const all = e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)
    if (all) selectAll()
    else if (!selected.length || e.ctrlKey || e.metaKey || e.altKey) return
    else if (e.key === 'Escape') select([])
    else if (['Delete', 'Backspace'].includes(e.key)) apply({ type: 'erase' })
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      const ticks = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
      const semitones = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
      const next = apply({ type: ticks && e.shiftKey ? 'resize' : 'move', ticks, semitones })
      if (next) {
        const event = next.events[selected[0]]
        audition(event, audio)
        row(event.midi).scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    } else return
    e.preventDefault()
  }
  function selectAll() {
    select(events.map((_, i) => i))
    scroll.current.focus({ preventScroll: true })
  }
  function bounds(e) {
    return { left: percent(e.tick), width: percent(Math.min(e.duration, length - e.tick)) }
  }
  function add() {
    const start = barIndex * bar
    const here = first && first.tick < start + bar && first.tick + first.duration > start
    const tick = here ? first.tick + first.duration : start
    if (tick >= length) return notify('Choose another start tick or add a bar.')
    const midi = here ? first.midi : 60
    draw(midi, tick)
    revealTick(scroll.current, tick, bars)
    if (chord === 'Single') center(midi)
  }
  const rows = new Map()
  function place(event, node) {
    if (!rows.has(event.midi)) rows.set(event.midi, [])
    rows.get(event.midi).push(node)
  }
  ghosts.forEach((e, i) => {
    if (e.tick < length) place(e, <i key={'g' + i} className="ghost-note" style={bounds(e)} />)
  })
  shown.forEach((e, i) => {
    place(e, <button key={i} className="roll-note" aria-label={label(e.midi) + ' at tick ' + e.tick}
      aria-pressed={selected.includes(i)} style={{ ...bounds(e), '--velocity': e.velocity }}
      title={label(e.midi) + ' · ' + e.sound + ' · ' + e.tick + ' + ' + e.duration + ' ticks'}
      onPointerDown={event => startDrag(event, i)}
      onClick={event => {
        event.stopPropagation()
        if (event.detail) return
        focusBar(Math.floor(e.tick / bar))
        if (tool === 'Erase') return apply({ type: 'erase' }, [i])
        if (tool === 'Select' || event.shiftKey) toggle(i)
        else select([i])
        audition(e, audio)
      }}>
      <span>{label(e.midi)}</span><i className="note-grip" title="Resize" />
    </button>)
  })
  return <>
    <div className="grid-tools piano-tools">
      <div className="tool-set">
        {tools.map(([name, Icon]) => <button key={name} aria-pressed={tool === name}
          onClick={() => setTool(name)} title={hints[name]}><Icon />{name}</button>)}
      </div>
      <Choice label="Voice" value={sound} options={voices.map(slug => {
        const sample = patches.find(p => p.assetId && p.slug === slug)
        return sample ? [slug, sample.name + ' · ' + slug] : slug
      })} change={s => {
        setVoice(s)
        const next = voiceChoice(audio,s)
        if (first) apply({type:'voice',values:next})
        audition({ midi: first?.midi ?? 60, ...next }, audio)
      }} />
      <Choice label="Chord" value={chord} options={Object.keys(chords)} change={setChord} />
      <Choice label="Snap" name={clock.compact ? 'Note snap' : 'Snap'} value={steps} options={[4, 8, 16, 32, 64].map(n => [n, '1/' + n])} change={v => setSteps(+v)} />
      <Choice label="Scale" value={scale} options={['Off', ...Object.keys(scales)]} change={setScale} />
      {scale !== 'Off' && <Choice label="Root" options={names.map((n, i) => [i, n])} value={root} change={v => setRoot(+v)} />}
      <Choice label="Ghost" value={ghost} options={[['', 'Off'], ...others.map(p => [p.id, p.name])]}
        change={setGhost} disabled={!others.length} />
    </div>
    <Grid steps={steps} scroll={scroll} clock={clock} title="Pitch" tabIndex={0} aria-label="Piano roll grid"
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onKeyDown={key}>
      {pitches.map(midi => {
        const black = names[midi % 12].includes('♯')
        const guide = scales[scale]?.includes((midi + 12 - root) % 12)
        return <div className={'key-row' + (black ? ' black' : '') + (guide ? ' guide' : '')} key={midi}>
          <Audition className={'pitch-key' + (midi % 12 ? '' : ' octave')} label={label(midi)}
            audio={audio} event={{ midi, ...choice }}>{label(midi)}</Audition>
          <div data-pitch={midi} className="pitch-lane" onClick={e => {
            const box = e.currentTarget.getBoundingClientRect()
            const tick = Math.floor((e.clientX - box.left) / box.width * columns) * step
            if (tick < 0 || tick >= length) return
            if (tool === 'Draw') draw(midi, tick)
            else {
              focusBar(Math.floor(tick / bar))
              select([])
            }
          }}>{rows.get(midi)}</div>
        </div>
      })}
    </Grid>
    <div className="grid-tools grid-inspector">
      <button aria-label="Add note" title="Add note at bar start or after selection" onClick={add}><Plus />Note</button>
      <button title="Select all notes in this pattern" onClick={selectAll}><ListChecks />All</button>
      {at ? <>
        <strong>{selected.length > 1 ? selected.length + ' notes' : label(at.midi)}</strong>
        <SampleSettings key={selected[0]} event={at} audio={audio} change={sample=>
          apply({type:'voice', values:{sound,...(sample && {sample})}})}/>
        <NumberBox label="MIDI" max={127} value={at.midi} change={v => {
          const next = apply({ type: 'move', semitones: v - first.midi })
          if (next) center(next.events[selected[0]].midi)
        }} />
        <NumberBox label="Tick" max={length - 1} value={at.tick} change={v => apply({ type: 'move', ticks: v - first.tick })} />
        <NumberBox label="Length" min={1} max={length} value={at.duration}
          change={v => apply({ type: 'resize', ticks: v - first.duration })} />
        <NumberBox label="Velocity %" max={100} value={+(at.velocity * 100).toFixed(2)}
          change={v => apply({ type: 'set', values: { velocity: v / 100 } })} />
        <button onClick={() => apply({ type: 'erase' })}><Trash2 />Delete</button>
        <NumberBox label="Strength %" max={100} value={strength} change={setStrength} />
        <button onClick={() => apply({ type: 'quantize', strength: strength / 100, grid: step })}>Quantize</button>
      </> : <span>{hints[tool]}</span>}
    </div>
  </>
}
