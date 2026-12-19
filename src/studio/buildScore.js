import { playedEvents } from '../arrange/played.js'
import { addWindowEvent } from '../query-program.js'
import { regionAt, regionTicks, sourceRate } from '../sampler/regions.js'
import { sampleKey } from '../strudel/sampleRegistry.js'
import { compileSet } from '../strudel/modules.js'
import { eventGain, soundKey } from '../synthVoices.js'
import { gridFor } from './conductor.js'
import { runsPatterns } from './song.js'
import { secondsAt, ticksAt, ticksPerCycle } from './time.js'

function audioEvent(clip, asset, tick, bpm) {
  const region = regionAt(clip, asset, tick, bpm)
  if (!region) return
  const { sourceFrame, frames } = region
  const durationTicks = Math.min(clip.start + clip.length - tick, regionTicks(tick, frames / sourceRate(asset, region), bpm))
  return {
    trackId: clip.trackId, clipId: clip.id, tick, durationTicks, sourceFrame,
    value: { assetId: asset.id }, locations: [],
  }
}

export async function buildScore(song, logTarget, samples) {
  const live = song.mode === 'live'
  const patterns = runsPatterns(song) ? song.patterns : []
  const assets = new Map(song.assets?.map(a => [a.id, a]))
  const samplers = new Map()
  const slugs = [...(song.patchSlugs ?? song.patches?.map(p => p.slug) ?? [])]
  for (const p of song.instruments ?? []) {
    for (const sound of [p, ...(p.zones ?? [])]) {
      slugs.push(sound.slug)
      if (!sound.trimFrames) continue
      samplers.set(sound.slug, { ...sound, rootHz: p.rootHz,
        ...(sound.keymap?.length && { assets }),
        fineCents: sound.fineCents ?? p.fineCents + (sound.padFx?.semitones ?? 0) * 100,
        adsr:p.adsr, sampleRate:assets.get(sound.assetId).sampleRate })
    }
  }
  const grid = !live && song.tempoMap?.length ? gridFor(song) : null
  const score = grid ? {...song,bpm:grid.bpm(0),tempoSource:'transport'} : song
  const program = await compileSet(patterns, score, logTarget, slugs, samplers, samples)
  const bpm = program?.bpm ?? score.bpm
  const placements = live
    ? patterns.map(p => ({ patternId: p.id, trackId: p.homeTrackId, start: 0, length: Infinity, offset: 0 }))
    : song.clips

  const order = new Map(placements.map((clip, i) => [clip.id, i]))

  // A completed placement can stop a longer voice on another track. Look
  // back only as far as the oldest held sample in each affected group, and
  // never send unrelated sounds, regions or other groups to the loader.
  function priorCuts(result, tick) {
    const groups = new Map()
    let earliest = tick
    for (const event of result) {
      const group = event.value.cut ?? event.value.scut
      if (event.tick !== tick || event.sampleGate == null || group == null ||
          !eventGain(event.value) || Number(event.value.speed) === 0) continue
      const clip = placements[order.get(event.clipId)]
      const onset = Math.max(clip.start, grid ? grid.advance(tick,-event.elapsed) : tick - ticksAt(event.elapsed, bpm))
      groups.set(group, Math.min(groups.get(group) ?? tick, onset))
      earliest = Math.min(earliest, onset)
    }
    if (!groups.size) return
    for (const clip of placements) {
      const end = clip.start + clip.length
      if (clip.muted || clip.performance || clip.assetId != null || end > tick || end <= earliest) continue
      const origin = (clip.clock === 'song' ? 0 : clip.start) - clip.offset
      // Query each traversal independently. Computed group values can
      // change on a wrap, even with the same start tick and placement.
      for (let start = Math.max(clip.start, earliest); start < end;) {
        const stop = Math.min(end, start + 8 * ticksPerCycle)
        const events = program.queryPattern(clip.patternId, (start - origin) / ticksPerCycle,
          (stop - origin) / ticksPerCycle, start === clip.start, clip)
        for (const event of events) {
          const e = event.value
          const group = e.cut ?? e.scut
          if (!groups.has(group) || !eventGain(e) || Number(e.speed) === 0) continue
          const onset = origin + Number(event.start.mul(ticksPerCycle))
          if (onset < groups.get(group)) continue
          const key = soundKey(e.s ?? e.sound)
          if (!samples?.registry?.has(sampleKey(key, e.bank)) && (e.bank || !samplers.has(key))) continue
          const elapsed = grid ? grid.duration(onset,tick) : secondsAt(tick - onset, bpm)
          addWindowEvent(result, {
            trackId: clip.trackId, clipId: clip.id, fileId: event.fileId, tick, durationTicks: 0,
            chokeOnly: true, elapsed, value: e, entryElapsed: event.elapsed ?? 0,
            sampleGate: event.sampleGate ?? (grid ? grid.duration(onset,onset + Number(event.duration)*ticksPerCycle) : Number(event.duration) * 240 / bpm),
          })
        }
        start = stop
      }
    }
  }

  function events(range, resume = false) {
    program?.beginWindow?.()
    const result = []
    const launch = range.launch
    const active = launch ? launch.indices.map(i => ({...placements[i],start:launch.start,
      length:Math.min(placements[i].length,launch.end-launch.start)})) : placements
    for (const clip of active) {
      const clipEnd = clip.start + clip.length
      const start = Math.max(clip.start, range.start)
      const end = Math.min(clipEnd, range.end)
      if (clip.muted || start >= end) continue
      const entering = resume || (!live && start === clip.start)
      if (clip.assetId != null) {
        if (!entering && !range.resumeAudio) continue
        const event = audioEvent(clip, assets.get(clip.assetId), start, grid ?? bpm)
        if (event) addWindowEvent(result, event)
        continue
      }
      if (clip.performance) {
        for (const e of playedEvents(clip,start,end,entering,grid ?? bpm,samplers)) addWindowEvent(result,e)
        continue
      }
      if (!program) continue
      // Local sources restart at the clip's start. Follow-song sources run
      // from project zero. In both cases a positive offset advances the source.
      const origin = (clip.clock === 'song' ? 0 : clip.start) - clip.offset
      const from = (start - origin) / ticksPerCycle
      const to = (end - origin) / ticksPerCycle
      for (const event of program.queryPattern(clip.patternId, from, to, entering, clip, grid)) {
        // Multiply the Strudel fractions before conversion. Stored clip
        // bounds are integral, but generated subdivisions need not be.
        const tick = origin + Number(event.start.mul(ticksPerCycle))
        const durationTicks = Math.min(clipEnd - tick, Number(event.duration.mul(ticksPerCycle)))
        addWindowEvent(result, {
          trackId: clip.trackId, ...(!live && { clipId: clip.id }), fileId: event.fileId,
          ...(event.csound && { csound:event.csound, silent:true, cps:event.cps, gate:event.gate }),
          tick, durationTicks, ...(event.layer && {layer:event.layer}), ...(event.elapsed && { elapsed: event.elapsed }),
          ...(event.sampleGate != null && { sampleGate:event.sampleGate }), value: event.value, locations: event.locations,
        })
      }
    }
    if (!live && resume && range.start > 0 && program) priorCuts(result, range.start)
    // Stable ties follow clip order (project source order in Live).
    return result.sort((a, b) => a.tick - b.tick || (b.elapsed ?? 0) - (a.elapsed ?? 0) ||
      (live ? 0 : order.get(a.clipId) - order.get(b.clipId)))
  }

  return { bpm, tempoFileId: program?.tempoFileId, events, language:program?.language }
}
