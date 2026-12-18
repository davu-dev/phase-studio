import { sampleContext, sampleControls } from './sample.js'
import { sampleKey } from '../strudel/sampleRegistry.js'
import { minimumSampleRelease, planSample } from '../strudel/samplePlayback.js'
import { mixLevel, mixTracks } from '../project.js'
import { playedValue } from './capture.js'
import { compileScore } from '../studio/score.js'
import { checkCodeLimits, runsPatterns } from '../studio/song.js'
import { secondsAt, ticksAt, ticksPerCycle } from '../studio/time.js'
import { gridFor } from '../studio/conductor.js'
import { renderPlan, scheduleWindow } from '../studio/transport.js'
import { resolveVoice, supportsSound } from '../synthVoices.js'
import { drumLengths } from '../synthDrums.js'
import { patternCode, phraseKind, pitch, readPhrase } from './code.js'

// Read data only. Neither original JS nor a substring of it is evaluated.
// The last literal tempo wins across the whole Strudel set. Unplaced
// helpers can change the clock without adding notes to the arrangement.
function portableSources(song, referenced) {
  let bpm = song.bpm
  const context = sampleContext(song)
  const patterns = new Map(), reasons = new Map()
  if (!runsPatterns(song)) return { patterns, reasons, bpm }
  for (const p of song.patterns) {
    if (p.kind !== 'code') {
      if (referenced.has(p.id)) patterns.set(p.id, p)
      continue
    }
    const tempo = p.source.match(/^\s*setcp([ms])\(\s*((?:0|[1-9]\d*)(?:\.\d+)?)\s*(\/\s*4)?\s*\)\s*(?:;|\n)/)
    if (tempo && song.tempoSource !== 'transport') bpm = +tempo[2] * (tempo[1] === 's' ? 240 : 4) / (tempo[3] ? 4 : 1)
    if (!referenced.has(p.id)) continue
    const parsed = readPhrase(p.source.slice(tempo?.[0].length ?? 0), song.patches, song, context)
    if (!parsed.ok) reasons.set(p.id, parsed.reason)
    else patterns.set(p.id, { id: p.id, name: p.name, homeTrackId: p.homeTrackId,
      kind: phraseKind(parsed.phrase), phrase: parsed.phrase })
  }
  return { patterns, reasons, bpm }
}

function checkRange({ start, end }, bpm) {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start)
    throw Error('Choose a positive range in whole ticks.')
  if (!Number.isFinite(bpm) || bpm <= 0) throw Error('Use a positive tempo.')
  if (secondsAt(end - start, bpm) > 600) throw Error('Choose up to 10 minutes of music.')
}

async function traversal(song, range, context) {
  const score = await compileScore(song, undefined, context && {registry:context.registry})
  const plan = renderPlan(song, score.bpm, range)
  const result = []
  for (let offset = 0; offset < plan.length; offset += ticksPerCycle) {
    const [window] = plan.windows(offset, offset + ticksPerCycle)
    result.push(...scheduleWindow(plan, window, score.events(window.range, window.resume)))
    if (result.length > 8192) throw Error('Select a shorter section with up to 8192 events.')
  }
  return result
}

// Selectors and scalar controls are the only data interpolated into JS.
// A unit of 1/840 tick represents all subdivisions from 1–8 drum strikes.
function musicalEvent({ tick, durationTicks, value, sample, elapsed, gateLimit }, { start, end }, played, context, bpm, verify = false) {
  const hit = context.selected(value,sample)
  if (hit && elapsed) throw Error('Resumed samples require their original entry position.')
  if (hit && !hit.assetId) throw Error('Unpinned sample. Play and pin the selected variant first.')
  if (hit?.entry?.zones.some(z=>z.urls.some(url=>url.startsWith('folder:'))))
    throw Error('Local sample folders require a project backup.')
  const s = value.s ?? value.sound ?? 'triangle'
  const note = value.note == null ? undefined : pitch(value.note)
  const gain = (value.gain ?? 1) * (value.velocity ?? 1)
  if (typeof s !== 'string' || !/^[a-z_][a-z0-9_]{0,95}$/.test(s) || !Number.isFinite(gain) ||
      (note != null && !Number.isFinite(note)) || (!hit && 'n' in value) || 'freq' in value ||
      Object.values(value).includes(null)) throw Error('Unsupported sound, pitch or gain.')
  const quantize = v => played ? Math.round(v) : Math.round(v * 840) / 840
  const at = quantize(tick - start)
  const until = quantize(Math.min(end, tick + durationTicks) - start)
  if (!(at >= 0 && until > at && until <= end - start)) throw Error('Unsupported gate or timing.')
  if (hit) {
    // A short timeCat step alone will not stop a one-shot. Plan the
    // unbounded Live voice, including EOF and release, for both passes.
    const plan = planSample({value,sample:hit,duration:secondsAt(durationTicks,bpm)})
    if (!plan) throw Error('Silent sample. Check the speed and playback window.')
    const limit = verify ? Infinity : Math.min(gateLimit ?? Infinity, secondsAt(end - tick,bpm))
    const remaining = Math.min(limit,plan.remaining)
    const result = {at,until,s,note,gain,assetId:hit.assetId,rootHz:hit.rootHz,index:hit.index,remaining}
    let settings = value
    if (plan.remaining > limit + 1e-9) {
      // Retain an existing release onset if possible. A hard placement
      // boundary otherwise needs the sampler's shortest release (10 ms).
      const release = Math.max(minimumSampleRelease,limit-plan.gate)
      result.until = Math.round((at + ticksAt(limit-release,bpm))*840)/840
      if (result.until <= at) throw Error('Sample cutoff on “'+s+'” is too short for the 10 ms release.')
      settings = {...value,clip:1,release}
    }
    const {version,...controls} = sampleControls(settings,true)
    if (note != null && hit.local && context.local.get(s)?.keymap?.length) {
      result.gain = value.gain ?? .8
      controls.velocity = value.velocity ?? 1
    }
    return {...result,controls}
  }
  return { at, until, s, note, gain, clipped: value.clip === 1 }
}

// A drum can ring past its step. Live has no placement boundary, so
// encode an explicit gate only when the boundary cuts the natural tail.
function portableEvent(event, range, bpm, patches, played, context) {
  const result = musicalEvent(event, range, played, context, bpm)
  if (result.controls) return result
  const { s, at } = result
  const drum = resolveVoice(event.value, s, patches.some(p => p.slug === s))?.drum
  if (!drum) return result
  const limit = Math.min(event.gateLimit ?? Infinity, secondsAt(range.end - event.tick, bpm))
  if (limit >= drumLengths[drum]) return result
  const until = Math.round(event.tick - range.start + ticksAt(limit, bpm))
  if (secondsAt(until - at, bpm) < 0.001)
    throw Error('Drum cutoff on “' + s + '” is shorter than the 1 ms minimum gate.')
  return { ...result, until, clipped: true }
}

// Use single-quoted strings. Double quotes enter Strudel mini-notation.
// Only normalized selectors and validated control names become code.
const literal = v => typeof v === 'number' ? String(v) : "'" +
  v.replaceAll('\\','\\\\').replaceAll("'","\\'").replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029')+"'"

function setup(entries) {
  if (!entries.size) return ''
  const maps = []
  for (const [name,entry] of entries) {
    const variants = z=>'['+z.urls.map(literal).join(', ')+']'
    const zones = entry.zones
    const value = zones[0].note==null ? variants(zones[0])
      : '{'+zones.map(z=>literal(z.note)+': '+variants(z)).join(', ')+'}'
    maps.push('  '+literal(name)+': '+value)
  }
  return 'samples({\n'+maps.join(',\n')+'\n})\n'
}

function expression(events, length, bpm) {
  const lines = ['setcpm(' + bpm + '/4)', '']
  const parts = []
  // Keep stack order at equal onsets. Pad both sides so every voice repeats
  // at the same period even when a selection begins or ends in silence.
  for (const { at, until, s, note, gain, clipped, controls } of events) {
    const unit = Number.isInteger(at) && Number.isInteger(until) ? 1 : 840
    const weight = n => Math.round(n * unit)
    const value = (note == null ? '' : 'note: ' + note + ', ') + "s: '" + s + "', gain: " + gain +
      (clipped ? ', clip: 1' : '') + Object.entries(controls ?? {}).map(([k,v])=>', '+k+': '+literal(v)).join('')
    const lane = []
    if (at) lane.push('[' + weight(at) + ', silence]')
    lane.push('[' + weight(until - at) + ', pure({' + value + '})]')
    if (until < length) lane.push('[' + weight(length - until) + ', silence]')
    const name = 'part' + (parts.length + 1)
    lines.push('const ' + name + ' = timeCat(' + lane.join(', ') + ')')
    parts.push(name)
  }
  lines.push('', 'stack(\n  ' + parts.join(',\n  ') + '\n).slow(' + length + '/' + ticksPerCycle + ')')
  return lines.join('\n') + '\n'
}

async function finish(report, source, range, patches = [], played = false, song) {
  const context = sampleContext(song)
  const { bpm } = report
  const length = range.end - range.start
  const events = []
  for (const e of source) {
    try {
      const event = played ? { ...e, value: playedValue(e.value, patches, e.sample, context) } : e
      events.push(portableEvent(event, range, bpm, patches, played, context))
    } catch (error) {
      report.omissions.push({ clipId: e.clipId, fileId: e.fileId, reason: error.message })
    }
  }
  const dependencies = new Set()
  const entries = new Map()
  for (const { s, controls } of events) {
    const name = sampleKey(s,controls?.bank)
    const entry = context.registry.get(name)
    if (entry) entries.set(name,entry)
    if (entry || !supportsSound(s) || patches.some(p => p.slug === s)) dependencies.add(name)
  }
  report.dependencies = [...dependencies]
  report.count = events.length
  report.code = ''
  if (!events.length) return report
  const code = expression(events, length, bpm)
  checkCodeLimits([code])
  const output = { start: 0, end: length }
  const score = { mode: 'live', bpm, patterns: [{ id: 'music', name: 'Composition', kind: 'code', source: code }] }
  const verified = (await traversal(score, output, context)).map((e,i) => {
    const copy = musicalEvent(e, output, false, context, bpm, true)
    const expected = events[i]?.remaining
    if (expected!=null && Math.abs(copy.remaining - expected) <= secondsAt(played ? 1 : 1/840,bpm))
      copy.remaining = expected
    return copy
  })
  if (JSON.stringify(verified) !== JSON.stringify(events))
    throw Error('Cannot preserve this timing. Try a shorter selection or convert played events.')
  report.code = setup(entries) + code
  checkCodeLimits([report.code])
  return report
}

// Portable Strudel code carries one tempo. Reject a changing range instead
// of certifying code that would replay at the wrong speed.
function rangeTempo(song, range) {
  if (song?.mode !== 'arrange' || !song.tempoMap?.length) return
  if (song.tempoMap.some(p=>p.tick>range.start && p.tick<range.end))
    throw Error('Choose a single-tempo range for composition code. MIDI and audio export follow the full tempo map.')
  return gridFor(song).bpm(range.start)
}

export async function exportScore(song, range) {
  const tempo = rangeTempo(song,range)
  if (tempo) song = {...song,bpm:tempo,tempoSource:'transport'}
  const live = song.mode === 'live'
  const candidates = live ? song.patterns.map(p => ({
    patternId: p.id, trackId: p.homeTrackId, start: 0, length: range.end, offset: 0,
  })) : song.clips
  const { patterns, reasons, bpm } = portableSources(song, new Set(candidates.map(c => c.patternId)))
  checkRange(range, bpm)
  const context = sampleContext(song)
  const files = song.patterns.map(p => ({ name: p.name, code: patternCode(p, context.local) }))
  const channels = mixTracks(song)
  const tracks = new Map(channels.map(t => [t.id, t]))
  const clips = [], omissions = []
  for (const c of candidates) {
    if (c.start >= range.end || c.start + c.length <= range.start) continue
    const track = tracks.get(c.trackId)
    const reason = c.performance?.events.some(e=>e.csound) ? 'Captured Csound score needs the project or an audio render.' :
      c.performance ? 'Timed performance requires audio export or the project backup.' :
      c.assetId ? 'Recorded audio needs the project and media.' :
      c.muted || (track && mixLevel(track,channels) === 0) ? 'Muted or silent destination.' :
      reasons.get(c.patternId)
    if (reason) omissions.push({ clipId: c.id, fileId: c.patternId, reason })
    else clips.push(c)
  }
  const active = new Set(clips.map(c => c.patternId))
  const supported = [...patterns.values()].filter(p => active.has(p.id))
  const input = { mode: song.mode, bpm, clips, patterns: supported, patches: song.patches,
    instruments:song.instruments,assets:song.assets }
  const events = supported.length ? await traversal(input, range, context) : []
  return finish({ bpm, files, omissions, computed: reasons.size > 0 }, events, range, song.patches, false, song)
}

// Explicit conversion, using one already played pass of a single generation.
export async function exportPlayed(trace, range, song) {
  const bpm = rangeTempo(song,range) ?? trace.bpm
  checkRange(range,bpm)
  const events = trace.events.filter(e => e.pass === range.pass && e.tick >= range.start && e.tick < range.end)
  return finish({ bpm, files: [], omissions: [] }, events, range, trace.patches, true, song)
}
