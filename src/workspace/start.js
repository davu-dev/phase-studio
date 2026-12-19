import { loadStudio, storageKey, uid, upgradeStudio } from '../project.js'
import { nightTransit } from './nightTransit.js'

// Called on first run only. Never change the active project
// when opening an existing database, migrating old work or following a share.
export async function firstStudio() {
  const saved = loadStudio()
  if (localStorage.getItem(storageKey) != null || location.hash.startsWith('#phase=')) return saved
  const studio = upgradeStudio(saved, uid)
  const { song: demo, media } = await nightTransit()
  return { ...studio, current: demo.id, projects: [demo, ...studio.projects], initialMedia: media }
}

export function isDemo(song) {
  return /^Night Transit( \d+)?$/.test(song.name) &&
    song.tracks?.some(t => t.name === 'Glass Keys') &&
    song.patterns?.some(p => p.name === 'Glass chords.strudel')
}

export function initialClip(song) {
  return song.mode === 'arrange' && isDemo(song)
    ? song.clips.find(c => c.patternId === song.active) ?? song.clips[0]
    : undefined
}
