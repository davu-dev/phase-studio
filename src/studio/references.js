import { returns } from '../mix/returns.js'
import { checkDesign } from '../workshop/model.js'
import { checkConductor } from './conductor.js'
import { checkCanvas, checkLibrary, checkNodes } from '../modular/graph.js'
import { fxParameters, validateFx } from '../mix/automation.js'
import { checkPlayed } from '../arrange/played.js'
import { checkProfile, runtimePin } from '../strudel/profile.js'
import { sampleContext } from '../visual/sample.js'
import { checkLocks, checkPacks } from '../strudel/sampleRegistry.js'
import { checkRegion } from '../sampler/regions.js'
import { supportsSound } from '../synthVoices.js'
import { checkPhrase } from '../visual/code.js'
import { oscillatorFields, validatePatch } from '../synthPatches.js'

export function cleanName(text) {
  const name = String(text || '').trim()
  if (!name || name.length > 72 || /[\x00-\x1f<>:"/\\|?*]/.test(name) || /^\.+$/.test(name))
    throw Error('Choose a name up to 72 characters without path symbols.')
  return name
}
// Index the complete document first so forward references and shared placements
// are rewritten in one pass over a detached song.
const groups = ['tracks', 'buses', 'patterns', 'clips', 'patches', 'assets', 'instruments', 'markers', 'lanes', 'takes']

function checkId(id) {
  if (typeof id !== 'string' || !id.trim()) throw Error('Invalid document ID.')
}

function position(value, label, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw Error('Invalid ' + label + '.')
}

export function checkName(value) {
  if (typeof value !== 'string' || cleanName(value) !== value) throw Error('Invalid document name.')
}

function bounded(value, lo, hi) {
  return Number.isFinite(value) && value >= lo && value <= hi
}

export function checkPatch(patch) {
  checkName(patch.name)
  // Only validated sampler rows may carry the asset reference that selects
  // the sample editor and preview path.
  if ('assetId' in patch) throw Error('A synth patch cannot carry a sampler asset reference.')
  if (typeof patch.slug !== 'string' || !/^[a-z0-9_]{1,96}$/.test(patch.slug))
    throw Error('Invalid patch selector.')
  // The legacy parser supplies defaults and clamps knobs. A v2 patch already
  // carries resolved controls. Compare them without changing its name or ID.
  const canonical = validatePatch({ ...patch, id: 'validate' })
  for (const [key, value] of Object.entries(canonical)) {
    if (['id', 'name', 'slug', 'design'].includes(key)) continue
    if (oscillatorFields.includes(key)) {
      // validatePatch checks every sample and copies frame arrays without
      // normalizing them. Only the scalar controls can have been clamped.
      for (const [control, setting] of Object.entries(value))
        if (control !== 'frames' && patch[key][control] !== setting) throw Error('Invalid oscillator control: ' + control)
    } else if (patch[key] !== value) throw Error('Invalid patch control: ' + key)
  }
}

// Share the patch schema with the UI. Enumerate numeric controls only,
// including oscillator knobs, never arbitrary imported properties.
export function knobValues(patch) {
  const values = {}
  const canonical = validatePatch({ ...patch, id: 'patch' })
  for (const [key, value] of Object.entries(canonical)) {
    if (typeof value === 'number') values[key] = value
    if (oscillatorFields.includes(key))
      for (const [name, setting] of Object.entries(value))
        if (typeof setting === 'number') values[key + '.' + name] = setting
  }
  return values
}

export function checkPerformanceLane(lane, song) {
  const patch = song.patches.find(p => p.id === lane.targetId)
  const track = song.tracks.find(t => t.id === lane.targetId)
  const { parameter, points } = lane
  if (track && typeof parameter === 'string' && Object.hasOwn(fxParameters, parameter)) {
    if (Object.keys(lane).length !== 4 || song.lanes.some(l => l.id !== lane.id && l.targetId === lane.targetId && l.parameter === parameter))
      throw Error('Use one lane per Strudel effect.')
    return validateFx(parameter, points)
  }
  const valid = patch ? Object.hasOwn(knobValues(patch), parameter) : track && parameter === 'volume'
  if (!valid || typeof parameter !== 'string' || Object.keys(lane).length !== 4 ||
      !Array.isArray(points) || !points.length || points[0]?.tick !== 0)
    throw Error('Invalid performance lane.')
  let last = -1
  for (const p of points) {
    if (!Number.isSafeInteger(p?.tick) || p.tick <= last || !Number.isFinite(p.value) ||
        p.curve !== 'hold' || Object.keys(p).length !== 3) throw Error('Invalid performance point.')
    last = p.tick
    if (patch) {
      const [key, sub] = parameter.split('.')
      const next = { ...patch, [key]: sub ? { ...patch[key], [sub]: p.value } : p.value }
      if (knobValues(next)[parameter] !== p.value) throw Error('Invalid knob setting.')
    } else if (p.value < 0 || p.value > 1) throw Error('Invalid fader value.')
  }
}

export function checkPattern(pattern) {
  if (pattern.kind === 'code') {
    if ('modular' in pattern) checkCanvas(pattern.modular)
    if ('cursor' in pattern) {
      const c = pattern.cursor
      if (!c || c.version !== 1 || Object.keys(c).length !== 3 ||
          [c.anchor,c.head].some(n=>!Number.isInteger(n) || n < 0 || n > pattern.source?.length))
        throw Error('Invalid editor position.')
    }
    if (typeof pattern.source !== 'string' || 'phrase' in pattern) throw Error('Invalid code pattern.')
  } else {
    const keys = ['id', 'name', 'kind', 'homeTrackId', 'phrase', 'instrumentId']
    if (!['notes', 'drums'].includes(pattern.kind) || Object.keys(pattern).some(k => !keys.includes(k)))
      throw Error('Invalid visual pattern.')
    checkPhrase(pattern.phrase, pattern.kind)
  }
}

export function checkWavAsset(asset) {
  const keys = ['id', 'name', 'format', 'frames', 'sampleRate', 'channels', 'tags', 'byteLength', 'derivedFrom']
  checkName(asset.name)
  // A copy is self-contained even if its earlier generation is removed.
  if ('derivedFrom' in asset && (typeof asset.derivedFrom !== 'string' ||
      !/^[a-f0-9]{64}$/.test(asset.derivedFrom) || asset.derivedFrom === asset.id))
    throw Error('Invalid source recording.')
  if (Object.keys(asset).some(k => !keys.includes(k)) || asset.format !== 'wav' ||
      ![1, 2].includes(asset.channels) || !bounded(asset.sampleRate, 8000, 192000) || !asset.frames)
    throw Error('Invalid WAV asset.')
  if ('byteLength' in asset) position(asset.byteLength, 'WAV size', asset.frames * asset.channels * 2 + 44)
  if ('tags' in asset && (!Array.isArray(asset.tags) || asset.tags.length > 16 ||
      asset.tags.some(tag => typeof tag !== 'string' || !tag || tag.length > 32 ||
        tag !== tag.trim() || /[,\x00-\x1f]/.test(tag))))
    throw Error('Use up to 16 tags, 32 characters each.')
}

function checkSampler(p, asset, selector, recording) {
  selector(p.slug)
  // Early v2 backups could carry an unconfigured asset reference.
  if (Object.keys(p).length === 3 && !('version' in p)) return
  checkName(p.name)
  const validShape = (row, keys, optional = []) => row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).length === keys.length + optional.filter(k => Object.hasOwn(row, k)).length &&
    keys.every(k => Object.hasOwn(row, k))
  if (!validShape(p, ['version', 'id', 'name', 'slug', 'assetId', 'trimFrames', 'loopFrames', 'mode', 'rootHz',
      'fineCents', 'crossfadeFrames', 'fadeInFrames', 'fadeOutFrames', 'reverse', 'normalize', 'adsr', 'zones'],
      ['steps', 'keymap', 'design', 'keepDuration']) ||
      p.version !== 1 || !bounded(p.rootHz, 8, 22000) || !bounded(p.fineCents, -100, 100) ||
      ('keepDuration' in p && typeof p.keepDuration !== 'boolean') ||
      !['one-shot', 'sustain'].includes(p.mode) || typeof p.reverse !== 'boolean' || typeof p.normalize !== 'boolean' ||
      !Array.isArray(p.zones) || p.zones.length > 16 ||
      !validShape(p.adsr, ['attack', 'decay', 'sustain', 'release']) ||
      !bounded(p.adsr.sustain, 0, 1) || !['attack', 'decay', 'release'].every(k => bounded(p.adsr[k], 0, 16)))
    throw Error('Invalid sampler settings.')
  if ('design' in p) checkDesign(p.design)
  function range(row, from, to) {
    if (!validShape(row, ['start', 'end']) || row.end > to) throw Error('Invalid sample range.')
    position(row.start, 'sample start', from)
    position(row.end, 'sample end', row.start + 1)
    return row.end - row.start
  }
  const length = range(p.trimFrames, 0, asset.frames)
  const loop = range(p.loopFrames, p.trimFrames.start, p.trimFrames.end)
  for (const value of [p.fadeInFrames, p.fadeOutFrames, p.crossfadeFrames]) position(value, 'fade length')
  if (p.fadeInFrames > length || p.fadeOutFrames > length || p.crossfadeFrames > loop / 2)
    throw Error('Fade exceeds the selected sample range.')
  for (const zone of p.zones) {
    if (!validShape(zone, ['slug', 'trimFrames', 'assetId'], ['padFx']))
      throw Error('Invalid sample zone.')
    selector(zone.slug)
    range(zone.trimFrames, 0, recording(zone).frames)
    if ('padFx' in zone) {
      const fx = zone.padFx
      if (!validShape(fx, ['semitones', 'gain', 'pan', 'lowpass', 'reverse']) ||
          !bounded(fx.semitones, -24, 24) || !bounded(fx.gain, 0, 2) || !bounded(fx.pan, -1, 1) ||
          !bounded(fx.lowpass, 20, 20000) || typeof fx.reverse !== 'boolean')
        throw Error('Invalid pad effects.')
    }
  }
  if ('steps' in p && (!Array.isArray(p.steps) || ![4, 8, 16, 32].includes(p.steps.length) ||
      Array.from(p.steps).some(hit => hit !== null && !p.zones.some(z => z.slug === hit))))
    throw Error('Invalid slice sequence.')
  if ('keymap' in p) {
    if (!Array.isArray(p.keymap) || p.keymap.length > 64) throw Error('Use up to 64 sample zones.')
    for (const zone of p.keymap) {
      if (!validShape(zone, ['assetId', 'rootHz', 'low', 'high', 'minVelocity', 'maxVelocity']) ||
          !bounded(zone.rootHz, 8, 22000) ||
          ![zone.low, zone.high, zone.minVelocity, zone.maxVelocity].every(Number.isInteger) ||
          !bounded(zone.low, 0, zone.high) || zone.high > 127 ||
          !bounded(zone.minVelocity, 1, zone.maxVelocity) || zone.maxVelocity > 127)
        throw Error('Invalid sample key or velocity range.')
      recording(zone)
    }
  }
}

export function checkTrack(track) {
  checkName(track.name)
  if (('midiChannel' in track && (!Number.isInteger(track.midiChannel) || !bounded(track.midiChannel,1,16))) ||
      ('midiProgram' in track && (!Number.isInteger(track.midiProgram) || !bounded(track.midiProgram,0,127))))
    throw Error('Invalid MIDI channel or program.')
  if (!bounded(track.volume, 0, 1) || !bounded(track.pan, -1, 1) ||
      ['reverbSend', 'delaySend', 'duckDepth'].some(k => k in track && !bounded(track[k], 0, 1)) ||
      typeof track.muted !== 'boolean' || typeof track.solo !== 'boolean' || typeof track.color !== 'string')
    throw Error('Invalid track mix.')
  checkStrip(track)
  // Only inactive inserts and sends need state. Null means removed, while
  // a finite nonzero setting is the amount to restore when bypass ends.
  if (Object.hasOwn(track, 'deviceState')) {
    const state = track.deviceState
    if (!state || Object.getPrototypeOf(state) !== Object.prototype)
      throw Error('Invalid track device state.')
    for (const [key, value] of Object.entries(state)) {
      if (!['eqGain','compression','deEss','reverbSend','delaySend'].includes(key) || track[key] ||
          (value !== null && (!value || !bounded(value, ...(stripRanges[key] ?? [0, 1])))))
        throw Error('Invalid track device setting.')
    }
  }
}

export const stripRanges = {
  trim: [-24, 24], width: [0, 2], eqGain: [-18, 18], eqHz: [40, 16000],
  compression: [0, 1], deEss: [0, 1], pan: [-1, 1], volume: [0, 1],
}
export function checkStrip(row) {
  for (const [key, bounds] of Object.entries(stripRanges))
    if (key in row && !bounded(row[key], ...bounds)) throw Error('Invalid mixer setting for ' + key)
  for (const key of ['compressFirst', 'muted', 'vocal'])
    if (key in row && typeof row[key] !== 'boolean') throw Error('Invalid channel switch.')
  if ('duckMode' in row && !['audio','trigger'].includes(row.duckMode)) throw Error('Invalid ducking mode.')
}

export function checkMaster(master) {
  checkStrip(master)
  for (const {field} of returns) {
    if (!(field in master)) continue
    const row=master[field]
    if (!row || Object.getPrototypeOf(row)!==Object.prototype ||
        Object.keys(row).some(k=>!Object.hasOwn(stripRanges,k)&&!['muted','vocal','compressFirst'].includes(k)))
      throw Error('Invalid shared effect return.')
    checkStrip(row)
  }
}

export function checkTempo(bpm) {
  if (!bounded(bpm, 30, 320)) throw Error('Invalid tempo.')
}

export function resolveSong(input, newId) {
  return inspectSong(structuredClone(input), newId)
}

// Edit history shares unchanged rows. Only remap links in a detached copy.
export function validateSong(song) {
  return inspectSong(song)
}

function inspectSong(song, newId) {
  if (song?.version !== 2) throw Error('Unsupported project version.')
  // Older documents and their saved checkpoints have no Strudel pin.
  // Upgrade only their metadata, leaving the source and mix intact.
  if (!('profile' in song) || song.profile === 'phase') {
    if (song.runtimePin !== undefined) throw Error('Unsupported runtime pin.')
    song.profile = 'strudel'
    song.runtimePin = runtimePin
  }
  checkProfile(song.profile, song.runtimePin)
  if ('nodeGallery' in song) {
    if (!Array.isArray(song.nodeGallery) || song.nodeGallery.length > 16)
      throw Error('Keep up to 16 sketches per project.')
    for (const entry of song.nodeGallery) {
      if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length>48 ||
          typeof entry.circuit !== 'boolean' || Object.keys(entry).length!==3 || !checkNodes(entry.nodes).size)
        throw Error('Invalid gallery sketch.')
    }
  }
  if ('nodeGroups' in song) checkLibrary(song.nodeGroups)
  checkName(song.name)
  if ('samplePacks' in song) checkPacks(song.samplePacks)
  if ('sampleLocks' in song) checkLocks(song.sampleLocks)
  if (!['live', 'arrange'].includes(song.mode)) throw Error('Invalid mode.')
  checkTempo(song.bpm)
  checkConductor(song)
  if ('tempoSource' in song && song.tempoSource !== 'transport') throw Error('Invalid tempo source.')
  position(song.revision, 'revision')
  if (song.loopCycles !== undefined) position(song.loopCycles, 'export cycles', 1)
  if (song.loop != null) {
    position(song.loop.start, 'loop start')
    position(song.loop.end, 'loop end', song.loop.start + 1)
  }

  const entries = new Map()
  function register(row, group) {
    checkId(row.id)
    if (entries.has(row.id)) throw Error('Duplicate document ID: ' + row.id)
    entries.set(row.id, { row, group, id: row.id })
  }
  register(song, 'song')
  if (song.master?.id !== 'master') throw Error('Missing master output.')
  register(song.master, 'master')
  checkMaster(song.master)
  for (const bus of song.buses ?? []) {
    checkStrip(bus)
    if (bus.name != null) checkName(bus.name)
    if (bus.outputId !== 'master') throw Error('Route groups to the master output.')
  }
  for (const group of groups) {
    if (!Array.isArray(song[group])) throw Error('Missing project data for ' + group)
    for (const row of song[group]) register(row, group)
  }
  for (const group of ['folders', 'scenes']) {
    if (!(group in song)) continue
    if (!Array.isArray(song[group])) throw Error('Invalid project ' + group + '.')
    for (const row of song[group]) {
      register(row, group)
      checkName(row.name)
      if (Object.keys(row).length !== 3 || (group === 'folders' ? typeof row.collapsed !== 'boolean'
        : !Array.isArray(row.slots) || !row.slots.length)) throw Error('Invalid project ' + group + '.')
    }
  }
  if (newId) {
    const used = new Set(entries.keys())
    for (const entry of entries.values()) {
      if (entry.group === 'master' || entry.group === 'assets') continue
      const id = newId()
      checkId(id)
      if (used.has(id)) throw Error('Expected a fresh document ID.')
      used.add(id)
      entry.row.id = entry.id = id
    }
  }
  function link(row, key, ...allowed) {
    const id = row[key]
    const target = entries.get(id)
    if (!target || !allowed.includes(target.group)) throw Error('Invalid document reference: ' + id)
    if (newId) row[key] = target.id
  }
  function instrument(row) {
    if (row.instrumentId != null) link(row, 'instrumentId', 'instruments', 'patches')
  }

  for (const patch of song.patches) checkPatch(patch)
  const routes = new Map()
  for (const track of song.tracks) {
    checkTrack(track)
    if ('folderId' in track) link(track, 'folderId', 'folders')
    for (const key of ['duckFrom', 'busFrom']) {
      if (track[key] != null) link(track, key, 'tracks')
    }
    if (track.duckFrom === track.id) throw Error('Choose a different track for the ducking key.')
    if (track.busFrom != null) routes.set(track.id, track.busFrom)
  }
  // Duck detectors tap before attenuation, so only audio buses can feed back.
  for (const id of routes.keys()) {
    const path = new Set()
    for (let at = id; routes.has(at); at = routes.get(at)) {
      if (path.has(at)) throw Error('Avoid a cycle between Strudel buses.')
      path.add(at)
    }
    for (const at of path) routes.delete(at)
  }
  if (song.active != null) link(song, 'active', 'patterns')
  if (!Array.isArray(song.open)) throw Error('Invalid open tabs.')
  for (let i = 0; i < song.open.length; i++) link(song.open, i, 'patterns')
  if (song.sound != null) link(song, 'sound', 'patches', 'instruments')
  for (const channel of [...song.tracks, ...song.buses]) {
    link(channel, 'outputId', 'buses', 'master')
    instrument(channel)
  }
  for (const pattern of song.patterns) {
    checkName(pattern.name)
    link(pattern, 'homeTrackId', 'tracks')
    instrument(pattern)
    checkPattern(pattern)
  }
  const frozen=new Set()
  for (const scene of song.scenes ?? []) {
    const tracks = new Set()
    for (const slot of scene.slots) {
      if (Object.keys(slot).length !== 2 || tracks.has(slot.trackId))
        throw Error('Choose one source per scene track.')
      tracks.add(slot.trackId)
      link(slot, 'trackId', 'tracks')
      if ('patternId' in slot) link(slot, 'patternId', 'patterns')
      else link(slot, 'clipId', 'clips')
    }
  }
  for (const clip of song.clips) {
    if (('frozenPrint' in clip && (clip.frozenPrint!==true || !clip.assetId)) ||
        ('beforeFreeze' in clip && (typeof clip.beforeFreeze!=='boolean' || !clip.muted || clip.frozenPrint)))
      throw Error('Invalid frozen track.')
    link(clip, 'trackId', 'tracks')
    if(clip.frozenPrint) {
      if(frozen.has(clip.trackId)) throw Error('Only one frozen print is allowed per track.')
      frozen.add(clip.trackId)
    }
    if ((clip.patternId != null) === (clip.assetId != null)) throw Error('Expected one clip source.')
    if (clip.patternId != null) link(clip, 'patternId', 'patterns')
    else link(clip, 'assetId', 'assets')
    if ('takeId' in clip) {
      const take = entries.get(clip.takeId)?.row
      link(clip, 'takeId', 'takes')
      if (take.assetId !== clip.assetId) throw Error('Use the recording that belongs to this take.')
    }
    if ('performance' in clip) {
      if (clip.patternId == null) throw Error('A captured performance needs a pattern.')
      checkPlayed(clip.performance)
    }
    position(clip.start, 'clip start')
    position(clip.length, 'clip length', 1)
    position(clip.offset, 'clip offset')
    if (clip.assetId != null && clip.offset >= entries.get(clip.assetId).row.frames)
      throw Error('Audio clip starts beyond the recording.')
    if (clip.assetId != null) checkRegion(clip, entries.get(clip.assetId).row)
    else if ('region' in clip) throw Error('Pattern clips cannot contain audio settings.')
    position(clip.start + clip.length, 'clip end')
    if (clip.patternId != null) {
      if (!['local', 'song'].includes(clip.clock) || typeof clip.muted !== 'boolean')
        throw Error('Invalid clip clock or mute state.')
      position(clip.offset + clip.length + (clip.clock === 'song' ? clip.start : 0), 'clip source end')
    }
  }
  if(song.clips.some(c=>c.beforeFreeze!=null&&!frozen.has(c.trackId))) throw Error('Missing frozen print.')
  for (const take of song.takes) {
    link(take, 'trackId', 'tracks')
    link(take, 'assetId', 'assets')
    position(take.start, 'take start')
    position(take.offsetFrames, 'take offset')
    position(take.frames, 'take frames', 1)
    const asset = entries.get(take.assetId).row
    if (take.offsetFrames + take.frames > asset.frames || ('sampleRate' in take && take.sampleRate !== asset.sampleRate))
      throw Error('Take does not match its recording.')
    if ('tempoMap' in take) {
      const points = take.tempoMap
      if (!Array.isArray(points) || points.length > 65536 || points[0]?.seconds !== 0 || points[0]?.cycle !== 0)
        throw Error('Start the take tempo map at zero.')
      for (const [i, point] of points.entries()) {
        if (!Number.isFinite(point?.seconds) || !Number.isFinite(point.cycle) || !Number.isFinite(point.cps) ||
            point.cps <= 0 || Object.keys(point).length !== 3 ||
            (i && (point.seconds <= points[i - 1].seconds || point.cycle <= points[i - 1].cycle)))
          throw Error('Invalid take tempo map.')
      }
    }
  }
  const selectors = new Set(song.patches.map(p => p.slug))
  function samplerSelector(slug) {
    if (typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(slug) ||
        selectors.has(slug) || supportsSound(slug)) throw Error('Invalid or duplicate sampler selector.')
    selectors.add(slug)
  }
  function recording(row) {
    link(row, 'assetId', 'assets')
    const asset = entries.get(row.assetId).row
    if (asset.format !== 'wav') throw Error('Sampler requires WAV audio.')
    return asset
  }
  for (const sampler of song.instruments)
    checkSampler(sampler, recording(sampler), samplerSelector, recording)
  if (song.sampleLocks || song.patterns.some(p=>p.phrase?.events.some(e=>e.sample))) {
    const context = sampleContext(song)
    for (const pattern of song.patterns) for (const e of pattern.phrase?.events ?? []) {
      if (e.sample && !context.selected({...e.sample,s:e.sound,note:e.midi}))
        throw Error('A visual pattern uses this sample. Keep the pins or change its voice first.')
    }
  }
  for (const asset of song.assets) {
    if (!/^[a-f0-9]{64}$/.test(asset.id)) throw Error('Invalid asset hash.')
    position(asset.frames, 'asset frames')
    position(asset.sampleRate, 'sample rate', 1)
    position(asset.channels, 'channel count', 1)
    if ('format' in asset) checkWavAsset(asset)
  }
  for (const marker of song.markers) {
    position(marker.tick, 'marker tick')
    checkName(marker.name)
  }
  for (const lane of song.lanes) {
    link(lane, 'targetId', 'tracks', 'buses', 'master', 'patches')
    for (const point of lane.points) position(point.tick, 'automation tick')
  }
  return song
}
