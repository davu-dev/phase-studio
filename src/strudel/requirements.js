import { runsPatterns } from '../studio/song.js'
import { usesPacks } from '../sampler/dependencies.js'
import { fxParameters } from '../mix/automation.js'
import { liveRequirements } from './workspace.js'
import { extensionNamesFor } from './extensions/review.js'
import { hasExtension } from './extensions/metadata.js'

// Pure inspection, including projects whose captured clips must never run
// the original program. Permission, availability and sample pinning still
// get checked by the host before rendering.
export function exportRequirements(song, standalone = false) {
  const active = runsPatterns(song)
  const result = active ? liveRequirements(song) : []
  const captures = song.mode === 'arrange' ? song.clips.filter(c=>!c.muted && c.performance).map(c=>c.performance) : []
  if (captures.some(p=>p.events.some(e=>e.csound))) {
    result.push(captures.some(p=>p.orchestra)
      ? 'Captured Csound notes require review of the embedded orchestra before rendering.'
      : 'Captured Csound notes use the bundled instruments.')
  }
  const names = active ? extensionNamesFor(song) : []
  if (names.length || captures.some(p=>p.events.some(e=>e.value && hasExtension(e.value)))) {
    const detail = names.length ? ' (' + names.join(', ') + ')' : ''
    result.push('Audio extensions' + detail + ' require the Phase runtime. Keep a project backup or render audio.')
  }
  if (usesPacks(song)) {
    const count = song.sampleLocks?.hits?.length ?? 0
    result.push(count ? count + ' pinned sample selections need the project bundle for offline use.'
      : 'This project references sample packs. Play and pin the required sounds before working offline.')
  }
  if (standalone) {
    const fx = new Set((song.lanes ?? []).flatMap(({parameter})=>{
      if (!Object.hasOwn(fxParameters,parameter)) return []
      return [fxParameters[parameter][0]]
    }))
    if (fx.size) result.push('Standalone code omits FX lanes for ' + [...fx].join(', ') + '.')
    if (song.tracks?.some(t=>t.delaySend || t.reverbSend || t.duckFrom || t.busFrom))
      result.push('Mixer sends, sidechain and bus routing stay in the project.')
    if (captures.length) result.push('Captured clips keep their original timing and instruments in the project only.')
  }
  return result
}
