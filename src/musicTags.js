// Store source metadata as ordinary searchable tags so existing backups,
// relinking and undo all use the same identifier and validation path.
export const musicalKeys = ['C','C#','Db','D','D#','Eb','E','F','F#','Gb','G','G#','Ab','A','A#','Bb','B']
  .flatMap(root => [root + ' major', root + ' minor'])

function tempoTag(tag) {
  const match = /^(\d+(?:\.\d+)?)\s*bpm$/i.exec(tag)
  return match && +match[1] > 0 && +match[1] <= 999 ? +match[1] : null
}
function keyTag(tag) {
  const value = tag.replace('♭','b').replace('♯','#').toLowerCase()
  return musicalKeys.find(key => key.toLowerCase() === value) ?? null
}
export function musicalTags(asset) {
  const tags = asset?.tags ?? []
  return {
    bpm: tags.map(tempoTag).find(Boolean) ?? null,
    key: tags.map(keyTag).find(Boolean) ?? null,
  }
}
export function setMusicalTag(asset, field, value) {
  const parse = field === 'bpm' ? tempoTag : keyTag
  const tags = (asset.tags ?? []).filter(tag => !parse(tag))
  if (value) tags.push(field === 'bpm' ? Number(value) + ' BPM' : value)
  return tags
}

export function playbackTags(asset, rate) {
  const { bpm, key } = musicalTags(asset)
  const shift = 12 * Math.log2(rate)
  const semitones = Math.round(shift)
  const cents = Math.round((shift - semitones) * 100)
  const steps = 'C C# D D# E F F# G G# A A# B'.split(' ')
  const [root, mode] = key?.split(' ') ?? []
  const index = root?.endsWith('b') ? steps.indexOf(root[0]) - 1 : steps.indexOf(root)
  const note = !key || semitones % 12 === 0 ? root : steps[((index + semitones) % 12 + 12) % 12]
  return [bpm && +(bpm * rate).toFixed(2) + ' BPM',
    key && note + ' ' + mode + (cents ? ' ' + (cents > 0 ? '+' : '') + cents + '¢' : '')].filter(Boolean).join(' · ')
}
