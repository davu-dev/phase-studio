import { starterBpm, starterParts, starterPatches, starterTitle, starterVersion } from './language.js'
import { factoryPatches, validatePatch, patchSlug, builtInSounds } from './synth.js'
export const storageKey = 'phase.projects.1'
export const uid = () => crypto.randomUUID()
export const colors = ['#ffcb69', '#bfa0ff', '#6bd5bf', '#f78f9f', '#7dbaff', '#f6a66e']
export const soundColors = ['#c2a1ff', '#64d9c4', '#ff9289', '#80b6fa', '#ffca5d']
export const clamp = (v, lo, hi, fallback = lo) =>
  Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : fallback
export function cleanName(text) {
  const name = String(text || '').trim()
  if (!name || name.length > 72 || /[\x00-\x1f<>:"/\\|?*]/.test(name) || /^\.+$/.test(name))
    throw Error('Choose a name up to 72 characters without path symbols.')
  return name
}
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
  const keys = new Set([...builtInSounds, ...others.map((p) => p.slug)])
  const original = validated.slug || patchSlug(name)
  let slug = original
  for (let i = 2; keys.has(slug); i++) slug = original.slice(0, 63 - String(i).length) + '_' + i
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
  if (!raw) return withStarter()
  const data = JSON.parse(raw)
  if (!data.projects?.some((p) => p.id === data.current)) throw Error('Invalid project storage')
  return withStarter(data)
}
export function exportProject(project) {
  return { type: 'phase-project', version: 1, project }
}
export function restoreProject(data, others = []) {
  if (data?.type !== 'phase-project' || data.version !== 1) throw Error('This is not a Phase project backup.')
  const p = data.project
  if (!Array.isArray(p?.files) || !p.files.length || !Array.isArray(p.patches))
    throw Error('Incomplete project.')
  const files = [],
    patches = []
  for (const f of p.files) {
    if (typeof f.code !== 'string') throw Error('Invalid file in project.')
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
export const mixFiles = (project) =>
  project.files.filter((f) => f.code.trim()).map((f) => ({ ...f, volume: mixLevel(f, project.files) }))
export function download(name, data, type = 'application/json') {
  const blob = data instanceof Blob ? data : new Blob([data], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export function replaceTempo(project, bpm) {
  return {
    bpm,
    files: project.files.map((f) => ({
      ...f,
      code: f.code.replace(
        /^(\s*setcpm\s*\(\s*)\d+(?:\.\d+)?(\s*\/\s*4\s*\))/gm,
        (_, before, after) => before + bpm + after,
      ),
    })),
  }
}
