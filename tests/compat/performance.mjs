// The isolated reference and candidate share only this observation format.
// Keep event order, fractional whole/part arcs, values and mini source spans.
// Hash the complete trace per example to keep release evidence manageable.
export async function comparePatterns(sources, compile, hash) {
  const result = {}
  for (const [name, code] of Object.entries(sources)) {
    const read = await compile(code)
    const arcs = [[0,2],[.25,1],[1,2]].map(([start,end]) => read(start,end).map(h => [
      h.whole.begin.toFraction(), h.whole.end.toFraction(),
      h.part.begin.toFraction(), h.part.end.toFraction(),
      h.value, h.context.locations?.map(loc=>[loc.start,loc.end]),
    ]))
    if (!arcs[0].length) throw Error('Empty drum pattern ' + name)
    result[name] = { hits:arcs[0].length, sha256:await hash(JSON.stringify(arcs)) }
  }
  return result
}
