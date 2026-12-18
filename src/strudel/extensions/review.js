// This is a review aid, never a parser or a security boundary. An alias can
// hide a call, so the code warning and worker isolation apply to every set.
const extensionNames = [
  ['Custom sounds', /\b(?:registerSound|registerChainEffect)\b/],
  ['ByteBeat', /\b(?:bytebeat|bbexpr|bbst|bb|byteBeatExpression|byteBeatStartTime)\b/i],
  ['Dough', /\b(?:dough|doughsamples|initDough)\b/],
  ['Kabelsalat or worklet', /\b(?:K\s*\(|worklet|workletSrc|registerWorklet|registerProcessor|AudioWorkletNode)/],
  ['Library', /@phase-library|\b(?:registerLibrary|import)\s*\(/],
]

export function extensionNamesFor(song) {
  return extensionNames.flatMap(([name, match]) =>
    song.patterns.some(p => p.kind === 'code' && match.test(p.source)) ? [name] : [])
}

// An extension can use globals and closures declared in any other file.
// Reordering files or changing any of their contents invalidates approval.
export function extensionReviewKey(song) {
  if (extensionNamesFor(song).length) return song.patterns.map(p => [p.id, p.name, p.source])
}
