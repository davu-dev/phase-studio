import { mixLevel, mixTracks } from '../project.js'
import { gridFor } from '../studio/conductor.js'
import { ticksPerCycle } from '../studio/time.js'
import { drumNames } from '../synthDrums.js'
import { soundKey } from '../synthVoices.js'
import { programs as gmPrograms } from '../strudel/programs.js'
import { pitch, readPhrase } from '../visual/code.js'
import { sampleContext } from '../visual/sample.js'
import { playedEvents } from '../arrange/played.js'
import { drumKeys } from './import.js'
import { maxNotes, maxTick } from './file.js'

const programs = { electricpiano:4, keys:4, organ:16, pluck:24, bass:33, strings:48, flute:73,
  square:80, pulse:80, saw:81, sawtooth:81, supersaw:81, pad:89, bell:10 }
const melodic = Array.from({ length: 16 }, (_, i) => i + 1).filter(c => c !== 10)
const gm = new Map(gmPrograms.map((name, i) => [name, i]).reverse())

// Static conversion never runs user code, even when a MIDI dialog opens
// automatically. For procedural parts the user can opt into played events.
function sources(song, used, warnings) {
  const context = sampleContext(song)
  const phrases = new Map()
  let bpm = song.bpm
  for (const p of song.patterns) {
    if (p.kind !== 'code') {
      phrases.set(p.id, p.phrase)
      continue
    }
    const tempo = p.source.match(/^\s*setcp([ms])\(\s*((?:0|[1-9]\d*)(?:\.\d+)?)\s*(\/\s*4)?\s*\)\s*(?:;|\n)/)
    if (tempo && song.tempoSource !== 'transport') bpm = +tempo[2] * (tempo[1] === 's' ? 240 : 4) / (tempo[3] ? 4 : 1)
    if (!used.has(p.id) || !p.source.trim()) continue
    const result = readPhrase(p.source.slice(tempo?.[0].length ?? 0), song.patches, song, context)
    if (result.ok) phrases.set(p.id, result.phrase)
    else {
      warnings.add(p.name + ' skipped. ' + result.reason)
      if (song.tempoSource !== 'transport') warnings.add('Only literal tempo settings are read. Code may change the tempo during playback.')
    }
  }
  return { phrases, bpm }
}

function* strikes(phrase, start, end, offset, warnings) {
  if (!phrase.events.length) return
  const step = ticksPerCycle / (phrase.steps ?? 16)
  const first = start - offset % phrase.length
  if (Math.ceil((end - first) / phrase.length) * phrase.events.length > maxNotes * 8)
    throw Error('Too many repeats. Export a shorter range.')
  for (let base = first; base < end; base += phrase.length) {
    for (const { tick, duration, rolls = 1, chance = 1, ...note } of phrase.events) {
      if (!chance) continue
      if (chance < 1) warnings.add('Chance hits are included every time. Choose played events to capture a particular pass.')
      const delay = phrase.swing && tick % (2 * step) === step ?
        Math.min(phrase.length - tick - 1, Math.round(step * phrase.swing)) : 0
      const gate = Math.max(1, duration - delay) / rolls
      for (let i = 0; i < rolls; i++) {
        const on = base + tick + delay + gate * i
        const off = Math.min(end, on + gate)
        if (on >= end || off <= start || (on < start && note.midi == null)) continue
        yield { ...note, tick: Math.max(on, start), off }
      }
    }
  }
}

function clipMap(points, start, end) {
  const initial = points.findLast(point => point.tick <= start)
  return [{ ...initial, tick: 0 }, ...points.filter(p => p.tick > start && p.tick <= end)
    .map(p => ({ ...p, tick: p.tick - start }))]
}

export function exportMidi(song, { cycles = song.loopCycles ?? 8, trace, pass, range } = {}) {
  const live = song.mode === 'live'
  const warnings = new Set(), parts = new Map()
  const channels = mixTracks(song)
  const tracks = new Map(channels.map(t => [t.id, t]))
  const used = new Set(channels.map(t => t.midiChannel).filter(c => melodic.includes(c)))
  let count = 0, checked = 0, next = 0, bpm = song.bpm
  let start = 0, end = 0, grid

  function add(track, { tick, off, midi, sound, velocity = 1 }) {
    if (++checked > maxNotes * 8) throw Error('Too many MIDI events. Export a shorter range.')
    if (!track) {
      warnings.add('Skipped played notes from deleted tracks.')
      return
    }
    const on = Math.max(start, Math.round(tick))
    if (velocity <= 0 || on >= end || off <= start) return
    if (!Number.isFinite(+velocity) || !Number.isFinite(on) || !Number.isFinite(off)) {
      warnings.add('Skipped notes with invalid timing or velocity.')
      return
    }
    const drums = midi == null
    const key = drums ? (Object.hasOwn(drumKeys, sound) ? drumKeys[sound] : drumKeys[drumNames[sound]]) : Math.round(midi)
    if (!Number.isInteger(key) || key < 0 || key > 127) {
      warnings.add(drums ? 'Skipped sounds without a pitch or GM drum key.' : 'Skipped notes outside MIDI 0–127.')
      return
    }
    if (!drums && midi !== key) warnings.add('Fractional pitches were rounded to semitones.')
    if (++count > maxNotes) throw Error('Use up to 32,768 MIDI notes. Try a shorter range.')
    const id = JSON.stringify([track.id, drums])
    if (!parts.has(id)) {
      if (parts.size >= 256) throw Error('Export up to 256 MIDI parts.')
      let channel = 10
      if (!drums) {
        channel = melodic.includes(track.midiChannel) ? track.midiChannel : melodic.find(c => !used.has(c))
        if (channel == null) {
          channel = melodic[next++ % melodic.length]
          warnings.add('More than 15 melodic parts share MIDI channels. Some instruments may conflict.')
        }
        used.add(channel)
      }
      const original = track.midiProgram
      const program = Number.isInteger(original) && original >= 0 && original < 128 ? original :
        Object.hasOwn(programs, sound) ? programs[sound] : gm.get(sound) ?? 0
      parts.set(id, { name: track.name.replace(/\.strudel$/i, ''), channel, program, notes: [] })
    }
    parts.get(id).notes.push({ key, tick: on - start, duration: Math.max(1, Math.min(end, Math.round(off)) - on),
      velocity: Math.max(1, Math.min(127, Math.round(velocity * 127))) })
  }

  function played(e, limit) {
    if (e.volume != null) return
    const value = e.value
    const sound = soundKey(value.s ?? value.sound)
    let midi
    try {
      if (value.note != null) midi = pitch(value.note)
      else if (value.freq != null) midi = 69 + 12 * Math.log2(value.freq / 440)
    } catch {
      warnings.add('Skipped unrecognized pitches.')
      return
    }
    add(tracks.get(e.trackId), { tick: e.tick, off: Math.min(limit, e.tick + Math.max(1, e.durationTicks)),
      sound, midi, velocity: value.velocity ?? value.gain ?? .8 })
  }

  if (trace) {
    if (trace.mode !== song.mode || !trace.events.length) throw Error('Play this project first.')
    pass ??= trace.events.at(-1).pass
    start = pass ? trace.loop.start : trace.from
    end = pass === trace.pass ? trace.end : trace.loop.end
    bpm = trace.bpm
    if (trace.truncated) warnings.add('Only the last 8,192 onsets remain in the playback log.')
    if (trace.converted) warnings.add('Played seconds are mapped to a fixed tempo.')
    if (trace.revision !== song.revision) warnings.add('The project has changed since this performance.')
    grid = gridFor(live || trace.converted ? { bpm } : song, bpm)
    for (const event of trace.events) if (event.pass === pass) played(event, end)
  } else {
    if (live) {
      if (!Number.isInteger(cycles) || cycles < 1 || cycles > 4096) throw Error('Use 1–4,096 whole cycles.')
      end = cycles * ticksPerCycle
    } else {
      for (const clip of song.clips) end = Math.max(end, clip.start + clip.length)
      if (range) ({ start, end } = range)
    }
    if (end - start > maxTick) throw Error('Export up to 4,096 four-beat cycles.')
    const clips = live ? song.patterns.map(p => ({ patternId: p.id, trackId: p.homeTrackId,
      start: 0, length: end, offset: 0 })) : song.clips.filter(c => c.start < end && c.start + c.length > start)
    const source = sources(song, new Set(clips.filter(c => !c.performance).map(c => c.patternId)), warnings)
    bpm = source.bpm
    grid = gridFor(live ? { bpm } : song, bpm)
    for (const clip of clips) {
      const track = tracks.get(clip.trackId)
      if (clip.muted || !track || !mixLevel(track, channels)) {
        warnings.add('Muted, solo-excluded and silent parts were skipped.')
        continue
      }
      if (clip.assetId) {
        warnings.add('Audio clips cannot be converted to MIDI.')
        continue
      }
      const from = Math.max(start, clip.start), to = Math.min(end, clip.start + clip.length)
      if (clip.performance) {
        for (const event of playedEvents(clip, from, to, true, grid, new Map())) played(event, to)
        continue
      }
      const phrase = source.phrases.get(clip.patternId)
      const offset = clip.offset + from - (clip.clock === 'song' ? 0 : clip.start)
      if (phrase) for (const strike of strikes(phrase, from, to, offset, warnings)) add(track, strike)
    }
  }
  if (!Number.isFinite(bpm) || bpm <= 0) throw Error('Use a positive project tempo.')
  if (end - start > maxTick) throw Error('Export up to 4,096 four-beat cycles.')
  const markers = live ? [] : song.markers.filter(m => m.tick >= start && m.tick <= end)
    .map(m => ({ name: m.name, tick: m.tick - start }))
  return { length: end - start, count, parts: [...parts.values()], warnings: [...warnings], markers,
    tempoMap: clipMap(grid.tempoMap, start, end), meterMap: clipMap(grid.meterMap, start, end) }
}
