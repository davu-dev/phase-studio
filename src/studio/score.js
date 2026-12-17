import { addWindowEvent, compileSources } from '../engine-patterns.js'
import { regionAt } from '../sampler/regions.js'
import { ticksAt, ticksPerCycle } from './time.js'

function audioEvent(clip, asset, tick, bpm) {
  const region = regionAt(clip, asset, tick, bpm)
  if (!region) return
  const { sourceFrame, frames } = region
  const durationTicks = Math.min(clip.start + clip.length - tick, ticksAt(frames / asset.sampleRate, bpm))
  return {
    trackId: clip.trackId, clipId: clip.id, tick, durationTicks, sourceFrame,
    value: { assetId: asset.id }, locations: [],
  }
}

export async function compileScore(song, logTarget, samples) {
  const live = song.mode === 'live'
  const placed = live ? null : new Set(song.clips.map(c => c.patternId))
  const patterns = song.patterns.filter(p => live || placed.has(p.id))
  const assets = new Map(song.assets?.map(a => [a.id, a]))
  const oneShots = new Map()
  const slugs = [...(song.patchSlugs ?? song.patches?.map(p => p.slug) ?? [])]
  for (const p of song.instruments ?? []) {
    for (const sound of [p, ...(p.zones ?? [])]) {
      slugs.push(sound.slug)
      if (sound.mode === 'sustain' || !sound.trimFrames) continue
      const { start, end } = sound.trimFrames
      const seconds = (end - start) / assets.get(sound.assetId).sampleRate
      oneShots.set(sound.slug, { seconds, rootHz: p.rootHz, fineCents: p.fineCents })
    }
  }
  const program = await compileSources(patterns, song.bpm, logTarget, slugs, live, song.tempoSource, oneShots, samples)
  const bpm = program?.bpm ?? song.bpm
  const placements = live
    ? patterns.map(p => ({ patternId: p.id, trackId: p.homeTrackId, start: 0, length: Infinity, offset: 0 }))
    : song.clips

  function events(range, resume = false) {
    const result = []
    for (const clip of placements) {
      const clipEnd = clip.start + clip.length
      const start = Math.max(clip.start, range.start)
      const end = Math.min(clipEnd, range.end)
      if (clip.muted || start >= end) continue
      const entering = resume || (!live && start === clip.start)
      if (clip.assetId != null) {
        if (!entering && !range.resumeAudio) continue
        const event = audioEvent(clip, assets.get(clip.assetId), start, bpm)
        if (event) addWindowEvent(result, event)
        continue
      }
      if (!program) continue
      // Local sources restart at the clip's start. Follow-song sources run
      // from project zero. In both cases a positive offset advances the source.
      const origin = (clip.clock === 'song' ? 0 : clip.start) - clip.offset
      const from = (start - origin) / ticksPerCycle
      const to = (end - origin) / ticksPerCycle
      for (const event of program.queryPattern(clip.patternId, from, to, entering, clip)) {
        // Multiply the Strudel fractions before conversion. Stored clip
        // bounds are integral, but generated subdivisions need not be.
        const tick = origin + Number(event.start.mul(ticksPerCycle))
        const durationTicks = Math.min(clipEnd - tick, Number(event.duration.mul(ticksPerCycle)))
        addWindowEvent(result, {
          trackId: clip.trackId, ...(!live && { clipId: clip.id }), fileId: event.fileId,
          tick, durationTicks, ...(event.elapsed && { elapsed: event.elapsed }), value: event.value, locations: event.locations,
        })
      }
    }
    // Stable ties follow clip order (project source order in Live).
    return result.sort((a, b) => a.tick - b.tick)
  }

  return { bpm, tempoFileId: program?.tempoFileId, events }
}
