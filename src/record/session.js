import { colors, unique } from '../project.js'
import { recordingTempoMap, takeEdits } from './comp.js'
import { applyBatch } from '../studio/edits.js'
import { checkBundleLimits } from '../studio/bundle.js'
import { secondsAt } from '../studio/time.js'
import { gridFor } from '../studio/conductor.js'

// Each channel of a captured Live performance carries its tempo history.
// Rebase one agreed clock onto the raw WAV, including any latency trim.
// If unrelated performances overlap, use the arrangement's own beat grid.
export function takeTempoMap(song, take) {
  if (take.tempoMap) return take.tempoMap
  const mapped = recordingTempoMap(song, take)
  if (mapped) return mapped
  const { start, bpm, offsetFrames = 0, sampleRate, frames } = take
  const end = frames / sampleRate
  const delay = offsetFrames / sampleRate
  const normal = bpm / 240
  let agreed
  for (const clip of song.clips) {
    if (!clip.performance || clip.muted || clip.start > start || start >= clip.start + clip.length) continue
    const offset = secondsAt(start - (clip.clock === 'song' ? 0 : clip.start) + clip.offset, bpm) - delay
    const limit = Math.min(clip.performance.seconds - offset, secondsAt(clip.start + clip.length - start, bpm) + delay)
    if (limit <= 0) continue
    const changes = [{ seconds: 0, cycle: 0, cps: normal }]
    function change(seconds, cps) {
      const prev = changes.at(-1)
      if (prev.cps === cps || seconds >= end) return
      if (seconds <= prev.seconds) prev.cps = cps
      else changes.push({ seconds, cps, cycle: prev.cycle + (seconds - prev.seconds) * prev.cps })
    }
    for (const point of clip.performance.tempoHistory) {
      if (point.seconds - offset >= limit) break
      change(point.seconds - offset, point.cps)
    }
    change(limit, normal)
    if (changes.length > 65536 || (agreed && (changes.length !== agreed.length ||
      changes.some((p, i) => p.seconds !== agreed[i].seconds || p.cps !== agreed[i].cps)))) return
    agreed = changes
  }
  return agreed
}

// One pass (including a split stereo pair) is one undo step. A pair of
// identical channels shares its WAV but still has two editable placements.
export function recordEdits(song, captures, overdub) {
  const tracks = [...song.tracks]
  const assets = new Set(song.assets.map(asset => asset.id))
  const edits = [], media = [], clips = []
  const add = payload => edits.push({ type: 'add', targetId: song.id, payload })
  for (const capture of captures) {
    const { trackId, asset, bytes } = capture
    if (capture.projectId !== song.id || song.takes.some(t => t.id === capture.id))
      throw Error('This recording does not belong to the current project or is already in it.')
    if (!tracks.some(t => t.id === trackId)) {
      const track = {
        id: trackId, name: unique('Audio', tracks), color: colors[(tracks.length + 2) % colors.length],
        volume: .85, muted: false, solo: false, pan: 0, outputId: 'master',
      }
      tracks.push(track)
      add({ track })
    }
    if (!assets.has(asset.id)) {
      assets.add(asset.id)
      add({ asset })
    }
    if (!media.some(item => item.asset.id === asset.id)) media.push({ asset, bytes })
    const result = takeEdits(song, { ...capture, tempoMap: takeTempoMap(song, capture) }, { overdub })
    edits.push(...result.edits)
    clips.push(result.clip)
  }
  const detached = song.sampleLocks?.detached
  if (detached?.some(id => media.some(item => item.asset.id === id))) {
    edits.push({ type:'sampleLocks', targetId:song.id, payload: {
      ...song.sampleLocks, detached:detached.filter(id => !media.some(item => item.asset.id === id)),
    } })
  }
  checkBundleLimits(applyBatch(song, { projectId: song.id, revision: song.revision, edits }))
  return { edits, media, clips }
}

// Count into the punch using its own tempo and signature, even at bar 1.
// Once recording, follow the ruler including partial bars and new beat units.
export function cue({ context, monitor, bpm, grid = gridFor({ bpm }) }, bars, click, signal, tick = 0) {
  const { numerator } = grid.meter(tick)
  const { beat, subtick } = grid.position(tick)
  const unit = grid.beatTicks(tick)
  const beatSeconds = secondsAt(unit, grid.bpm(tick))
  const count = bars * numerator
  const start = context.currentTime + .15
  const origin = start + count * beatSeconds
  if (!bars && !click) return origin
  // Keep the click downstream of the recorded mix.
  const bus = context.createGain()
  bus.connect(monitor)
  let index = 0
  let next = subtick ? grid.nextBeat(tick) : tick
  function schedule() {
    const now = context.currentTime
    if (click && now > origin) {
      const current = grid.advance(tick, now - origin)
      next = Math.max(next, current - grid.position(current).subtick)
    }
    while (index < count || click) {
      const counting = index < count
      const offset = index + (subtick ? 1 : 0)
      const time = counting ? start + (offset - subtick / unit) * beatSeconds : origin + grid.duration(tick, next)
      if (time > now + .25) break
      if (time >= now) {
        const tone = context.createOscillator()
        const gain = context.createGain()
        const accent = counting ? (beat - 1 + offset) % numerator === 0 : grid.position(next).beat === 1
        tone.frequency.value = accent ? 1320 : 880
        gain.gain.setValueAtTime(.14, time)
        gain.gain.exponentialRampToValueAtTime(.0001, time + .045)
        tone.connect(gain).connect(bus)
        tone.start(time)
        tone.stop(time + .05)
      }
      if (counting) index++
      else next = grid.nextBeat(next)
    }
  }
  schedule()
  const timer = setInterval(schedule, 80)
  signal.addEventListener('abort', () => {
    clearInterval(timer)
    bus.disconnect()
  }, { once: true })
  return origin
}
