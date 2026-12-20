import { supportsSound } from '../synthVoices.js'

export function newInstrument(asset, name, slug, rootHz, id) {
  const { frames, sampleRate } = asset
  return {
    version: 1, id, name, slug, assetId: asset.id, rootHz, fineCents: 0,
    trimFrames: { start: 0, end: frames }, loopFrames: { start: 0, end: frames },
    mode: 'one-shot', crossfadeFrames: Math.min(Math.floor(frames / 2), Math.round(sampleRate * .01)),
    reverse: false, normalize: false, fadeInFrames: 0,
    fadeOutFrames: Math.min(frames, Math.round(sampleRate * .005)),
    adsr: { attack: .005, decay: .1, sustain: 1, release: .08 }, zones: [],
  }
}

// The rendered file contains only the primary trim, at its new duration.
// Keep its tuning reference so the transposition is audible at the same key.
// Alternate recordings and named slices still belong to the source instrument.
export function renderedInstrument(p, asset, name, slug, id) {
  const { start, end } = p.trimFrames
  const scale = frames => Math.round(frames * asset.frames / (end - start))
  const from = Math.min(asset.frames - 1, scale(p.loopFrames.start - start))
  const to = Math.max(from + 1, scale(p.loopFrames.end - start))
  return {
    ...newInstrument(asset, name, slug, p.rootHz, id),
    mode:p.mode, fineCents:p.fineCents, reverse:p.reverse, normalize:p.normalize, adsr:{ ...p.adsr },
    ...(p.keepDuration && { keepDuration:true }),
    fadeInFrames:scale(p.fadeInFrames), fadeOutFrames:scale(p.fadeOutFrames),
    loopFrames:{ start:from, end:to },
    crossfadeFrames:Math.min(scale(p.crossfadeFrames), Math.floor((to - from) / 2)),
  }
}

// Pads are independent one-shot selectors. Keep their source coordinates
// and names stable even if the main voice is trimmed or renamed later.
export function sampleSounds(instruments = []) {
  return instruments.flatMap(p => [p, ...(p.zones ?? []).map((zone, i) => {
    const length = zone.trimFrames.end - zone.trimFrames.start
    return {
      ...p, ...zone, zones: [], keymap: undefined, steps: undefined,
      name: p.name + ' · Pad ' + (i + 1), mode: 'one-shot',
      fineCents: p.fineCents + (zone.padFx?.semitones ?? 0) * 100,
      reverse: p.reverse !== Boolean(zone.padFx?.reverse),
      fadeInFrames: Math.min(p.fadeInFrames, length), fadeOutFrames: Math.min(p.fadeOutFrames, length),
    }
  })])
}

export function uniqueSlug(raw, sounds) {
  let slug = raw
  for (let n = 2; supportsSound(slug, sounds); n++)
    slug = raw.slice(0, 63 - String(n).length) + '_' + n
  return slug
}

export function sliceZones(instrument, count, others) {
  const { start, end } = instrument.trimFrames
  const point = i => start + Math.floor((end - start) * i / count)
  const used = [...others]
  return Array.from({ length: count }, (_, i) => {
    const raw = instrument.slug.slice(0, 60) + '_' + (i + 1)
    const slug = instrument.zones[i]?.slug ?? uniqueSlug(raw, used)
    used.push({ slug })
    return { slug, assetId: instrument.assetId, trimFrames: { start: point(i), end: point(i + 1) } }
  })
}
