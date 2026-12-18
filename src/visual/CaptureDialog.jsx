import React, { useState } from 'react'
import { Modal } from '../ui'
import { capture } from './capture'

function sources(song, trace) {
  if (!trace || trace.mode !== song.mode) return []
  const groups = new Map()
  const files = new Map(song.patterns.map(p => [p.id, p.name]))
  const tracks = new Map(song.tracks.map(t => [t.id, t.name]))
  const clips = new Map(song.clips.map((c, i) => [c.id, i + 1]))
  for (const { pass, fileId, clipId, trackId } of trace.events) {
    if (!files.has(fileId) || !tracks.has(trackId)) continue
    const key = JSON.stringify([pass, fileId, clipId, trackId])
    if (groups.has(key)) continue
    const label = clipId ? ' · Clip ' + (clips.get(clipId) ?? 'removed') + ' · ' + tracks.get(trackId) : ''
    groups.set(key, {
      pass, fileId, clipId, trackId, name: files.get(fileId),
      label: files.get(fileId) + label + ' · Pass ' + (pass + 1),
      start: pass ? trace.loop.start : trace.from,
      end: pass === trace.pass ? trace.end : trace.loop.end,
    })
  }
  return [...groups.values()].reverse()
}

export default function CaptureDialog({ song, trace, clipId, selection, close, save }) {
  const groups = sources(song, trace)
  const [index, select] = useState(() => Math.max(0, groups.findIndex(g =>
    clipId ? g.clipId === clipId : g.fileId === song.active)))
  const group = groups[index]
  const [start, from] = useState(selection?.start ?? group?.start)
  const [end, to] = useState(selection?.end ?? group?.end)
  const [error, fail] = useState('')
  function change(i) {
    select(i)
    from(selection?.start ?? groups[i].start)
    to(selection?.end ?? groups[i].end)
    fail('')
  }
  function submit() {
    try {
      if (start === '' || end === '' || +start < group.start || +end > group.end)
        throw Error('Choose a start and end within the displayed tick range.')
      const phrase = capture(trace.events, { ...group, start: +start, end: +end }, trace.patches, song)
      if (!phrase.events.length) throw Error('No notes started in this range. Try a wider selection.')
      save(group.name, phrase, +start)
      close()
    } catch (e) { fail(e.message) }
  }
  return (
    <Modal title="Capture selection" width={520} onClose={close}>
      {!group ? <p>Play a pattern with the track unmuted. Then return here to copy the notes you heard.</p> : <>
        <p>Copy the notes you heard into a muted {song.mode === 'live' ? 'pattern' : 'clip'}.
          The copy keeps pitch, sound, gain and timing rounded to ticks. Effects and mix settings stay with the original.</p>
        {trace.converted && <p>The copy uses {trace.bpm} BPM. Use Capture performance to keep tempo changes.</p>}
        <label>Played source
          <select className="capture-source" value={index} onChange={e => change(+e.target.value)}>
            {groups.map((g, i) => <option key={i} value={i}>{g.label}</option>)}
          </select>
        </label>
        <small>Played ticks {group.start}–{group.end} · Revision {trace.revision}</small>
        {trace.truncated && <p className="failure">Only the last 8,192 notes are available. Earlier material may be missing.</p>}
        <div className="capture-fields">
          <label>Start tick<input type="number" min={group.start} value={start} onChange={e => from(e.target.value)} /></label>
          <label>End tick<input type="number" max={group.end} value={end} onChange={e => to(e.target.value)} /></label>
        </div>
        {error && <p className="failure" role="alert">{error}</p>}
      </>}
      <footer>
        <button className="secondary" onClick={close}>Cancel</button>
        {group && <button className="primary" onClick={submit}>Create muted copy</button>}
      </footer>
    </Modal>
  )
}
