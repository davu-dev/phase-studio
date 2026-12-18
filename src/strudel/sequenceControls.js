import { m } from './upstream/mini/index.mjs'
import { stepCells, stepEdits, stepMasks, stepSource } from './stepSource.js'

// Look only at bounded expressions made of native, deterministic functions.
// Discovery must never execute user callbacks or probe the actual playing
// pattern a second time. Anything outside this subset stays editable as code.
const functions = new Set(['seq', 'sequence', 'fastcat', 'slowcat', 'cat', 'stack', 'pure', 'reify', 'run', 'euclid', 'euclidRot'])
const methods = new Set(['fast', 'slow', 'rev', 'ply', 'early', 'late', 'euclid', 'euclidRot', 'add', 'sub', 'mul', 'mod'])
const arithmetic = new Map([
  ['+', (a,b) => a+b], ['-', (a,b) => a-b], ['*', (a,b) => a*b], ['/', (a,b) => a/b], ['%', (a,b) => a%b],
])

function preview(core, constants) {
  let remaining = 256
  let expansion = 1
  function check(ok) {
    if (!ok) throw Error('Keep this sequence in code.')
  }
  function bound(n) {
    check(Number.isFinite(n) && n > 0 && (expansion *= Math.max(1, n)) <= 256)
  }
  function read(node) {
    check(node && --remaining > 0)
    const { type, name, callee } = node
    if (type === 'Literal') {
      check(Number.isFinite(node.value) && Math.abs(node.value) <= 1024)
      return node.value
    }
    if (type === 'Identifier') return read(constants.get(name))
    if (type === 'UnaryExpression' && node.operator === '-') return -read(node.argument)
    if (type === 'ArrayExpression') return node.elements.map(read)
    if (type === 'BinaryExpression') {
      const left = read(node.left), right = read(node.right)
      check(arithmetic.has(node.operator) && Number.isFinite(left) && Number.isFinite(right))
      return arithmetic.get(node.operator)(left, right)
    }
    check(type === 'CallExpression' && !callee.computed)
    if (callee.name === 'm' && node.start == null) {
      const text = node.arguments[0].value
      check(text.length <= 1024 && /^[\dxX~\s,!*/()[\]<>@.\-]+$/.test(text) && !text.includes('..'))
      for (const number of text.matchAll(/\d+(?:\.\d+)?/g)) check(+number[0] <= 1024)
      for (const factor of text.matchAll(/[*!/]\s*(\d+(?:\.\d+)?)/g)) bound(+factor[1])
      check(!/[*!/]\s*[^\s\d]/.test(text))
      return m(text)
    }
    const args = node.arguments.flatMap((arg) => arg.type === 'SpreadElement' ? read(arg.argument) : [read(arg)])
    const method = callee.property?.name
    const fn = method ?? callee.name
    check(method ? methods.has(fn) : functions.has(fn))
    if (['run', 'fast', 'ply'].includes(fn)) bound(args[0])
    if (fn === 'slow') bound(1 / args[0])
    if (fn === 'euclid' || fn === 'euclidRot') {
      check(Number.isInteger(args[0]) && Number.isInteger(args[1]) && args[0] >= 0 && args[0] <= args[1])
      bound(args[1])
    }
    return method ? read(callee.object)[method](...args) : core[fn](...args)
  }
  return read
}

function range(node) {
  if (node.start != null) return [node.start, node.end]
  if (node.callee?.name !== 'm') return []
  const [text, offset] = node.arguments
  return [offset.value, offset.value + text.value.length + 2]
}

function grid(core, pattern, count) {
  const beat = count != null
  if (beat && (!Number.isInteger(count) || count < 1 || count > 64)) return
  if (beat && core.reify(pattern).queryArc(0, 1).some(({ value }) =>
    !Number.isInteger(value) || value < 0 || value >= count)) return
  const rhythm = beat ? core.pure(1).beat(pattern, count) : core.reify(pattern)
  const haps = rhythm.queryArc(0, 1)
  if (haps.length > 256 || haps.some((h) => !h.whole)) return
  // Combine all exact rational boundaries, including nested subdivisions.
  let steps = count ?? 1
  if (!beat) {
    const divisors = new Set(haps.flatMap((h) => [Number(h.whole.begin.d), Number(h.whole.end.d)]))
    if (Number.isInteger(+rhythm._steps)) divisors.add(+rhythm._steps)
    while (steps <= 64 && [...divisors].some((n) => !n || steps % n)) steps++
  }
  if (steps > 64 || (!beat && !haps.length && steps === 1)) return
  const cells = Array(steps).fill(false)
  for (const hap of haps) {
    if (!['x', 'X', 0, 1, true, false].includes(hap.value)) return
    const index = +hap.whole.begin.mul(steps)
    if (!Number.isInteger(index) || index < 0 || index >= steps) return
    if (hap.value) cells[index] = true
  }
  return cells
}

export function sequenceWidget(core, constants, file, type, first, second) {
  try {
    const [from, to] = range(first)
    if (!Number.isInteger(from) || !Number.isInteger(to) || to - from > 4096) return
    // Only unwrap an exact expression previously written by stepSource.
    // Hand edits to either the filter or the additions are never discarded.
    const filter = first.callee?.name === 'stack' && first.arguments[0]
    const wrapped = filter?.callee?.object?.callee?.name === 'reify'
    const original = wrapped ? filter.callee.object.arguments[0] : first
    const [start, end] = range(original)
    if (!Number.isInteger(start) || !Number.isInteger(end)) return
    if (original.start == null && (
      !['"', '`'].includes(file.code[start]) || file.code[end - 1] !== file.code[start] ||
      file.code.slice(start + 1, end - 1) !== original.arguments[0].value
    )) return
    const read = preview(core, constants)
    const cells = grid(core, read(original), type === 'beat' ? read(second) : undefined)
    if (!cells) return
    const widget = { type, from, to, steps: cells.length, base: stepMasks(cells), original: file.code.slice(start, end) }
    if (wrapped) {
      const indices = filter.arguments[0].body.argument.callee.object.elements
      for (const index of indices) {
        if (!Number.isInteger(index.value) || index.value < 0 || index.value >= cells.length) return
        cells[index.value] = !cells[index.value]
      }
      if (stepSource(widget, cells) !== file.code.slice(from, to)) return
    }
    const [value, high] = stepMasks(cells)
    return { original, widget: { ...widget, value, ...(cells.length > 32 && { high }) } }
  } catch {
    // Unknown or dynamic expressions still run through the original language.
  }
}

export function liveSequence(core, original, widget, inputs) {
  const { id, steps, type, base, value, high } = widget
  const source = core.reify(original)
  const baseline = stepCells(steps, ...base)
  let previous, previousHigh, result
  return new core.Pattern((state) => {
    const low = inputs()[id] ?? value
    const upper = inputs()[id + '_hi'] ?? high ?? 0
    if (low === base[0] && upper === base[1]) return source.query(state)
    if (low !== previous || upper !== previousHigh) {
      previous = low
      previousHigh = upper
      const { changed, added } = stepEdits(stepCells(steps, low, upper), baseline)
      const keep = type === 'struct'
        ? source.filterWhen((t) => !changed.includes(+t.cyclePos().mul(steps)))
        : source.filterValues((v) => !changed.includes(+v))
      const extra = type === 'struct'
        ? core.sequence(...baseline.map((_, i) => added.includes(i) ? core.pure('x') : core.silence))
        : core.stack(...added.map((i) => core.pure(i)))
      result = added.length ? core.stack(keep, extra) : keep
    }
    return result.query(state)
  }, source._steps)
}
