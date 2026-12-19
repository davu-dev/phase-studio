import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, GripVertical, Piano, Play, Repeat, Square } from 'lucide-react'
import { IconButton } from '../ui'
import { previewRegion } from '../engine'
import TakePicker from '../record/TakePicker'
import { clipEdit } from '../arrange/placements'
import { loadBuffer } from './buffers'
import { crossfade, regionAt, regionSettings, regionTicks, resizeRegion, sourceRate } from './regions'
import { NumberField, useRecording, WaveEditor } from './Sampler'
import { waveform } from './waveform'

const dragType = 'application/x-phase-sample'

export function SampleStrip({ song, place, open }) {
  return <div className="sample-strip">
    <button onClick={open} title="Open Sample library"><AudioLines />Open Sample library</button>
    {song.assets.map(asset =>
      <button key={asset.id} draggable title={'Drag to a track or place ' + asset.name + ' at the playhead'}
        onClick={() => place(asset)}
        onDragStart={event => {
          event.dataTransfer.effectAllowed = 'copy'
          event.dataTransfer.setData(dragType, JSON.stringify([song.id, asset.id]))
        }}>
        <GripVertical /><span>{asset.name}</span>
      </button>)}
  </div>
}

export function sampleDrop(song, place, tick, trackId) {
  return {
    onDragOver(event) {
      if (event.dataTransfer.types.includes(dragType)) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }
    },
    onDrop(event) {
      event.preventDefault()
      let data
      try { data = JSON.parse(event.dataTransfer.getData(dragType)) } catch { return }
      if (!Array.isArray(data) || data[0] !== song.id) return
      const asset = song.assets.find(a => a.id === data[1])
      if (asset) place(asset, tick(event.clientX), trackId)
    },
  }
}

// Keep only coarse peaks across copies. Read one source at a time so an
// arrangement with many recordings does not decode them all concurrently.
export function useOverviews(readAsset, mediaRevision) {
  const cache = useMemo(() => {
    const controller = new AbortController()
    const peaks = new Map()
    let pending = Promise.resolve()
    return {
      close: () => controller.abort(),
      read(asset) {
        if (!peaks.has(asset.id)) {
          pending = pending.then(() => loadBuffer(null, asset, readAsset, controller.signal))
            .then(buffer => waveform(buffer, true)).catch(() => null)
          peaks.set(asset.id, pending)
        }
        return peaks.get(asset.id)
      },
    }
  }, [readAsset, mediaRevision])
  useEffect(() => () => cache.close(), [cache])
  return cache
}

export function ClipWaveform({ clip, asset, bpm, overviews }) {
  const canvas = useRef()
  const [missing, setMissing] = useState(false)
  const { sourceFrame, fraction, frames, loopFrames, fades } = regionAt(clip, asset, clip.start, bpm)
  const first = sourceFrame + fraction
  const rate = sourceRate(asset, clip.region)
  const length = regionTicks(clip.start, frames / rate, bpm)
  useEffect(() => {
    const el = canvas.current
    let closed = false, observer
    overviews.read(asset).then(draw => {
      if (closed) return
      setMissing(!draw)
      if (!draw) return
      const frameAt = bpm.tempoMap?.length > 1
        ? ratio => first + bpm.duration(clip.start, clip.start + ratio * length) * rate
        : null
      observer = new ResizeObserver(() => draw(el, first, first + frames, loopFrames, frameAt))
      observer.observe(el)
    })
    return () => { closed = true; observer?.disconnect() }
  }, [overviews, asset, first, frames, loopFrames, bpm, clip.start, length, rate])
  return <span className="audio-peaks" style={{ width: 100 * length / clip.length + '%' }}>
    <canvas ref={canvas} />
    {missing && <strong>Offline</strong>}
    {fades.some(f => f.gain < 1) && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <polyline points={fades.map(({ frame, gain }) =>
        [regionTicks(clip.start, frame / rate, bpm) / length * 100, 100 - gain * 100].join(',')).join(' ')} />
    </svg>}
  </span>
}

export default function RegionEditor({ song, selection, select, clip, asset, assets, clips, bpm, readAsset, mediaRevision, edit, apply, notify, send, onTranscribe, onEditRecording }) {
  const { buffer, error } = useRecording(asset, readAsset, mediaRevision)
  const [preview, setPreview] = useState(null)
  useEffect(() => () => preview?.abort(), [preview, clip, bpm])
  const region = regionSettings(clip, asset)
  const { trimFrames, loop, fadeInTicks, fadeOutTicks } = region
  const { sourceFrame, fraction, frames } = regionAt(clip, asset, clip.start, bpm)
  // One-shot cuts and slips select the actual audible frames without
  // modifying the underlying recording. A loop retains its full cycle.
  const audible = { start: sourceFrame, end: Math.min(trimFrames.end, sourceFrame + Math.ceil(fraction + frames)) }
  const visible = loop ? trimFrames : audible
  const partner = clips.filter(c => c.trackId === clip.trackId && c.assetId && c.start !== clip.start &&
    c.start < clip.start + clip.length && c.start + c.length > clip.start)
    .sort((a, b) => Math.abs(a.start - clip.start) - Math.abs(b.start - clip.start))[0]
  function blend() {
    const [a, b] = clip.start < partner.start ? [clip, partner] : [partner, clip]
    try {
      const [outgoing, incoming] = crossfade(a, assets.get(a.assetId), b, assets.get(b.assetId), bpm)
      apply(clipEdit(a, { region: outgoing }), clipEdit(b, { region: incoming }))
    } catch (error) { notify(error.message) }
  }
  function trim(next) {
    const offset = next.start !== visible.start ? next.start : Math.min(clip.offset, next.end - 1)
    const settings = { ...region, trimFrames: next }
    delete settings.origin
    const audibleTicks = Math.ceil(regionTicks(clip.start, (next.end - offset) / sourceRate(asset, region), bpm))
    const length = loop ? clip.length : region.playbackRate != null ? audibleTicks : Math.max(clip.length, audibleTicks)
    edit({ offset, region: settings, length })
  }
  async function listen() {
    if (preview) return preview.abort()
    const control = new AbortController()
    setPreview(control)
    try {
      await previewRegion(buffer, regionAt(clip, asset, clip.start, bpm), control)
    } catch (error) {
      if (!control.signal.aborted) notify(error.message)
    } finally { setPreview(null) }
  }
  if (error) return <p className="failure" role="alert">{error}</p>
  if (!buffer) return <p role="status">Loading {asset.name}…</p>
  return <div className="sampler region-editor">
    {clip.takeId && <TakePicker {...{ song, clip, selection, bpm, assets, readAsset, apply, select, notify }} />}
    <WaveEditor buffer={buffer} asset={asset} trimFrames={visible} changeTrim={trim}>
      <NumberField label="Fade in ticks" value={fadeInTicks} max={clip.length}
        change={fadeInTicks => edit({ region: { ...region, fadeInTicks, headTicks: 0 } })} />
      <NumberField label="Fade out ticks" value={fadeOutTicks} max={clip.length}
        change={fadeOutTicks => edit({ region: { ...region, fadeOutTicks, tailTicks: 0 } })} />
      <IconButton title={preview ? 'Stop audition' : 'Audition region'} onClick={listen}>
        {preview ? <Square /> : <Play />}
      </IconButton>
      <button aria-pressed={loop} title="Switch between Trim and Loop at the original pitch"
        onClick={() => edit(resizeRegion(clip, asset, bpm, clip.length, loop ? 'trim' : 'loop'))}>
        <Repeat />Loop audio</button>
      <button title="Fade between overlapping recordings on this track" disabled={!partner} onClick={blend}>Crossfade</button>
      {region.playbackRate != null && region.playbackRate !== 1 &&
        <small>Sampler, editing and Hum to notes use the original audio at 1×.</small>}
      <button onClick={() => send(audible)}><Piano />Send to Sampler</button>
      {onEditRecording && <button onClick={() => onEditRecording(asset, audible)}>Edit recording</button>}
      {onTranscribe && <button onClick={() => onTranscribe(asset, audible, clip)}><AudioLines />Hum to notes</button>}
    </WaveEditor>
  </div>
}
