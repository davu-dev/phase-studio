import { renderSong } from '../engine.js'
import { mixTracks } from '../project.js'
import { checkWavSize } from '../platform/media.js'
import { liveRequirements } from '../strudel/workspace.js'
import { runsPatterns } from '../studio/song.js'
import { checkRange, renderRange, sampleRate } from '../studio/transport.js'

// A pattern is a standalone Live part even when it has no placements in
// Arrange. Keep all source files for shared helpers, labels and tempo.
function scope(song, kind, trackId, patternId) {
  if (kind === 'mix') return { song }
  if (kind === 'delay' || kind === 'reverb') return { song, outputReturn: kind }
  if (kind === 'pattern') {
    const part = song.patterns.find(p => p.id === patternId)
    if (!part) throw Error('Choose a pattern to render.')
    trackId = part.homeTrackId
    song = { ...song, mode: 'live' }
  } else if (kind !== 'track') throw Error('Choose a sound source to render.')

  const tracks = new Map(mixTracks(song).map(t => [t.id, t]))
  if (!tracks.has(trackId)) throw Error('Choose a track available in this mode.')
  const sourceTracks = new Set([trackId])
  for (const id of sourceTracks) {
    const { duckFrom, busFrom } = tracks.get(id)
    for (const source of [duckFrom, busFrom]) if (tracks.has(source)) sourceTracks.add(source)
  }
  if (song.mode === 'arrange')
    song = { ...song, clips: song.clips.filter(clip => sourceTracks.has(clip.trackId)) }
  return { song, outputTrack: trackId, sourceTracks }
}

// Called after the same source review as Export. Offline queries do not
// dispatch MIDI or other device hooks. External audio must already be PCM.
export async function renderSample(project, {
  kind = 'mix', trackId, patternId, range, tailSeconds = 0, readAsset, sampleHost,
  signal = new AbortController().signal, onPlan, onWarning, onProgress,
} = {}) {
  signal.throwIfAborted()
  if (!Number.isFinite(tailSeconds) || tailSeconds < 0 || tailSeconds > 30)
    throw Error('Choose an effect tail between 0 and 30 seconds.')
  const { song, ...target } = scope(project, kind, trackId, patternId)
  range ??= renderRange(song)
  checkRange(range)
  if (onWarning && runsPatterns(song)) {
    for (const note of liveRequirements(song)) onWarning(Error(note))
  }
  const blob = await renderSong(song, {
    ...target, range, tailSeconds, format: 'wav', channels: 2, rate: sampleRate, normalize: false,
    readAsset, sampleHost, signal, onProgress, onWarning,
    onPlan(plan) {
      checkWavSize(44 + plan.frames * plan.channels * 2)
      onPlan?.(plan)
    },
  })
  signal.throwIfAborted()
  const bytes = new Uint8Array(await blob.arrayBuffer())
  signal.throwIfAborted()
  return bytes
}
