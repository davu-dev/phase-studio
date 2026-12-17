import { baseName, mixLevel, mixTracks, unique } from '../project.js'
import { ticksPerBeat, ticksAt } from '../studio/time.js'
import { knobValues } from '../studio/references.js'

const grid = ticksPerBeat / 4
const point = (tick, value) => ({ tick, value, curve: 'hold' })

// The host supplies a detached copy of the first accepted song with fresh
// IDs and empty arrangement. Sessions keep the same ordered tracks/patches.
// Changes are audio-clock snapshots, never editor drafts or pending updates.
export function recordPerformance({ start, end, base, bpm = base.bpm, newId, played }, changes) {
  const first = changes[0]?.song
  if (!first || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start)
    throw Error('Start a performance and let it play first.')
  if (first.profile === 'strudel' && played) return playedClips({base,bpm,newId,played},changes)
  const edits = [], names = [...base.patterns], lanes = new Map(), playing = new Map()
  // Copied revisions can reorder competing tempo declarations. Keep the
  // resolved Live tempo in the transport without rewriting any source.
  edits.push({ type: 'tempo', targetId: base.id, payload: { bpm, tempoSource: 'transport' } })
  const add = payload => edits.push({ type: 'add', targetId: base.id, payload })
  const sources = new Map(first.patterns.map((p, i) => [p.id, { p, id: base.patterns[i].id }]))
  const level = new Map()
  function move(targetId, parameter, tick, value) {
    const key = JSON.stringify([targetId, parameter])
    if (!lanes.has(key)) lanes.set(key, { targetId, parameter, points: [] })
    const { points } = lanes.get(key)
    if (points.at(-1)?.tick === tick) points.pop()
    if (points.at(-1)?.value !== value) points.push(point(tick, value))
  }
  function close(trackId, tick) {
    const clip = playing.get(trackId)
    if (!clip) return
    playing.delete(trackId)
    if (tick > clip.start) add({ clip: { ...clip, length: tick - clip.start } })
  }
  let session = first
  for (const { tick, song, tracks } of changes) {
    if (tick >= end) break
    const local = Math.max(0, tick - start)
    // Revisions already landed on the audio clock. Snap only mixer
    // changes, on the Live grid before shifting to the take's origin.
    const at = song ? local : Math.max(0, Math.min(end, Math.round(tick / grid) * grid) - start)
    if (song) {
      session = song
      song.patches.forEach((patch, i) => {
        for (const [key, value] of Object.entries(knobValues(patch))) move(base.patches[i].id, key, local, value)
      })
    }
    const channels = mixTracks({ ...session, tracks })
    for (const p of session.patterns) {
      const i = first.tracks.findIndex(t => t.id === p.homeTrackId)
      const track = tracks.find(t => t.id === p.homeTrackId)
      const target = base.tracks[i]
      const audible = mixLevel(track, channels) > 0 && (p.kind === 'code' ? !!p.source.trim() : p.phrase.events.length > 0)
      move(target.id, 'volume', local, track.volume)
      if (audible && !level.has(target.id)) level.set(target.id, track.volume)
      let source = sources.get(p.id)
      if (song && (p.kind !== source.p.kind || p.source !== source.p.source ||
          JSON.stringify(p.phrase) !== JSON.stringify(source.p.phrase))) {
        // Strudel evaluates the entire set in one scope. Appending a revision
        // could replace labels or redeclare a helper used by earlier clips.
        if (first.profile === 'strudel')
          throw Error('Strudel takes with pattern revisions need separate scopes. Choose Convert played events to keep the played notes.')
        const name = unique(baseName(p.name).slice(0, 42) + ' r' + song.revision + '.strudel', names, true)
        const revision = { ...p, name, id: newId(), homeTrackId: newId() }
        names.push(revision)
        add({ pattern: revision, track: { ...target, id: revision.homeTrackId, name, muted: true, solo: false } })
        source = { p, id: revision.id }
        sources.set(p.id, source)
      }
      if (audible && playing.get(target.id)?.patternId === source.id) continue
      close(target.id, at)
      if (audible && at < end - start)
        playing.set(target.id, { id: newId(), trackId: target.id, patternId: source.id,
          start: at, offset: start + at, muted: false, clock: 'local' })
    }
  }
  for (const track of base.tracks) {
    close(track.id, end - start)
    const volume = level.get(track.id)
    edits.push({ type: 'mix', targetId: track.id, payload: { muted: !volume, solo: false, volume: volume ?? track.volume } })
  }
  for (const lane of lanes.values())
    if (lane.points.length > 1) add({ lane: { ...lane, id: newId() } })
  return edits
}

function playedClips({base,bpm,newId,played},changes) {
  if (played.overflow) throw Error('Capture exceeded 65,536 played events. Record a shorter take.')
  const edits = [{type:'tempo',targetId:base.id,payload:{bpm,tempoSource:'transport'}}]
  // Live solo levels are already in the recorded mix. An unused channel
  // (including one only present in Arrange) must not override that mix.
  for (const track of base.tracks)
    if (track.solo) edits.push({type:'mix',targetId:track.id,payload:{solo:false}})
  const first = changes[0].song
  for (const [index,pattern] of first.patterns.entries()) {
    const events = played.events.filter(e=>e.fileId===pattern.id).map(({fileId,...e})=>e)
    const mix = [], revisions = []
    let previous = pattern.source
    for (const {seconds,song,tracks} of changes) {
      if (seconds >= played.seconds) break
      const track = tracks.find(t=>t.id===pattern.homeTrackId)
      const volume = mixLevel(track,mixTracks({...first,tracks}))
      if (volume !== mix.at(-1)?.volume) mix.push({seconds,volume})
      if (song) {
        const source = song.patterns[index].source
        revisions.push({seconds,revision:song.revision,...(source!=null && source!==previous && {source})})
        previous = source
      }
    }
    if (!events.length && revisions.every(row=>row.source==null)) continue
    const {tempoHistory,inputs,seconds} = played
    const performance = {version:1,seconds,tempoHistory,inputs,mix,events,revisions}
    const target = base.patterns[index]
    edits.push({type:'mix',targetId:target.homeTrackId,payload:{volume:1,muted:false}})
    edits.push({type:'add',targetId:base.id,payload:{clip:{
      id:newId(),trackId:target.homeTrackId,patternId:target.id,clock:'local',
      start:0,length:Math.ceil(ticksAt(seconds,bpm)),offset:0,muted:false,performance,
    }}})
  }
  return edits
}
