// Store the pad as literal Strudel notation. The inspector, project backups
// and hand-written code all share the same values, without extra metadata.
export const keys = 'c db d eb e f gb g ab a bb b'.split(' ')
const scales = {
  Minor:[0,2,3,5,7,8,10,12], Major:[0,2,4,5,7,9,11,12],
  Dorian:[0,2,3,5,7,9,10,12], Blues:[0,3,5,6,7,10,12,15],
  Pentatonic:[0,3,5,7,10,12,15,17],
}
export const scaleNames = Object.keys(scales)

export function pitchRows({key, octave, scale}) {
  return scales[scale].map(interval => {
    const n = keys.indexOf(key) + interval
    return keys[n % 12] + (octave + Math.floor(n / 12))
  }).reverse()
}

export function readPad(value, preferred) {
  const cells = value.trim().match(/\[[^\]]+\]|[^\s]+/g)
  if (!cells || ![4,8,16].includes(cells.length) || cells.join(' ') !== value.trim()) return
  const steps = cells.map(token => token === '~' ? [] :
    /^\[[^\[\]]+\]$/.test(token) ? token.slice(1,-1).split(/[, ]/) : [token])
  const mode = value.includes(',') ? 'Chord' : steps.some(step => step.length > 1) ? 'Arp' : preferred?.mode ?? 'Chord'
  if (steps.some(step => new Set(step).size !== step.length) || printPad(steps, mode) !== value.trim()) return
  const notes = steps.flat()
  if (!notes.every(note => /^[a-g]b?\d$/.test(note))) return
  const match = settings => {
    const rows = pitchRows(settings)
    if (notes.every(n => rows.includes(n))) return {...settings, mode, rows, steps}
  }
  const previous = preferred && match(preferred)
  if (previous) return previous
  const base = notes.length ? Math.min(...notes.map(n => +n.at(-1))) : 4
  for (const octave of [base, base-1]) {
    if (octave < 0 || octave > 7) continue
    for (const key of keys) for (const scale of scaleNames) {
      const pad = match({key, octave, scale})
      if (pad) return pad
    }
  }
}

export function printPad(steps, mode) {
  return steps.map(s => s.length > 1 ? '[' + s.join(mode === 'Arp' ? ' ' : ',') + ']' : s[0] ?? '~').join(' ')
}

export function transposePad(pad, next) {
  const rows = pitchRows(next)
  return pad.steps.map(step => step.map(name => rows[pad.rows.indexOf(name)]))
}

export const padNode = n => n.type === 'note' || n.type === 's'
export function tileSize(n, circuit) {
  if (!circuit) return {w:150,h:83}
  return padNode(n) ? {w:360,h:414} : {w:202,h:153}
}

export function circuitLayout(nodes) {
  const index = new Map(nodes.map(n => [n.id,n]))
  const depths = new Map(), heights = new Map()
  function depth(n) {
    if (!depths.has(n.id)) depths.set(n.id,1+Math.max(-1,...n.inputs.filter(Boolean).map(id=>depth(index.get(id)))))
    return depths.get(n.id)
  }
  const layered = nodes.map(n => {
    const column = depth(n)
    const y = heights.get(column) ?? 32
    heights.set(column,y+tileSize(n,true).h+52)
    return {...n,x:32+column*254+(column?160:0),y}
  })
  if (layered.every(n => n.x <= 6000 && n.y <= 4000)) return layered
  // The document allows 64 nodes, including one long chain or a wall of
  // pads. Fold exceptionally wide or tall graphs into a topological grid.
  const order = [...nodes].sort((a,b) => depth(a)-depth(b))
  return nodes.map(n => {
    const i=order.indexOf(n)
    return {...n,x:32+(i%8)*425,y:32+Math.floor(i/8)*468}
  })
}
