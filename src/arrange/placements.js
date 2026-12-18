import { splitRegion } from '../sampler/regions.js'
import { ticksPerCycle } from '../studio/time.js'
import { gridFor } from '../studio/conductor.js'
import { baseName, unique, colors } from '../project.js'
import { duplicateCode } from '../strudel/duplicate.js'

export function newClip(id, patternId, trackId, start, length = 4 * ticksPerCycle) {
  return { id, patternId, trackId, start, length, offset: 0, clock: 'local', muted: false }
}

// Portable rows can carry nullable links outside the strict code edit schema.
// Project only the new copy, preserving the original document for round trips.
export function addClip(song, { id, patternId, assetId, trackId, start, length, offset, clock, muted, region, performance, takeId }) {
  const clip = assetId != null
    ? { id, assetId, trackId, start, length, offset, clock: 'local', muted: muted ?? false, ...(region && { region }), ...(takeId && { takeId }) }
    : { id, patternId, trackId, start, length, offset, clock, muted, ...(performance && { performance }) }
  return { type: 'add', targetId: song.id, payload: { clip } }
}

export const clipEdit = (clip, payload) => ({ type: 'clip', targetId: clip.id, payload })
export const moveClip = (clip, trackId, start) => clipEdit(clip, { trackId, start })

export function arrangeParts(song, bars = 4, ids) {
  const edits = []
  const length = gridFor(song).tick(bars + 1)
  if (song.mode !== 'arrange') edits.push({ type: 'mode', targetId: song.id, payload: { mode: 'arrange' } })
  // The UI passes fresh IDs. Headless callers can derive them from the input revision.
  song.patterns.forEach((p, i) => {
    if (p.kind === 'code' ? !p.source.trim() : !p.phrase.events.length) return
    const id = ids?.[i] ?? `clip-${song.revision}-${p.id}`
    edits.push(addClip(song, newClip(id, p.id, p.homeTrackId, 0, length)))
  })
  return edits
}

export function splitClip(clip, tick, newId, asset, bpm) {
  const length = tick - clip.start
  if (!Number.isSafeInteger(tick) || length <= 0 || length >= clip.length)
    throw Error('Place the playhead inside the clip to split it.')
  if (clip.assetId != null) return splitRegion(clip, tick, newId, asset, bpm)
  return [
    { ...clip, length },
    { ...clip, id: newId, start: tick, length: clip.length - length,
      offset: clip.clock === 'song' ? clip.offset : clip.offset + length },
  ]
}

export function makeIndependent(song, clip, patternId, homeTrackId) {
  const source = song.patterns.find(p => p.id === clip.patternId)
  const home = song.tracks.find(t => t.id === source.homeTrackId)
  const name = unique(baseName(source.name).slice(0, 59) + ' copy.strudel', song.patterns, true)
  const content = source.kind === 'code' ? { source: duplicateCode(source.source) } : { phrase: structuredClone(source.phrase) }
  const pattern = { id: patternId, name, kind: source.kind, ...content, homeTrackId }
  const { outputId, volume, pan } = home
  const color = colors[song.tracks.length % colors.length]
  const track = { id: homeTrackId, name, color, outputId, volume, pan, solo: false, muted: true }
  return [
    { type: 'add', targetId: song.id, payload: { pattern, track } },
    clipEdit(clip, { patternId }),
  ]
}
