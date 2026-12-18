export function stepCells(count, low, high) {
  return Array.from({ length: count }, (_, i) => !!((i < 32 ? low : high) & (1 << i)))
}

export function stepMasks(cells) {
  const masks = [0, 0]
  cells.forEach((on, i) => { if (on) masks[i >> 5] += 2 ** (i % 32) })
  return masks
}

export function stepEdits(cells, base) {
  const changed = cells.flatMap((on, i) => on !== base[i] ? [i] : [])
  return { changed, added: changed.filter((i) => cells[i]) }
}

// Preserve the original expression as executable Strudel. The generated
// operations also work when the edited source is opened outside Phase.
export function stepSource(widget, cells) {
  const structure = widget.type === 'struct'
  if (!widget.original) {
    if (structure) return cells.map((on) => widget.binary ? Number(on) : on ? 'x' : '~').join(' ')
    return cells.flatMap((on, i) => on ? [i] : []).join(',') || '~'
  }
  const { changed, added } = stepEdits(cells, stepCells(widget.steps, ...widget.base))
  if (!changed.length) return widget.original
  const filter = structure
    ? 'filterWhen(t => ![' + changed + '].includes(+t.cyclePos().mul(' + cells.length + ')))'
    : 'filterValues(v => ![' + changed + '].includes(+v))'
  const extra = structure && added.length
    ? cells.map((_, i) => added.includes(i) ? 'x' : '~').join(' ')
    : added.join(',') || '~'
  return 'stack(reify(' + widget.original + ').' + filter + ', "' + extra + '")'
}
