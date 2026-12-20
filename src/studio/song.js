import { patternCode } from '../visual/code.js'
import { runtimePin as currentPin } from '../strudel/profile.js'
import { resolveSong } from './references.js'

export const maxCodeBytes = 4_000_000
export const maxCodeFiles = 256
// A one-byte control character can expand to six bytes in JSON. Leave
// room for the rest of the project even at that worst-case expansion.
export const maxBackupBytes = 32_000_000

export function checkCodeLimits(sources) {
  if (sources.length > maxCodeFiles) throw Error('A project can import up to 256 code files in total.')
  const encoder = new TextEncoder()
  let bytes = 0
  for (const source of sources) {
    if (typeof source !== 'string') throw Error('Invalid file in project.')
    bytes += encoder.encode(source).byteLength
    if (bytes > maxCodeBytes) throw Error('A project can import up to 4 MB of code in total.')
  }
}

export function checkBackupLimits(song) {
  const samplers = new Map(song.instruments?.map(p => [p.slug, p]))
  checkCodeLimits([...song.patterns.map(p => patternCode(p, samplers)), ...song.clips.flatMap(c =>
    c.performance?.revisions.flatMap(r=>r.source == null ? [] : [r.source]) ?? [])])
  const json = JSON.stringify({ type: 'phase-project', version: 2, project: song })
  const bytes = new TextEncoder().encode(json)
  if (bytes.byteLength > maxBackupBytes)
    throw Error('Project backups can contain up to 32 MB of JSON.')
  return bytes
}

function migrateProject(project, newId) {
  if (project.version !== undefined && project.version !== 1) throw Error('Unsupported project version.')
  const tracks = project.files.map(({ name, color, muted, solo, volume }) => ({
    id: newId(), name, color, muted, solo, volume, pan: 0, outputId: 'master',
  }))
  const patterns = project.files.map(({ id, name, code }, i) => ({
    id, name, kind: 'code', source: code, homeTrackId: tracks[i].id,
  }))
  const { files, ...metadata } = project
  return resolveSong({
    ...metadata, version: 2, revision: 0, mode: 'live', tracks, patterns, buses: [],
    master: { id: 'master' }, clips: [], assets: [], instruments: [], markers: [],
    lanes: [], takes: [], loop: null,
  })
}

export function upgradeStudio(raw, newId) {
  if (![undefined, 1, 2].includes(raw?.version)) throw Error('Unsupported studio version.')
  if (!Array.isArray(raw?.projects) || !raw.projects.some(p => p.id === raw.current))
    throw Error('Invalid current project.')
  if (new Set(raw.projects.map(p => p.id)).size !== raw.projects.length) throw Error('Duplicate project ID.')
  const projects = raw.projects.map(p => raw.version === 2 ? resolveSong(p) : migrateProject(p, newId))
  return { ...raw, version: 2, projects }
}

export function copySong(song, newId) {
  if (typeof newId !== 'function') throw Error('Copy requires an ID generator.')
  const copy = resolveSong(song, newId)
  copy.revision = 0
  return copy
}

export function liveFiles(song) {
  const tracks = new Map(song.tracks.map(track => [track.id, track]))
  const samplers = new Map(song.instruments?.map(p => [p.slug, p]))
  return song.patterns.map(p => {
    const { muted, solo, volume, color } = tracks.get(p.homeTrackId)
    return { id: p.id, name: p.name, code: patternCode(p, samplers), ...(p.cursor && { cursor:p.cursor }), ...(p.kind !== 'code' && { kind: p.kind }), muted, solo, volume, color }
  })
}

// An ordinary placement can depend on any earlier helper in the set.
// Recorded audio and captured performances already contain their own data.
export function runsPatterns(song) {
  return song.mode === 'live' || song.clips.some(c => c.patternId && !c.performance)
}

export function exportProjectV2(song) {
  return { type: 'phase-project', version: 2, project: resolveSong(song) }
}

export function restoreProjectV2(data, newId) {
  if (data?.type !== 'phase-project' || data.version !== 2) throw Error('Unsupported project backup version.')
  const copy = copySong(data.project, newId)
  if (copy.mode === 'live' && !copy.patterns.length)
    throw Error('The Live editor requires a pattern.')
  checkBackupLimits(copy)
  return copy
}

// Only the fields used to compile and query music cross the worker boundary.
// In particular, never clone sample bytes, patches or recording data.
export function scoreInput({ profile, runtimePin, mode, bpm, tempoSource, tempoMap, patterns, clips = [], assets = [], patches = [], instruments = [] }) {
  const source = ({ slug, assetId, trimFrames }) => ({
    slug, assetId, ...(trimFrames && { trimFrames: { start: trimFrames.start, end: trimFrames.end } }),
  })
  const sampled = new Set(instruments.flatMap(p => [
    p.assetId, ...(p.zones ?? []).map(z => z.assetId), ...(p.keymap ?? []).map(z => z.assetId),
  ]))
  return {
    profile: profile ?? 'strudel', runtimePin: runtimePin ?? currentPin, mode, bpm, ...(tempoSource && { tempoSource }),
    ...(mode === 'arrange' && tempoMap?.length && { tempoMap, bpm: tempoMap[0].bpm, tempoSource: 'transport' }),
    patchSlugs: patches.map(p => p.slug),
    patterns: patterns.map(({ id, name, kind, source, phrase, homeTrackId }) => ({
      id, name, kind, homeTrackId, ...(kind === 'code' ? { source } : { phrase }),
    })),
    clips: mode === 'live' ? [] : clips.map(({ id, trackId, patternId, assetId, start, length, offset, clock, muted, region, performance }) => ({
      id, trackId, patternId, assetId, start, length, offset,
      ...(performance && {performance: performance.orchestra ? { ...performance, orchestra: undefined } : performance}),
      ...(assetId && region && { region: {
        version: region.version, loop: region.loop,
        ...('playbackRate' in region && { playbackRate: region.playbackRate }),
        trimFrames: { start: region.trimFrames.start, end: region.trimFrames.end },
        fadeInTicks: region.fadeInTicks, fadeOutTicks: region.fadeOutTicks,
        ...('headTicks' in region && { headTicks: region.headTicks }),
        ...('tailTicks' in region && { tailTicks: region.tailTicks }),
        ...(region.origin && { origin: {
          frame: region.origin.frame, ticks: region.origin.ticks, bpm: region.origin.bpm,
        } }),
      } }),
      clock: clock === 'song' ? 'song' : 'local', muted: Boolean(muted),
    })),
    instruments: instruments.map(p => ({
      ...source(p), mode: p.mode, rootHz: p.rootHz, fineCents: p.fineCents,
      ...(p.keepDuration && { keepDuration:true }),
      ...(p.adsr && { adsr: {release:p.adsr.release} }),
      ...(p.keymap?.length && { keymap: p.keymap.map(({ assetId, rootHz, low, high, minVelocity, maxVelocity }) =>
        ({ assetId, rootHz, low, high, minVelocity, maxVelocity })) }),
      zones: p.zones?.map(zone => ({
        ...source(zone),
        ...(zone.padFx && { fineCents: p.fineCents + (zone.padFx.semitones ?? 0) * 100 }),
      })),
    })),
    assets: assets.filter(a => mode !== 'live' || sampled.has(a.id)).map(({ id, frames, sampleRate }) => ({ id, frames, sampleRate })),
  }
}
