import selectors from './selectors.json' with { type: 'json' }

// Portable V2 songs bind a runtime by source commit. Never resolve a song's
// version as a URL or execute a replacement module from project storage.
export const runtimePin = '507c85a9a1220dbd11574ce44e5c33785e6cb224'
export function checkProfile(profile, pin) {
  if (profile !== 'phase' && profile !== 'strudel') throw Error('Invalid runtime profile.')
  if (pin !== (profile === 'strudel' ? runtimePin : undefined)) throw Error('Unsupported runtime pin.')
}

const names = new Set(selectors)
export function conflicts(song) {
  return [...song.patches, ...song.instruments.flatMap((p) => [p, ...(p.zones ?? [])])]
    .filter((p) => names.has(p.slug))
    .map((p) => p.slug)
}
