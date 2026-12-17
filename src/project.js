import { runtimePin } from './strudel/profile.js'
import { checkPerformanceLane, checkWavAsset, cleanName } from './studio/references.js'
import { checkBackupLimits, checkCodeLimits, liveFiles, upgradeStudio, restoreProjectV2, exportProjectV2 } from './studio/song.js'
import { starterBpm, starterParts, starterPatches, starterTitle, starterVersion } from './language.js'
import { uniqueSlug } from './sampler/instrument.js'
import { factoryPatches, validatePatch, patchSlug, builtInSounds } from './synth.js'
export { cleanName, liveFiles }
export { copySong, exportProjectV2, restoreProjectV2, upgradeStudio } from './studio/song.js'
export const storageKey = 'phase.projects.1'
export const uid = () => crypto.randomUUID()
export const colors = ['#ffcb69', '#bfa0ff', '#6bd5bf', '#f78f9f', '#7dbaff', '#f6a66e']
export const soundColors = ['#c2a1ff', '#64d9c4', '#ff9289', '#80b6fa', '#ffca5d']
export const clamp = (v, lo, hi, fallback = lo) =>
  Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : fallback
export const fileName = (name) => {
  const text = cleanName(name)
  return cleanName(/\.(strudel|js|mjs|txt)$/i.test(text) ? text : text + '.strudel')
}
export const baseName = (name) => name.replace(/\.[^.]+$/, '')
export function unique(name, items, isFile = false) {
  const used = items.map((f) => f.name.toLowerCase())
  const base = isFile ? baseName(name) : name,
    ext = name.slice(base.length)
  for (let n = 2; used.includes(name.toLowerCase()); n++)
    name = base.slice(0, (isFile ? 72 : 64) - ext.length - String(n).length - 1) + ' ' + n + ext
  return name
}
export function addSound(data, others) {
  const validated = validatePatch(data)
  const name = unique(cleanName(validated.name), others)
  const slug = uniqueSlug(validated.slug || patchSlug(name), others)
  return { ...validated, name, slug, id: uid() }
}
export function newFile(name, code = '', index = 0) {
  return {
    id: uid(),
    name: fileName(name),
    code: code.replace(/\r\n?/g, '\n'),
    muted: false,
    solo: false,
    volume: 0.85,
    color: colors[index % colors.length],
  }
}
export function createProject(name, demo = false) {
  const files = demo
    ? starterParts.map(([file, code], index) => newFile(file, code, index))
    : [newFile('main.strudel')]
  const patches = demo ? starterPatches() : factoryPatches.slice(0, 3).map((p) => ({ ...p, id: uid() }))
  return {
    id: uid(),
    name,
    bpm: demo ? starterBpm : 120,
    ...(demo ? { loopCycles: 4 } : {}),
    files,
    patches,
    active: files[0].id,
    open: files.slice(0, 3).map((f) => f.id),
    sound: patches[0]?.id,
  }
}
export function createStrudelSet(name, files) {
  const project = { ...createProject(name), files, patches:[], sound:null,
    active:files[0].id, open:files.slice(0,3).map(f=>f.id) }
  const song = upgradeStudio({projects:[project],current:project.id},uid).projects[0]
  song.profile='strudel'
  song.runtimePin=runtimePin
  checkBackupLimits(song)
  return checkLive(song)
}

export function createAudioProject(name) {
  const project = createProject(name)
  const song = upgradeStudio({ projects: [project], current: project.id }, uid).projects[0]
  return { ...song, mode: 'arrange', tracks: [], patterns: [], active: null, open: [] }
}
export function withStarter(data = { projects: [] }) {
  if (data.starterVersion === starterVersion) return data
  const current = data.projects.find((p) => p.id === data.current)
  const project = createProject(unique(starterTitle, data.projects), true)
  // Install once without discarding edits to the former demo or a same-named song.
  return {
    ...data,
    starterVersion,
    projects: [project, ...data.projects],
    current: current && current.name !== 'Neon Drift' ? current.id : project.id,
  }
}
export function loadStudio() {
  const raw = localStorage.getItem(storageKey)
  if (raw == null) return withStarter()
  const data = JSON.parse(raw)
  if (!data.projects?.some((p) => p.id === data.current)) throw Error('Invalid project storage')
  return { ...withStarter(data), current: data.current }
}
// Each Live pattern still has its own channel. Arrange can also own tracks.
export function checkLive(song) {
  const { patterns, tracks, patches, open, active } = song
  if (!['live', 'arrange'].includes(song.mode) || (song.mode === 'live' && !patterns.length) || 'files' in song ||
      ['takes', 'buses'].some(key => song[key].length) ||
      patterns.some(p => p.instrumentId != null) ||
      tracks.some(t => t.pan !== 0 || t.instrumentId != null) ||
      new Set(patterns.map(p => p.homeTrackId)).size !== patterns.length)
    throw Error('This editor supports Live and Arrange projects with one channel per pattern.')
  if (song.instruments.some(p => p.version !== 1)) throw Error('Incomplete sampler instrument.')
  for (const asset of song.assets) checkWavAsset(asset)
  for (const lane of song.lanes) checkPerformanceLane(lane, song)
  if (new Set(open).size !== open.length || (open.length ? !open.includes(active) : active != null))
    throw Error('Invalid Live editor tabs.')
  if (new Set(patterns.map(p => p.name.toLowerCase())).size !== patterns.length ||
      new Set(patches.map(p => p.slug)).size !== patches.length || patches.some(p => builtInSounds.includes(p.slug)))
    throw Error('Duplicate pattern name or sound selector.')
  return song
}

export function restoreLive(data, others = []) {
  if (data?.version === 2) {
    if (data.project?.assets?.length || data.project?.sampleLocks) throw Error('Open the .phase.zip bundle to verify the original media.')
    const song = checkLive(restoreProjectV2(data, uid))
    return { ...song, name: unique(song.name, others) }
  }
  const old = restoreProject(data, others)
  const song = checkLive(upgradeStudio({ projects: [old], current: old.id }, uid).projects[0])
  checkBackupLimits(song)
  return song
}

export function exportProject(project) {
  if (project.version === 2) return exportProjectV2(project)
  return { type: 'phase-project', version: 1, project }
}
export function restoreProject(data, others = []) {
  if (data?.type !== 'phase-project' || data.version !== 1) throw Error('This is not a Phase project backup.')
  const p = data.project
  if (!Array.isArray(p?.files) || !p.files.length || !Array.isArray(p.patches))
    throw Error('Incomplete project.')
  checkCodeLimits(p.files.map(f => f?.code))
  const files = [],
    patches = []
  for (const f of p.files) {
    const file = newFile(unique(fileName(f.name), files, true), f.code, files.length)
    files.push({
      ...file,
      volume: clamp(f.volume, 0, 1, 0.85),
      muted: !!f.muted,
      solo: !!f.solo,
      color: colors.includes(f.color) ? f.color : file.color,
    })
  }
  for (const patch of p.patches) patches.push(addSound(patch, patches))
  const active = files[p.files.findIndex((f) => f.id === p.active)]?.id || files[0].id
  const open = files.filter((f, i) => f.id === active || p.open?.includes(p.files[i].id)).map((f) => f.id)
  const sound = patches[p.patches.findIndex((s) => s.id === p.sound)]?.id || patches[0]?.id
  return {
    id: uid(),
    name: unique(cleanName(p.name), others),
    bpm: clamp(p.bpm, 30, 320, 120),
    ...(Number.isSafeInteger(p.loopCycles) && p.loopCycles > 0 && p.loopCycles <= 800
      ? { loopCycles: p.loopCycles }
      : {}),
    files,
    patches,
    active,
    open,
    sound,
  }
}
export const mixLevel = (f, files) => (f.muted || (!f.solo && files.some((x) => x.solo)) ? 0 : f.volume)
// An Arrange-only solo must not silence every part when switching to Live.
export function mixTracks(song) {
  if (song.mode !== 'live') return song.tracks
  const homes = new Set(song.patterns.map(p => p.homeTrackId))
  return song.tracks.filter(t => homes.has(t.id))
}
export function mixFiles(project) {
  const files = project.version === 2 ? liveFiles(project) : project.files
  return files.filter((f) => f.code.trim()).map((f) => ({ ...f, volume: mixLevel(f, files) }))
}
export function download(name, data, type = 'application/json') {
  const blob = data instanceof Blob ? data : new Blob([data], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const tempoLiteral = /^(\s*setcpm\s*\(\s*)\d+(?:\.\d+)?(\s*\/\s*4\s*\))/gm

export function calculatedTempo(song, tempoFileId) {
  const file = song.patterns.find(pattern => pattern.id === tempoFileId)
  if (!file) return false
  // Only the literal form handled by replaceTempo follows the BPM field.
  const last = [...file.source.matchAll(/\bsetcp[ms]\s*\(/g)].at(-1)
  const literal = [...file.source.matchAll(tempoLiteral)].at(-1)
  return !literal || !last || last.index >= literal.index + literal[0].length
}

export function replaceTempo(project, bpm) {
  if (project.tempoSource === 'transport') return { bpm, files: project.files }
  return {
    bpm,
    files: project.files.map((f) => ({
      ...f,
      code: f.code.replace(
        tempoLiteral,
        (_, before, after) => before + bpm + after,
      ),
    })),
  }
}
