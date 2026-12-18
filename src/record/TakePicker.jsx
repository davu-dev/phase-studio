import React, { useEffect, useState } from 'react'
import { Check, Play, Square } from 'lucide-react'
import { previewRegion } from '../engine'
import { loadBuffer } from '../sampler/buffers'
import { regionAt } from '../sampler/regions'
import { secondsAt } from '../studio/time'
import { IconButton } from '../ui'
import { comp, compEdits, takeRange } from './comp'

export default function TakePicker({ song, clip, selection, bpm, assets, readAsset, apply, select, notify }) {
  const [chosen, choose] = useState(clip.takeId)
  const [preview, setPreview] = useState(null)
  const start = clip.start, end = start + clip.length
  const within = selection && selection.start < end && selection.end > start
  const from = within ? Math.max(start, selection.start) : start
  const to = within ? Math.min(end, selection.end) : end
  useEffect(() => () => preview?.abort(), [preview, chosen, bpm, from, to])

  const choices = song.takes.filter(t => t.trackId === clip.trackId && t.sampleRate)
    .map((take, i) => {
      const range = takeRange(take, bpm)
      return { takeId: take.id, number: i + 1, asset: assets.get(take.assetId),
        start: Math.max(from, range.start), end: Math.min(to, range.end) }
    }).filter(row => row.start < row.end)
  if (choices.length < 2) return null
  const range = choices.find(row => row.takeId === chosen) ?? choices[0]
  const duration = bpm.duration ? bpm.duration(range.start, range.end) : secondsAt(range.end - range.start, bpm)
  async function audition() {
    if (preview) return preview.abort()
    const control = new AbortController()
    setPreview(control)
    try {
      const [part] = comp(song.takes, [range], bpm)
      const buffer = await loadBuffer(null, range.asset, readAsset, control.signal)
      await previewRegion(buffer, regionAt(part, range.asset, part.start, bpm), control)
    } catch (error) {
      if (!control.signal.aborted) notify(error.message)
    } finally { setPreview(null) }
  }
  function useTake() {
    try {
      const result = compEdits(song, range.takeId, range, bpm)
      if (apply(...result.edits)) select(result.clip.id)
    } catch (error) { notify(error.message) }
  }
  return <div className="sampler-controls" role="group" aria-label="Comp takes" style={{ gridColumn: '1 / -1' }}>
    <label>Alternate takes
      <select aria-label="Alternate takes" value={range.takeId} style={{ maxWidth: '100%' }} onChange={e => choose(e.target.value)}>
        {choices.map(row => <option key={row.takeId} value={row.takeId}>
          Take {row.number} · {row.asset.name}{row.takeId === clip.takeId ? ' (current)' : ''}
        </option>)}
      </select>
    </label>
    <IconButton title={preview ? 'Stop take audition' : 'Audition take'} onClick={audition}>
      {preview ? <Square /> : <Play />}
    </IconButton>
    <button onClick={useTake}><Check />Use take</button>
    <small>{within ? 'Selection' : 'Clip'} · {duration.toFixed(2)} s · Replaces recorded layers in this range.</small>
  </div>
}
