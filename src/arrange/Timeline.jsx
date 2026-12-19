import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AudioLines, ScanLine, Copy, Flag, Link2, Plus, Redo2, Repeat2, Scissors, Trash2,
  Undo2, Unlink, VolumeX, X, ListMusic, Repeat, MousePointer2, Pencil, Scan,
  FolderPlus, Gauge, Workflow,
} from 'lucide-react'
import { FolderRow, folderRows, TrackFolders } from './TrackFolders.jsx'
import { Conductor, MapStrip } from './Conductor.jsx'
import { gridFor } from '../studio/conductor.js'
import { CsoundNotes } from './CsoundNotes.jsx'
import ZoomControls, { useWheelZoom, zoomLevel } from '../ZoomControls.jsx'
import RegionEditor, { ClipWaveform, SampleStrip, sampleDrop, useOverviews } from '../sampler/RegionEditor'
import { regionMode, resizeRegion } from '../sampler/regions'
import { musicalTags } from '../musicTags.js'
import { PatternIcon } from '../visual/CodePreview'
import { IconButton, MenuButton } from '../ui'
import { uid, baseName, cleanName, mixLevel, clamp } from '../project'
import { getTick, getVisualTick } from '../engine'
import { PatternPreview, usePreviews } from './PatternPreview.jsx'
import { ticksPerBeat as beat, ticksPerCycle as bar } from '../studio/time'
import { checkLoop, songEnd } from '../studio/transport'
import { addClip, arrangeParts, clipEdit, makeIndependent, moveClip, newClip, splitClip } from './placements'
import './timeline.css'
import './region-speed.css'
import './arrangement.css'

const beats = tick => +(tick / beat).toFixed(4)
const title = p => baseName(p.name) || p.name
const remove = item => ({ type: 'remove', targetId: item.id })
const snaps = [[-1, 'Bar'], [0, 'Beat'], [beat, '1/4'], [beat / 2, '1/8'], [beat / 4, '1/16'], [1, 'Free']]

const edgeModes = [
  ['trim', 'Trim', 'Keep original speed. Extending past the recording adds silence.'],
  ['loop', 'Loop', 'Repeat the trimmed source at its original pitch.'],
  ['repitch', 'Repitch', 'Stretch one pass. Longer plays lower, shorter plays higher.'],
]
const alternateMode = mode => mode === 'repitch' ? 'trim' : 'repitch'
function speedLabel(clip) {
  const rate = clip.region?.playbackRate ?? 1
  const shift = +(12 * Math.log2(rate)).toFixed(2)
  return `${+rate.toFixed(3)}× · ${shift > 0 ? '+' : ''}${shift} st`
}

function RegionSpeed({ clip, asset, grid, change, error }) {
  const mode = regionMode(clip)
  const { bpm, key } = musicalTags(asset)
  return <div className="region-speed">
    <div className="region-modes" role="group" aria-label="Audio edge mode">
      {edgeModes.map(([id, name, hint]) =>
        <button key={id} aria-pressed={mode === id} title={hint}
          aria-keyshortcuts={id === 'repitch' ? 'Shift+R' : undefined}
          onClick={() => change(id)}>{name}</button>)}
    </div>
    <output title="Playback speed and pitch change in semitones" aria-label="Playback speed and pitch">{speedLabel(clip)}</output>
    <span className="region-meta">Grid {+grid.bpm(clip.start).toFixed(2)} BPM</span>
    {(bpm || key) && <span className="region-meta">Source {[bpm && bpm + ' BPM', key].filter(Boolean).join(' · ')}</span>}
    {error ? <span className="failure" role="alert">{error}</span> :
      <span className="region-key" title={edgeModes.find(m => m[0] === mode)[2]}>
        {mode === 'repitch' ? 'One pass · longer plays lower' : 'Alt / Option-drag to repitch'} · Shift+R
      </span>}
  </div>
}

function duration({ start, length: ticks }, grid, mapped) {
  if (mapped) {
    const from = grid.position(start).bar, to = grid.position(start + ticks).bar
    if (grid.tick(from) === start && grid.tick(to) === start + ticks)
      return to - from === 1 ? '1 bar' : to - from + ' bars'
    return ticks === beat ? '1 quarter note' : beats(ticks) + ' quarter notes'
  }
  if (ticks % bar === 0) return ticks === bar ? '1 bar' : ticks / bar + ' bars'
  return ticks === beat ? '1 beat' : beats(ticks) + ' beats'
}

function NumberField({ name, label, hint, value, min = 0, step = 1, onChange }) {
  const [draft, set] = useState(null)
  return (
    <label title={hint}>
      {label}
      <input type="number" inputMode={step === 1 ? 'numeric' : 'decimal'} aria-label={name}
        min={min} step={step} value={draft ?? value} onChange={e => set(e.target.value)}
        onFocus={e => e.target.select()} onBlur={() => {
          if (draft && Number.isFinite(+draft) && +draft !== value) onChange(+draft)
          set(null)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.target.blur()
          if (e.key === 'Escape') set(null)
        }} />
    </label>
  )
}

function Position({ grid, tick, onChange, name, label = name + ' bar' }) {
  const p = grid.position(tick)
  const value = p.beat + p.subtick / grid.beatTicks(tick)
  return <>
    <NumberField name={name + ' bar'} label={label} min={1} value={p.bar}
      onChange={v => {
        const target = Math.max(1, Math.round(v))
        const start = grid.tick(target)
        const at = Math.round(grid.tick(target, value))
        onChange(at < grid.nextBar(start) ? at : start)
      }} />
    <NumberField name={name + ' beat'} label="Beat" min={1} step={0.25} value={+value.toFixed(4)}
      onChange={v => onChange(Math.round(grid.tick(p.bar, v)))} />
  </>
}

// Each meter segment starts its own repeating grid, including a pickup that
// cuts the previous bar short. DOM size depends on changes, not duration.
function MeterLines({ grid, span, stride, percent }) {
  return <div className="meter-lines" aria-hidden="true">
    {grid.meterMap.map(({ tick, numerator }, i) => {
      const width = (grid.meterMap[i + 1]?.tick ?? span) - tick
      const unit = grid.beatTicks(tick) * stride / width * 100
      return <i key={tick} style={{ left: percent(tick), width: percent(width),
        backgroundSize: unit * numerator + '% 100%, ' + unit + '% 100%' }} />
    })}
  </div>
}

function Playhead({ position, playing, span }) {
  const line = useRef()
  useEffect(() => {
    let frame
    function draw() {
      const tick = playing ? getVisualTick() : position
      line.current.style.left = Math.min(100, 100 * tick / span) + '%'
      if (playing) frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [position, playing, span])
  return <div className="playhead" ref={line} />
}

// Put overlaps on separate rails without changing document or playback order.
function railsFor(clips) {
  const ends = []
  const items = clips.sort((a, b) => a.start - b.start).map(clip => {
    let rail = ends.findIndex(end => end <= clip.start)
    if (rail === -1) rail = ends.length
    ends[rail] = clip.start + clip.length
    return { clip, rail }
  })
  return { items, count: ends.length || 1 }
}

// A section runs to the next distinct marker. Keep markers at the same tick
// individually selectable without changing their saved positions.
function Sections({ markers, span, percent, selected, select, locate }) {
  const groups = new Map()
  for (const marker of markers) {
    if (!groups.has(marker.tick)) groups.set(marker.tick, [])
    groups.get(marker.tick).push(marker)
  }
  const starts = [...groups.keys()].sort((a, b) => a - b)
  return <div className="sections song-sections">
    {starts.map((tick, i) => <div key={tick} style={{
      left: percent(tick), width: percent((starts[i + 1] ?? span) - tick),
    }}>
      {groups.get(tick).map(marker =>
        <button key={marker.id} title={marker.name} aria-pressed={selected === marker.id}
          onClick={() => { select(marker.id); locate(tick) }}><span>{marker.name}</span></button>)}
    </div>)}
  </div>
}

function TrackName({ track, index, items, patterns, byPattern }) {
  const kind = p => p?.modular ? 'nodes' : p?.kind
  const kinds = new Set(items.map(({ clip }) => clip.assetId ? 'audio' : kind(byPattern.get(clip.patternId))))
  const type = kinds.size > 1 ? 'mixed' : kinds.size ? [...kinds][0] : kind(patterns.find(p => p.homeTrackId === track.id))
  const badge = { notes:'MIDI', drums:'DRUM', code:'CODE', audio:'AUDIO', nodes:'NODES', mixed:'MIX' }[type]
  return <strong title={track.name}>
    {type === 'audio' ? <AudioLines /> : type === 'nodes' ? <Workflow /> : type === 'mixed' ? <ListMusic />
      : type ? <PatternIcon kind={type} /> : <small>{String(index + 1).padStart(2, '0')}</small>}
    <span>{title(track)}</span><small>{badge}</small>
  </strong>
}

// A portal keeps the same control handlers and timeline key bindings in both
// layouts. The waveform stays full width even with a narrow Inspector.
function ClipSettings({ host, current, recording, waveform, children }) {
  const docked = !!(host && current)
  const controls = <div className={'inspector' + (docked ? ' clip-portal' : recording ? ' audio-inspector' : '')}
    role="group" aria-label={current ? 'Clip settings' : 'Timeline selection'}>
    {docked && <h4>Placement</h4>}
    {children}
    {!docked && waveform}
  </div>
  if (!docked) return controls
  return <>
    {createPortal(controls, host)}
    {waveform && <div className="audio-inspector timeline-wave">{waveform}</div>}
  </>
}

export default function Timeline({
  song, visible, playing, bpm, position, locate, selection, setSelection,
  selected, select, readAsset, mediaRevision, placeRecording, repitchPattern, recorder, onTranscribe, onEditRecording,
  history, travel, update, notify, openFile, setDialog, openCapture, patternMenu, tools, stopForEdit, settingsHost, dockAudio, targetTrack, hideSamples, timelineLane, setLaneHost, toggleLane,
}) {
  const [snap, setSnap] = useState(beat / 4)
  const [dialog, showDialog] = useState(null)
  const close = () => showDialog(null)
  const grid = useMemo(() => gridFor(song, bpm), [song.tempoMap, song.meterMap, bpm])
  const clock = song.tempoMap?.length ? grid : bpm
  const mapped = !!song.meterMap?.length
  const hasMaps = mapped || !!song.tempoMap?.length
  const rows = folderRows(song)
  const visibleTracks = rows.filter(row => !row.folder)
  const previews=usePreviews(song,playing,visible)
  const [zoom, setZoom] = useState(1)
  const overviews = useOverviews(readAsset, mediaRevision)
  const [preview, setPreview] = useState(null)
  const scroll = useRef()
  const zoomAnchor = useRef()
  const ruler = useRef()
  const focusedClip = useRef()
  const drag = useRef()
  const { tracks, patterns, clips, loop, markers } = song
  const links = new Map()
  const assets = new Map(song.assets.map(a => [a.id, a]))
  for (const c of clips) if (c.patternId) links.set(c.patternId, (links.get(c.patternId) || 0) + 1)
  const byPattern = new Map(patterns.map(p => [p.id, p]))
  const active = clips.find(c => c.id === selected && c.beforeFreeze==null && visibleTracks.some(t => t.id === c.trackId))
  const marker = markers.find(m => m.id === selected)
  const current = preview?.clip ?? active
  const recording = assets.get(current?.assetId)
  const range = preview?.range ?? selection
  const cycle = preview?.loop ?? loop
  const populated = !clips.length && patterns.some(p => p.kind === 'code' ? p.source.trim() : p.phrase.events.length)
  const cursor = () => playing ? getTick() : position
  const barAt = tick => grid.position(tick).bar
  const barSize = (tick, count = 1) => grid.tick(barAt(tick) + count) - grid.tick(barAt(tick))
  const openConductor = (tick = round(cursor())) => showDialog({ kind: 'conductor', tick })
  function snapBounds(v) {
    const start = grid.tick(barAt(v))
    const step = snap === -1 ? barSize(v) : snap || grid.beatTicks(v)
    const left = start + Math.floor((v - start) / step) * step
    const right = Math.min(left + step, grid.nextBar(v))
    return { left, right }
  }
  function round(v) {
    if (v <= 0) return 0
    if (!mapped && snap > 0) return Math.round(v / snap) * snap
    const { left, right } = snapBounds(v)
    return v - left < right - v ? left : right
  }
  const end = Math.max(songEnd(song), loop?.end ?? 0, selection?.end ?? 0, grid.nextBar(position),
    grid.nextBar(grid.tempoMap.at(-1).tick), grid.nextBar(grid.meterMap.at(-1).tick),
    markers.reduce((last, m) => Math.max(last, m.tick + barSize(m.tick)), 0))
  // Limit rendered ruler labels and CSS dimensions even for distant imported clips.
  const bars = Math.max(zoom < 1 ? 32 : 16, Math.ceil(barAt(end - 1) / 4) * 4)
  const stride = Math.ceil(bars / 512)
  const span = grid.tick(bars + 1)
  const percent = tick => tick / span * 100 + '%'
  const bounds = r => ({ left: percent(r.start), width: percent(r.end - r.start) })
  // Keep the playhead in place while zooming. If it's offscreen, keep the
  // middle of the visible music in place, excluding the sticky track labels.
  useWheelZoom(scroll, (closer, x) => changeZoom(zoomLevel(zoom, closer), x - ruler.current.offsetLeft))
  function changeZoom(next, anchor) {
    if (next === zoom) return
    const { scrollLeft, clientWidth } = scroll.current
    const width = clientWidth - ruler.current.offsetLeft
    const scale = ruler.current.getBoundingClientRect().width / span
    const x = cursor() * scale - scrollLeft
    const offset = anchor == null ? (x >= 0 && x < width ? x : width / 2) : clamp(anchor, 0, width)
    zoomAnchor.current = { tick: (scrollLeft + offset) / scale, offset }
    setZoom(next)
  }
  useLayoutEffect(() => {
    if (!zoomAnchor.current) return
    const { tick, offset } = zoomAnchor.current
    scroll.current.scrollLeft = tick / span * ruler.current.getBoundingClientRect().width - offset
    zoomAnchor.current = null
  }, [zoom, span])
  const openSamples = () => setDialog({ kind: 'library' })
  const drop = trackId => sampleDrop(song, placeRecording, x => {
    const box = ruler.current.getBoundingClientRect()
    return round((x - box.left) * span / box.width)
  }, trackId)
  const apply = (...edits) => {
    try {
      update(undefined, edits)
      return true
    } catch (e) {
      if (dialog) showDialog({ ...dialog, failure: e.message })
      else notify(e.message)
    }
  }
  function edit(payload) {
    apply(clipEdit(active, payload))
  }
  function resize(length, mode) {
    try {
      return apply(clipEdit(active, recording ? resizeRegion(active, recording, clock, length, mode) : { length }))
    } catch (e) { notify(e.message) }
  }
  function closeClipSettings() {
    focusedClip.current?.focus({ preventScroll: true })
    select(null)
  }
  function insert(clip) {
    if (apply(addClip(song, clip))) select(clip.id)
  }
  function duplicate(repeat = false) {
    const start = repeat ? active.start + active.length : round(cursor())
    insert({ ...active, id: uid(), start })
  }
  function split() {
    try {
      const [first, second] = splitClip(active, round(cursor()), uid(), recording, clock)
      const changes = { length: first.length, ...(recording && { region: first.region }) }
      if (apply(clipEdit(active, changes), addClip(song, second))) select(second.id)
    } catch (e) { notify(e.message) }
  }
  function changeLoop(payload) {
    try {
      if (payload) checkLoop(payload, clock)
      apply({ type: 'loop', targetId: song.id, payload })
    } catch (e) { notify(e.message) }
  }
  function changeMarker(item) {
    const tick = round(cursor())
    setDialog({
      title: item ? 'Rename section' : 'Add section', value: item?.name ?? 'Section ' + (markers.length + 1),
      confirm: value => {
        const name = cleanName(value)
        const id = item?.id ?? uid()
        update(undefined, [item ? { type: 'marker', targetId: id, payload: { name } }
          : { type: 'add', targetId: song.id, payload: { marker: { id, name, tick } } }])
        select(id)
      },
    })
  }
  function keyDown(e) {
    if (!active || e.defaultPrevented || e.nativeEvent.isComposing || e.target.closest('input,textarea,select,[contenteditable=true],dialog,.popover,.wave-handle,.sample-strip') || e.altKey || e.metaKey || e.ctrlKey) return
    const index = visibleTracks.findIndex(t => t.id === active.trackId)
    const at = active.start + (e.shiftKey ? active.length : 0)
    const back = e.key === 'ArrowLeft'
    const delta = !mapped && snap > 0 ? (back ? -snap : snap)
      : (back ? snapBounds(Math.max(0, at - 1)).left : snapBounds(at).right) - at
    switch (e.key.toLowerCase()) {
      case 'arrowleft':
      case 'arrowright':
        if (e.shiftKey) resize(Math.max(1, active.length + delta))
        else edit({ start: Math.max(0, active.start + delta) })
        break
      case 'arrowup':
      case 'arrowdown': {
        const track = visibleTracks[index + (e.key === 'ArrowUp' ? -1 : 1)]
        if (track) {
          e.currentTarget.focus({ preventScroll: true })
          edit({ trackId: track.id })
        }
        break
      }
      case 'delete':
      case 'backspace': apply(remove(active)); break
      case 'd':
        if (!e.repeat && !drag.current) duplicate()
        break
      case 'r': {
        // Auto-repeat can keep firing after Shift is released. It must never
        // turn a single edge-mode change into a series of new placements.
        if (e.repeat) break
        if (drag.current) {
          if (e.shiftKey) drag.current.toggleRepitch()
        } else if (!e.shiftKey) duplicate(true)
        else if (!active.assetId) repitchPattern(active)
        else if (recording) {
          const mode = alternateMode(regionMode(active))
          if (resize(active.length, mode)) notify(mode === 'repitch'
            ? 'Repitch · Drag the right edge to stretch one pass'
            : 'Trim · Original playback speed')
        }
        break
      }
      case 's': split(); break
      case 'm': edit({ muted: !active.muted }); break
      case 'escape': closeClipSettings(); break
      default: return
    }
    e.preventDefault()
  }

  function begin(e, action, clip) {
    if (e.button !== 0 || !e.isPrimary) return
    const el = e.currentTarget
    const box = ruler.current.getBoundingClientRect()
    const tick = x => round((x - box.left) * span / box.width)
    const start = tick(e.clientX)
    const x = e.clientX
    const y = e.clientY
    if (clip) {
      select(clip.id)
      el.focus({ preventScroll: true })
    }
    // Capture on the stable grid after drag intent, so a click can still double-click.
    const surface = el.closest('.song-grid')
    let mode = clip && regionMode(clip)
    let lastLength = clip?.length, alt = e.altKey
    e.target.setPointerCapture(e.pointerId)
    drag.current = {
      id: e.pointerId,
      previewResize() {
        // Start from the original region on every move and mode change.
        try {
          const edits = clip.assetId
            ? resizeRegion(clip, assets.get(clip.assetId), clock, lastLength, alt ? alternateMode(mode) : mode)
            : { length:lastLength }
          this.result = { clip:{ ...clip, ...edits }, edits }
        } catch (error) { this.result = { clip, error:error.message } }
        setPreview(this.result)
      },
      toggleRepitch() {
        if (action !== 'resize' || !clip.assetId) return
        mode = alternateMode(mode)
        this.previewResize()
      },
      move(event) {
        if (!surface.hasPointerCapture(event.pointerId)) {
          if (Math.hypot(event.clientX - x, event.clientY - y) < 3) return
          surface.setPointerCapture(event.pointerId)
        }
        const at = tick(event.clientX)
        const delta = (event.clientX - x) * span / box.width
        if (clip) {
          const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-row]')
          const trackId = row?.dataset.row ?? clip.trackId
          if (action === 'resize') {
            lastLength = !mapped && snap > 0 ? Math.max(snap, round(clip.length + delta))
              : Math.max(snapBounds(clip.start).right, round(clip.start + clip.length + delta)) - clip.start
            alt = e.altKey || event.altKey
            return this.previewResize()
          } else this.result = { clip: { ...clip, trackId, start: round(clip.start + delta) } }
        } else if (action === 'ruler') {
          this.result = { range: { start: Math.min(start, at), end: Math.max(start, at) } }
        } else {
          const [key, edge] = action.split('-')
          const original = key === 'loop' ? loop : selection
          const value = round(original[edge] + delta)
          if (edge === 'start' ? value >= original.end : value <= original.start) return
          this.result = { [key]: { ...original, [edge]: value } }
        }
        setPreview(this.result)
      },
      finish() {
        const result = this.result
        if (!result) {
          if (action === 'ruler') locate(+(e.target.dataset.tick ?? start))
        } else if (result.clip) {
          const next = result.clip
          if (result.error) notify(result.error)
          else if (action === 'resize') apply(clipEdit(clip, result.edits))
          else apply(moveClip(clip, next.trackId, next.start))
        } else if (result.loop) changeLoop(result.loop)
        else if (result.range.end > result.range.start) {
          setSelection(result.range)
          select('range')
        }
      },
    }
  }
  function finish(e) {
    if (drag.current?.id !== e.pointerId) return
    // Touch implicitly captures the initial button. Ignore its capture loss
    // during handoff to the grid, which remains mounted across track moves.
    if (e.type === 'lostpointercapture' && e.currentTarget.hasPointerCapture(e.pointerId)) return
    if (e.type === 'pointerup') drag.current.finish()
    drag.current = null
    setPreview(null)
  }
  function rangeStrip(key, interval) {
    if (!interval) return null
    return (
      <div className={'interval ' + key + '-band'} style={bounds(interval)}>
        {['start', 'end'].map(edge =>
          <button key={edge} title={'Drag ' + key + ' ' + edge} className={edge}
            onPointerDown={e => begin(e, key + '-' + edge)}
            onClick={() => select(key)} />)}
      </div>
    )
  }
  const shown = (preview?.clip ? clips.map(c => c.id === preview.clip.id ? preview.clip : c) : clips).filter(c=>c.beforeFreeze==null)
  const editingRange = selected === 'loop' ? cycle : range
  function changeRange(change) {
    const next = { ...editingRange, ...change }
    if (!(Number.isSafeInteger(next.start) && Number.isSafeInteger(next.end) && next.start >= 0 && next.end > next.start))
      return notify('Start at bar 1 or later and place the end after the start.')
    if (selected === 'loop') changeLoop(next)
    else setSelection(next)
  }
  return (
    <section className={'timeline' + (visible ? '' : ' hidden')} onKeyDown={keyDown} aria-label="Timeline" tabIndex={-1}>
      <div className="timeline-tools" role="group" aria-label="Timeline tools">
        <strong className="arrange-heading">Arrangement</strong>
        <IconButton title="Undo project edit" disabled={!history.canUndo} onClick={() => travel('undo')}><Undo2 /></IconButton>
        <IconButton title="Redo project edit" disabled={!history.canRedo} onClick={() => travel('redo')}><Redo2 /></IconButton>
        <b className="divide" />
        {recorder}
        <button title="Add section at playhead" aria-label="Add section" onClick={() => changeMarker()}><Flag /><span>Add section</span></button>
        <button title={loop ? 'Turn off looping' : selection ? 'Loop the selected range' : 'Loop the entire arrangement'} aria-label="Loop" aria-pressed={!!loop}
          disabled={!loop && !clips.length} onClick={() => changeLoop(loop ? null : selection ?? { start: 0, end: songEnd(song) })}>
          <Repeat /><span>Loop</span>
        </button>
        {!!patterns.length && !recording && <button title="Capture selection" aria-label="Capture selection" onClick={() => openCapture(active?.id)}>
          <ScanLine /><span>Capture selection</span>
        </button>}
        {patternMenu}
        <button title="Track folders" aria-label="Track folders" onClick={() => showDialog({ kind: 'folder' })}>
          <FolderPlus /><span>Folders</span>
        </button>
        <button title="Tempo & meter" aria-label="Tempo & meter" onClick={() => openConductor()}>
          <Gauge /><span>Tempo & meter</span>
        </button>
        {tools}
        <button title="Show automation for this channel" aria-label="Show automation" aria-pressed={timelineLane} onClick={toggleLane}><Workflow/><span>Automation</span></button>
        <div className="spacer" />
        <div className="arrange-scale">
          <label title="Snap clip edits and selections to this grid"><span>Snap</span><select aria-label="Snap" value={snap} onChange={e => setSnap(+e.target.value)}>
            {snaps.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select></label>
          <b className="divide" />
          {visible && <ZoomControls value={zoom} onChange={changeZoom} />}
        </div>
      </div>
      {!hideSamples && !!assets.size && <SampleStrip song={song} open={openSamples} place={asset => placeRecording(asset, round(cursor()))} />}
      {!clips.length && !!patterns.length && <div className="arrange-start">
        {populated ? <>
          <button className="primary" onClick={() => apply(...arrangeParts(song, 4, patterns.map(uid)))}>
            <ListMusic /> Arrange patterns
          </button>
          <span>Add four bars of each nonempty pattern, or use + on a track to place one clip.</span>
        </> : <>
          <button className="primary" onClick={() => openFile(patterns[0].id)}><Pencil /> Edit first pattern</button>
          <span>Add notes or code first, then come back to arrange your clips.</span>
        </>}
      </div>}
      <div className="timeline-scroll" ref={scroll} style={{
        '--marker-height': markers.length ? '24px' : '0px',
        '--map-height': hasMaps ? '24px' : '0px',
        '--band-height': range && cycle ? '30px' : range || cycle ? '16px' : '0px',
      }}>
        <div className={'song-grid' + (mapped ? ' mapped' : '')} style={{
          '--width': Math.ceil(bars / stride) * 36 * zoom + 'px', '--zoom': Math.min(32, bars / 16) * zoom,
          '--unit': percent(bar * stride), '--beat': percent(beat * stride),
        }} onPointerMove={e => {
          if (drag.current?.id === e.pointerId) drag.current.move(e)
        }} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
          {mapped && <MeterLines {...{ grid, span, stride, percent }} />}
          <div className="ruler-row">
            <div className="rail-label ruler-labels">
              {hasMaps && <span>Tempo / meter</span>}
              {!!markers.length && <span>Sections</span>}
              <div>
                <span>Bars / beats</span>
                <button title="Edit selection" aria-label="Range" aria-pressed={selected === 'range' && !!selection} onClick={() => {
                  const start = round(cursor())
                  if (!selection) setSelection({ start, end: start + barSize(start) })
                  select('range')
                }}><Scan /></button>
                {loop && <button aria-label="Edit loop" title="Edit loop" aria-pressed={selected === 'loop'} onClick={() => select('loop')}><Repeat /></button>}
              </div>
            </div>
            <div className="ruler" ref={ruler}>
              {mapped && <MeterLines {...{ grid, span, stride, percent }} />}
              <MapStrip song={song} percent={percent} open={openConductor} />
              <Sections {...{ markers, span, percent, selected, select, locate }} />
              <div className="bars" title="Click to locate or drag to select" onPointerDown={e => begin(e, 'ruler')}>
                {Array.from({ length: Math.ceil(bars / stride) }, (_, i) => {
                  const number = i * stride + 1, tick = grid.tick(number)
                  return <button key={i} aria-label={'Bar ' + number} style={{
                    left: percent(tick), maxWidth: mapped ? percent(grid.tick(number + stride) - tick) : undefined,
                  }}
                    data-tick={tick} onClick={e => { if (!e.detail) locate(tick) }}>
                    {number}
                  </button>
                })}
              </div>
              {rangeStrip('range', range)}
              {rangeStrip('loop', cycle)}
            </div>
          </div>
          {rows.map(track => {
            const { folder, members } = track
            if (folder) return <FolderRow key={folder.id} {...{ folder, members, percent }} clips={shown}
              edit={() => showDialog({ kind: 'folder', folder })}
              toggle={() => apply({ type: 'folders', targetId: song.id, payload: {
                folders: song.folders.map(f => f === folder ? { ...f, collapsed: !f.collapsed } : f),
              } })} />
            const index = tracks.indexOf(track)
            const { items, count } = railsFor(shown.filter(c => c.trackId === track.id))
            const mix = payload => apply({ type: 'mix', targetId: track.id, payload })
            return <React.Fragment key={track.id}><div className="track-row" data-row={track.id} data-folder={track.folderId}
              style={{ '--track': track.color, '--rails': count }}>
              <div className="rail-label">
                <button className="track-name" aria-label={'Select track '+track.name} aria-pressed={targetTrack===track.id}
                  onClick={()=>select(track.id)}><TrackName {...{ track, index, items, patterns, byPattern }} /></button>
                <button title="Mute track" aria-label={'Mute track ' + track.name} aria-pressed={!!track.muted}
                  onClick={() => mix({ muted: !track.muted, solo: false })}>M</button>
                <button title="Solo track" aria-label={'Solo track ' + track.name} aria-pressed={!!track.solo}
                  onClick={() => mix({ solo: !track.solo, muted: false })}>S</button>
                <span className="track-level" title="Track volume in dB" style={{ '--volume': track.volume * 100 + '%' }}>
                  {track.volume ? (20 * Math.log10(track.volume)).toFixed(1) : '−∞'}
                </span>
                <MenuButton className="icon" title={'Add clip to ' + track.name} menu={<>
                  <h4>Place at playhead</h4>
                  {patterns.map(p => <button key={p.id}
                    onClick={() => {
                      const start = round(cursor())
                      insert(newClip(uid(), p.id, track.id, start, p.phrase?.length ?? barSize(start, 4)))
                    }}>
                    <PatternIcon kind={p.kind} />{p.name}
                  </button>)}
                  {song.assets.map(a => <button key={a.id} onClick={() => placeRecording(a, round(cursor()), track.id)}>
                    <AudioLines />{a.name}
                  </button>)}
                  {!patterns.some(p => p.homeTrackId === track.id) && !items.length &&
                    <button className="remove" onClick={() => apply(remove(track))}><Trash2 />Remove empty track</button>}
                </>}><Plus /></MenuButton>
              </div>
              <div {...drop(track.id)} className={'track-lane' + (mixLevel(track, tracks) ? '' : ' quiet')}>
                {items.map(({ clip, rail }) => {
                  const asset = assets.get(clip.assetId)
                  const pattern = byPattern.get(clip.patternId)
                  const source = asset ?? pattern
                  const length = duration(clip, grid, mapped)
                  return <button key={clip.id} ref={selected === clip.id ? focusedClip : null}
                    className={'clip' + (clip.muted ? ' muted' : '')}
                    aria-description={`Bar ${barAt(clip.start)}, ${length}${clip.muted ? ', muted' : ''}`}
                    title={source.name + ' · ' + length + (asset ? ' · Edit audio' : ' · Double-click to edit source')} aria-pressed={selected === clip.id}
                    style={{ left: percent(clip.start), width: percent(clip.length), '--rail': rail }}
                    onPointerDown={e => begin(e, e.target.closest('.resize-edge') ? 'resize' : 'move', clip)}
                    onClick={e => { select(clip.id); e.currentTarget.focus({ preventScroll: true }) }} onDoubleClick={() => {
                      if (!asset) openFile(clip.patternId)
                      else locate(clip.start)
                    }}>
                    {clip.muted ? <VolumeX /> : asset ? <AudioLines /> : pattern.modular ? <Workflow /> : <PatternIcon kind={pattern.kind} />}
                    <span className="clip-name">{title(source)}</span>
                    {links.get(clip.patternId) > 1 && <Link2 className="clip-linked" aria-label="Linked pattern" />}
                    {!asset && <PatternPreview clip={clip} previews={previews} label={(clip.muted ? 'Muted · ' : '')+length}/>}
                    {asset && <ClipWaveform {...{ clip, asset, bpm: clock, overviews }} />}
                    {asset && clip.region?.playbackRate != null &&
                      <small className="repitch-tag" aria-hidden="true">{speedLabel(clip)}</small>}
                    <i className="resize-edge" title={asset
                      ? (regionMode(clip) === 'repitch' ? 'Repitch · Alt / Option-drag to trim' : 'Resize · Alt / Option-drag to repitch')
                      : 'Resize to play more or fewer cycles · Shift+R to render and repitch'} />
                  </button>
                })}
              </div>
            </div>
            {timelineLane && targetTrack===track.id &&
              <div className="automation-rail" ref={setLaneHost} data-span={span}/>}
            </React.Fragment>
          })}
          {(!!assets.size || !tracks.length) && <div className="track-row new-row">
            <div className="rail-label"><AudioLines />Audio</div>
            <div className={'new-lane' + (assets.size ? '' : ' empty-lane')} {...drop()}>
              <button onClick={openSamples}><Plus />{assets.size ? 'Drop a sample here for a new track' : 'Open Sample library'}</button>
              {!assets.size && <p>Select an audio or video file, then choose Place at playhead.</p>}
            </div>
          </div>}
          <div className="time-overlay">
            {range && <div className="range-shade" style={bounds(range)} />}
            <Playhead position={position} playing={playing && visible} span={span} />
          </div>
        </div>
      </div>
      <ClipSettings host={visible ? settingsHost : null} current={current} recording={recording}
        waveform={!dockAudio && recording && visible && <RegionEditor key={'wave-' + current.id} clip={current} asset={recording}
          {...{ song, selection, select, assets, clips, bpm: clock, readAsset, mediaRevision, edit, apply, notify, onTranscribe, onEditRecording }}
          send={trimFrames => setDialog({ kind: 'make-instrument', asset: recording, trimFrames })} />}>
        {current ? <>
          <div className="clip-tools">
            {recording ? <button aria-label="Locate audio start" title="Locate audio start" onClick={() => locate(current.start)}>
              <AudioLines /><strong>{title(recording)}</strong>
            </button> : <>
              <button aria-label="Edit source" title="Edit source" onClick={() => openFile(current.patternId)}>
                <Pencil /><strong>{title(byPattern.get(current.patternId))}</strong>
              </button>
              <button aria-label="Make independent" title="Make independent" onClick={() => apply(...makeIndependent(song, current, uid(), uid()))}>
                <Unlink /><span>Make independent</span>
              </button>
            </>}
            <div className="spacer" />
            <button title="Repeat after clip (R)" aria-label="Repeat" onClick={() => duplicate(true)}><Repeat2 /><span>Repeat</span></button>
            <button title="Duplicate at playhead (D)" aria-label="Duplicate" onClick={() => duplicate()}><Copy /><span>Duplicate</span></button>
            <button title="Split at playhead (S)" aria-label="Split" onClick={split}><Scissors /><span>Split</span></button>
            <IconButton title="Mute clip (M)" aria-pressed={current.muted} onClick={() => edit({ muted: !current.muted })}><VolumeX /></IconButton>
            <IconButton title="Delete clip" className="delete-clip" onClick={() => apply(remove(current))}><Trash2 /></IconButton>
            <IconButton title="Close clip settings" onClick={closeClipSettings}><X /></IconButton>
          </div>
          <div className="clip-fields clip-values" key={current.id}>
            {current.performance?.events.some(e=>e.csound) && <CsoundNotes clip={current} apply={apply} />}
            <Position grid={grid} name="Start" tick={current.start} onChange={start => edit({ start })} />
            <NumberField name={mapped ? 'Length in quarter notes' : 'Length in beats'} label={mapped ? 'Length (♩)' : 'Length (beats)'}
              hint={mapped ? 'Length in quarter notes' : 'Four beats make one bar'} min={0.001} step={0.25} value={beats(current.length)}
              onChange={v => resize(Math.round(v * beat))} />
            <NumberField name={recording ? 'Offset in frames' : 'Offset in ticks'} label={recording ? 'Slip (frames)' : 'Offset (ticks)'}
              hint={recording ? 'Start at this frame in the recording without moving the clip' : `Shift the pattern within the clip. One quarter note is ${beat} ticks.`}
              value={current.offset} onChange={offset => edit({ offset })} />
            <label>Track<select aria-label="Track" value={current.trackId} onChange={e => edit({ trackId: e.target.value })}>
              {tracks.map(t => <option key={t.id} value={t.id}>{title(t)}</option>)}
            </select></label>
            {!recording && <label title="Start the pattern at the clip start or follow its position on the timeline">Clock<select aria-label="Clock" value={current.clock} onChange={e => edit({ clock: e.target.value })}>
              <option value="local">From clip start</option><option value="song">Follow timeline</option>
            </select></label>}
          </div>
          {current.patternId && <button className="secondary pattern-repitch" aria-keyshortcuts="Shift+R"
            title="Render only this placement to audio, then drag its right edge to change pitch (Shift+R)"
            onClick={() => repitchPattern(active)}><AudioLines/>Render and repitch</button>}
          {recording && <RegionSpeed clip={current} asset={recording} grid={grid} error={preview?.error}
            change={mode => resize(current.length, mode)} />}
        </> : marker ? <div className="clip-fields">
          <button title="Rename section" onClick={() => changeMarker(marker)}><Flag />{marker.name}</button>
          <Position grid={grid} name="Start" tick={marker.tick}
            onChange={tick => apply({ type: 'marker', targetId: marker.id, payload: { tick } })} />
          <IconButton title="Delete section" onClick={() => apply(remove(marker))}><Trash2 /></IconButton>
        </div> : editingRange ? <div className="clip-fields">
          <strong>{selected === 'loop' ? 'Loop' : 'Range'}</strong>
          <Position grid={grid} name="Start" tick={editingRange.start} onChange={start => changeRange({ start })} />
          <Position grid={grid} name="End" tick={editingRange.end} onChange={end => changeRange({ end })} />
          <IconButton title="Clear range" onClick={() => selected === 'loop' ? changeLoop(null) : setSelection(null)}><X /></IconButton>
        </div> : <div className="timeline-hint">
          <MousePointer2 aria-hidden="true" />
          <span>{clips.length ? 'Select a clip to edit it.' : 'Choose a bar to move the playhead.'}</span>
          <span>Drag across the ruler to select a range.</span>
        </div>}
      </ClipSettings>
      {dialog?.kind === 'folder' && <TrackFolders {...{ song, apply, close }} folder={dialog.folder} failure={dialog.failure} />}
      {dialog?.kind === 'conductor' && <Conductor {...{ song, grid, apply, close, stopForEdit }}
        cursor={dialog.tick} failure={dialog.failure} />}
    </section>
  )
}
