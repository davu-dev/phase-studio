import { regionSettings } from '../sampler/regions.js'
import { returns } from '../mix/returns.js'
import { fxParameters } from '../mix/automation.js'
import { auxiliaryDefaults, oscillatorFields, oscillatorKeys } from '../synthPatches.js'
import { editCsoundNote } from '../arrange/csoundNotes.js'
import { checkName, checkPerformanceLane, checkPatch, checkPattern, checkMaster, checkStrip, checkTempo, checkTrack, stripRanges, validateSong } from './references.js'

const stripFields = [...Object.keys(stripRanges),'muted','compressFirst','vocal']
const mixFields = [...stripFields, 'deviceState', 'solo', 'reverbSend', 'delaySend', 'duckFrom', 'duckDepth', 'busFrom','duckMode']
const controls = [
  ...oscillatorFields, ...Object.keys(auxiliaryDefaults), 'design', 'filter', 'cutoff', 'resonance', 'envAmount', 'attack', 'decay', 'sustain',
  'release', 'lfoShape', 'lfoRate', 'lfoAmount', 'lfoTarget', 'drive', 'delay', 'reverb', 'width', 'volume',
]

function fields(payload, allowed, required = []) {
  if (!payload || Object.getPrototypeOf(payload) !== Object.prototype ||
      !Object.keys(payload).length || Object.keys(payload).some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(payload, key))) throw Error('Invalid edit payload.')
}

function checkOscillators(payload) {
  for (const key of oscillatorFields) {
    if (Object.hasOwn(payload, key)) fields(payload[key], oscillatorKeys)
  }
}

function add(song, payload) {
  if (payload.instrument) {
    fields(payload, ['instrument'])
    if (payload.instrument.version !== 1) throw Error('Expected a sampler instrument.')
    song.instruments = [...song.instruments, payload.instrument]
    return
  }
  if (payload.asset) {
    fields(payload, ['asset'])
    if (payload.asset.format !== 'wav') throw Error('Expected a WAV asset.')
    song.assets = [...song.assets, payload.asset]
    return
  }
  if (payload.take) {
    fields(payload, ['take'])
    const required = ['id', 'assetId', 'trackId', 'start', 'offsetFrames', 'frames', 'sampleRate']
    fields(payload.take, [...required, 'tempoMap'], required)
    song.takes = [...song.takes, payload.take]
    return
  }
  if (payload.lane) {
    fields(payload, ['lane'])
    checkPerformanceLane(payload.lane, song)
    song.lanes = [...song.lanes, payload.lane]
    return
  }
  if (payload.clip) {
    fields(payload, ['clip'])
    const keys = ['id', 'trackId', 'patternId', 'clock', 'start', 'length', 'offset', 'muted']
    if (payload.clip.assetId != null) {
      const required = ['id', 'trackId', 'assetId', 'start', 'length', 'offset']
      fields(payload.clip, [...required, 'clock', 'muted', 'region', 'takeId'], required)
    } else fields(payload.clip, [...keys,'performance'], keys)
    song.clips = [...song.clips, payload.clip]
    return
  }
  if (payload.marker) {
    fields(payload, ['marker'])
    fields(payload.marker, ['id', 'name', 'tick'], ['id', 'name', 'tick'])
    song.markers = [...song.markers, payload.marker]
    return
  }
  if (payload.patch) {
    fields(payload, ['patch'])
    fields(payload.patch, ['id', 'name', 'slug', ...controls])
    checkOscillators(payload.patch)
    checkPatch(payload.patch)
    if (song.patches.some(p => p.slug === payload.patch.slug)) throw Error('Duplicate patch selector.')
    song.patches = [...song.patches, structuredClone(payload.patch)]
    return
  }
  fields(payload, ['pattern', 'track'], ['track'])
  const { pattern, track } = payload
  fields(track, ['id', 'name', 'color', 'outputId', 'folderId', 'midiChannel', 'midiProgram', ...mixFields])
  checkTrack(track)
  song.tracks = [...song.tracks, track]
  if (!('pattern' in payload)) return
  const content = pattern.kind === 'code' ? ['source', 'cursor','modular'] : ['phrase']
  fields(pattern, ['id', 'name', 'kind', 'homeTrackId', ...content])
  if (pattern.homeTrackId !== track.id) throw Error('Invalid Live pattern.')
  checkPattern(pattern)
  checkName(pattern.name)
  song.patterns = [...song.patterns, pattern]
}

function removeTrack(song, id) {
  song.tracks = song.tracks.filter(t => t.id !== id).map(track => {
    if (track.duckFrom === id) track = { ...track, duckFrom: null }
    if (track.busFrom === id) track = { ...track, busFrom: null }
    return track
  })
  song.lanes = song.lanes.filter(l => l.targetId !== id)
  // A clip moved to a different track is still a valid WAV placement.
  const removed = new Set(song.takes.filter(t => t.trackId === id).map(t => t.id))
  if (removed.size) {
    song.takes = song.takes.filter(t => !removed.has(t.id))
    song.clips = song.clips.map(c => {
      if (!removed.has(c.takeId)) return c
      const { takeId, ...placement } = c
      return placement
    })
  }
}

function remove(song, pattern, patch) {
  if (patch) {
    song.lanes = song.lanes.filter(l => l.targetId !== patch.id)
    song.patches = song.patches.filter(p => p !== patch)
    if (song.sound === patch.id) song.sound = song.patches[0]?.id ?? null
    return
  }
  if (!pattern) throw Error('Invalid remove target.')
  if (song.clips.some(c => c.patternId === pattern.id || c.trackId === pattern.homeTrackId))
    throw Error('Remove or move the arrangement clips using this pattern or track first.')
  song.patterns = song.patterns.filter(p => p !== pattern)
  if (!song.patterns.some(p => p.homeTrackId === pattern.homeTrackId)) {
    removeTrack(song, pattern.homeTrackId)
  }
  song.open = song.open.filter(id => id !== pattern.id)
  if (song.active === pattern.id) song.active = song.open.at(-1) ?? null
}

function apply(song, { type, targetId, payload }) {
  const project = targetId === song.id
  const match = row => row.id === targetId
  const asset = song.assets.find(match)
  const instrument = song.instruments.find(match)
  const track = song.tracks.find(match)
  const clip = song.clips.find(match)
  if (clip && (clip.frozenPrint || clip.beforeFreeze!=null)) throw Error('Restore the track in Mixer before editing its clips.')
  const marker = song.markers.find(match)
  const patch = song.patches.find(match)
  const pattern = song.patterns.find(match)
  function replace(group, next) {
    song[group] = song[group].map(row => match(row) ? next : row)
  }
  switch (type) {
    case 'add':
      if (project) return add(song, structuredClone(payload))
      break
    case 'sampleLocks':
      if (!project) break
      if (payload === null) delete song.sampleLocks
      else song.sampleLocks = structuredClone(payload)
      return
    case 'samplePacks':
      if (!project) break
      song.samplePacks = structuredClone(payload)
      return
    case 'instrument':
      if (!instrument) break
      fields(payload, ['rootHz', 'fineCents', 'assetId', 'mode', 'trimFrames', 'loopFrames', 'crossfadeFrames',
        'fadeInFrames', 'fadeOutFrames', 'normalize', 'reverse', 'adsr', 'zones', 'keymap', 'steps', 'design', 'keepDuration'])
      {
        const updated = { ...instrument, ...structuredClone(payload) }
        if (updated.keepDuration === false) delete updated.keepDuration
        replace('instruments', updated)
      }
      return
    case 'tags':
      if (!asset) break
      fields(payload, ['tags'])
      replace('assets', { ...asset, tags: structuredClone(payload.tags) })
      return
    case 'remove':
      if (payload !== undefined) throw Error('Unexpected remove payload.')
      if (song.scenes?.some(scene => scene.slots.some(slot =>
        slot.clipId === targetId || slot.trackId === targetId || slot.patternId === targetId ||
        (pattern && slot.trackId === pattern.homeTrackId))))
        throw Error('Edit the scene using this source before removing it.')
      if (instrument) {
        song.instruments = song.instruments.filter(p => p !== instrument)
        if (song.sound === instrument.id) song.sound = song.patches[0]?.id ?? song.instruments[0]?.id ?? null
        return
      }
      if (asset) {
        song.takes = song.takes.filter(t => t.assetId !== asset.id)
        song.assets = song.assets.filter(a => a !== asset)
        return
      }
      if (track && !song.patterns.some(p => p.homeTrackId === track.id)) {
        if (song.clips.some(c => c.trackId === track.id)) throw Error('Move or remove this track’s clips first.')
        removeTrack(song, track.id)
        return
      }
      if (clip) return void (song.clips = song.clips.filter(c => c !== clip))
      if (marker) return void (song.markers = song.markers.filter(m => m !== marker))
      return remove(song, pattern, patch)
    case 'mode':
      if (!project) break
      fields(payload, ['mode'])
      song.mode = payload.mode
      return
    case 'folders': {
      if (!project) break
      fields(payload, ['folders', 'assignments'], ['folders'])
      const { folders, assignments = [] } = structuredClone(payload)
      if (!Array.isArray(folders) || !Array.isArray(assignments)) throw Error('Invalid folder edit.')
      const ids = new Set(folders.map(f => f.id))
      const changes = new Map()
      for (const row of assignments) {
        fields(row, ['trackId','folderId'], ['trackId','folderId'])
        if (changes.has(row.trackId) || row.folderId !== null && !ids.has(row.folderId))
          throw Error('Invalid folder membership.')
        changes.set(row.trackId, row.folderId)
      }
      song.tracks = song.tracks.map(track => {
        const assigned = changes.has(track.id)
        const id = assigned ? changes.get(track.id) : track.folderId
        changes.delete(track.id)
        if (id === track.folderId && (id === undefined || ids.has(id))) return track
        const { folderId, ...rest } = track
        return ids.has(id) ? { ...rest, folderId: id } : rest
      })
      if (changes.size) throw Error('Unknown folder track.')
      song.folders = folders
      return
    }
    case 'scenes':
      if (!project) break
      fields(payload, ['scenes'], ['scenes'])
      song.scenes = structuredClone(payload.scenes)
      return
    case 'conductor':
      if (!project) break
      fields(payload, ['tempoMap', 'meterMap'], ['tempoMap', 'meterMap'])
      if (song.clips.some(c => c.frozenPrint) &&
        JSON.stringify(payload.tempoMap) !== JSON.stringify(song.tempoMap ?? []))
        throw Error('Restore frozen tracks in Mixer before changing tempo.')
      for (const key of ['tempoMap', 'meterMap']) {
        if (!Array.isArray(payload[key])) throw Error('Invalid map.')
        if (payload[key].length) song[key] = structuredClone(payload[key])
        else delete song[key]
      }
      return
    case 'loop':
      if (!project) break
      if (payload !== null) fields(payload, ['start', 'end'], ['start', 'end'])
      song.loop = structuredClone(payload)
      return
    case 'strudelFx': {
      if (!track) break
      fields(payload, ['parameter', 'id', 'points'], ['parameter','id','points'])
      const { parameter, points, id } = payload
      if (typeof parameter !== 'string' || !Object.hasOwn(fxParameters, parameter) || !Array.isArray(points))
        throw Error('Choose a Strudel FX lane.')
      const old = song.lanes.find(l => l.targetId === targetId && l.parameter === parameter)
      const lane = { id:old?.id ?? id, targetId, parameter, points:structuredClone(points) }
      if (points.length) checkPerformanceLane(lane, song)
      song.lanes = song.lanes.filter(l => l !== old)
      if (points.length) song.lanes.push(lane)
      return
    }
    case 'csoundNote':
      if (!clip?.performance) break
      fields(payload, ['index', 'instrument', 'frequency', 'duration', 'seconds', 'gain', 'midi'], ['index'])
      return replace('clips', { ...clip, performance: editCsoundNote(clip.performance, payload) })
    case 'renderClip': {
      if (!clip?.patternId) break
      fields(payload, ['assetId'], ['assetId'])
      const recording = song.assets.find(row => row.id === payload.assetId)
      if (!recording) throw Error('Missing clip recording.')
      // Keep scene references and the arrangement selection intact. Other
      // placements continue to read from the editable source pattern.
      const { id, trackId, start, length, muted } = clip
      replace('clips', { id, trackId, start, length, muted, assetId:recording.id,
        offset:0, clock:'local', region:{ ...regionSettings({}, recording), playbackRate:1 } })
      return
    }
    case 'clip':
      if (!clip) break
      if (clip.assetId != null) {
        fields(payload, ['trackId', 'start', 'length', 'offset', 'muted', 'region'])
        const next = { ...clip, ...structuredClone(payload) }
        if ('offset' in payload && !('region' in payload) && clip.region?.origin) {
          next.region = { ...clip.region }
          delete next.region.origin
        }
        replace('clips', next)
      } else {
        fields(payload, ['trackId', 'patternId', 'clock', 'start', 'length', 'offset', 'muted'])
        replace('clips', { ...clip, ...payload })
      }
      return
    case 'marker':
      if (!marker) break
      fields(payload, ['name', 'tick'])
      replace('markers', { ...marker, ...payload })
      return
    case 'rename': {
      const item = project ? song : pattern || patch || instrument || track
      if (!item) break
      fields(payload, ['name'])
      checkName(payload.name)
      if (project) song.name = payload.name
      else replace(pattern ? 'patterns' : patch ? 'patches' : instrument ? 'instruments' : 'tracks', { ...item, name: payload.name })
      return
    }
    case 'phrase': {
      if (!pattern || pattern.kind === 'code') break
      fields(payload, ['phrase', 'kind'], ['phrase'])
      const next = { ...pattern, ...structuredClone(payload) }
      checkPattern(next)
      replace('patterns', next)
      return
    }
    case 'nodeGallery':
      if (!project) break
      fields(payload,['sketches'],['sketches'])
      if (Array.isArray(payload.sketches) && !payload.sketches.length) delete song.nodeGallery
      else song.nodeGallery=structuredClone(payload.sketches)
      return
    case 'nodeGroups':
      if (!project) break
      fields(payload,['groups'],['groups'])
      song.nodeGroups=structuredClone(payload.groups)
      return
    case 'modular': {
      if (pattern?.kind!=='code' || pattern.modular?.printed!==pattern.source)
        throw Error('The source changed. Save the canvas to a new pattern.')
      fields(payload,['nodes','source'],['nodes','source'])
      const {source,nodes}=payload
      const next={...pattern,source,modular:{version:1,nodes:structuredClone(nodes),printed:source}}
      delete next.cursor
      checkPattern(next)
      replace('patterns',next)
      return
    }
    case 'code':
      if (pattern?.kind !== 'code') break
      fields(payload, ['source'])
      if (typeof payload.source !== 'string') throw Error('Invalid code source.')
      replace('patterns', { ...pattern, source: payload.source, ...(pattern.cursor && {
        cursor: { version:1, anchor:Math.min(pattern.cursor.anchor,payload.source.length),
          head:Math.min(pattern.cursor.head,payload.source.length) },
      }) })
      return
    case 'tempo':
      if (!project) break
      fields(payload, ['bpm', 'tempoSource'])
      checkTempo(payload.bpm)
      if ('tempoSource' in payload) song.tempoSource = payload.tempoSource
      song.bpm = payload.bpm
      return
    case 'createGroup': {
      if (!project) break
      fields(payload,['id','name'],['id','name'])
      checkName(payload.name)
      song.buses = [...song.buses,{ ...payload, outputId:'master', volume:1, muted:false }]
      return
    }
    case 'route': {
      if (!track) break
      fields(payload,['outputId'])
      replace('tracks',{...track,outputId:payload.outputId})
      return
    }
    case 'removeGroup': {
      if (!song.buses.some(match)) break
      song.buses = song.buses.filter(b=>!match(b))
      song.tracks = song.tracks.map(t=>t.outputId===targetId ? {...t,outputId:'master'} : t)
      song.lanes = song.lanes.filter(l=>l.targetId!==targetId)
      return
    }
    case 'outputMix': {
      const master = targetId==='master'
      const row = master ? song.master : song.buses.find(match)
      if (!row) break
      fields(payload,master ? [...stripFields, ...returns.map(r=>r.field)] : stripFields)
      const next = {...row,...structuredClone(payload)}
      if (master) {
        checkMaster(next)
        song.master = next
      } else {
        checkStrip(next)
        replace('buses', next)
      }
      return
    }
    case 'freeze': {
      if (!track || song.mode!=='arrange') break
      fields(payload,['assetId','id','length'],['assetId','id','length'])
      if (!song.clips.some(c=>c.trackId===targetId && !c.muted)) throw Error('Choose a track with audible clips.')
      if (song.clips.some(c=>c.trackId===targetId && (c.frozenPrint || c.beforeFreeze!=null)))
        throw Error('Restore this track before freezing it again.')
      song.clips = song.clips.map(c=>c.trackId===targetId ? {...c, beforeFreeze:!!c.muted, muted:true} : c)
      song.clips.push({...payload,trackId:targetId,start:0,offset:0,muted:false,frozenPrint:true})
      return
    }
    case 'thaw': {
      if (!track) break
      song.clips = song.clips.filter(c=>c.trackId!==targetId || !c.frozenPrint).map(c=>{
        if (c.trackId!==targetId || c.beforeFreeze==null) return c
        const {beforeFreeze,...original}=c
        return {...original,muted:beforeFreeze}
      })
      return
    }
    case 'mix': {
      if (!track) break
      fields(payload, mixFields)
      const next = { ...track, ...payload }
      // A mixer or routing edit can also reactivate a bypassed device.
      // Clear just that saved state, leaving the previous snapshot intact.
      if (track.deviceState && !Object.hasOwn(payload,'deviceState')) {
        next.deviceState = Object.fromEntries(Object.entries(track.deviceState).filter(([key]) => !next[key]))
      }
      checkTrack(next)
      if (next.deviceState) {
        if (!Object.keys(next.deviceState).length) delete next.deviceState
        else if (payload.deviceState) next.deviceState = { ...next.deviceState }
      }
      replace('tracks', next)
      return
    }
    case 'patch': {
      if (!patch) break
      fields(payload, controls)
      checkOscillators(payload)
      const next = { ...patch, ...payload }
      for (const key of oscillatorFields) {
        if (!Object.hasOwn(payload, key)) continue
        const osc = next[key] = { ...patch[key], ...payload[key] }
        // Null is an edit command to return to width-controlled stereo.
        // The stored patch uses the same shape as the original two-oscillator patches.
        if (osc.voices === null) delete osc.voices
        if (payload[key].frames) osc.frames = structuredClone(osc.frames)
      }
      if (payload.design) next.design = structuredClone(payload.design)
      checkPatch(next)
      replace('patches', next)
      return
    }
    default:
      throw Error('Unknown edit type.')
  }
  throw Error('Invalid edit target.')
}

export function select(song, selection) {
  if (selection?.cursor) {
    const {cursor, targetId} = selection
    fields(selection,['cursor','targetId'])
    return validateSong({ ...song, patterns:song.patterns.map(p=>p.id === targetId ? {...p,cursor} : p) })
  }
  fields(selection, ['active', 'open', 'sound'])
  return validateSong({ ...song, ...structuredClone(selection) })
}

// Copy changed rows only. Check each edit's values immediately, but wait
// for the whole batch before checking links and the final Live layout.
export function applyBatch(song, { projectId, revision, edits, selection }) {
  if (projectId !== song.id) throw Error('Wrong project.')
  if (revision !== song.revision) throw Error('Stale revision.')
  if (!Array.isArray(edits) || !edits.length) throw Error('Expected edits.')
  const next = { ...song }
  for (const edit of edits) apply(next, edit)
  if (next.mode === 'live' && !next.patterns.length)
    throw Error('Expected a Live pattern.')
  next.revision++
  return selection ? select(next, selection) : validateSong(next)
}
