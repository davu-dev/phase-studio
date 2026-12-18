import { parse } from 'pinned-acorn'
import { walk } from 'estree-walker'

// Only DAW-created copies need private bindings. Keep the source editable
// and let Strudel evaluate it alongside the rest of the shared set.
export function duplicateCode(source) {
  let tree
  try {
    tree = parse(source, { ecmaVersion: 2022, allowAwaitOutsideFunction: true })
  } catch {
    // Allow copying unfinished drafts without modifying their text.
    return source
  }

  const insertions = []
  let local = false, hasVar = false, functionDepth = 0
  walk(tree, {
    enter(node, parent) {
      if (node.type.includes('Function')) functionDepth++
      if (parent === tree && node.type.endsWith('Declaration')) local = true
      if (!functionDepth && node.type === 'VariableDeclaration' && node.kind === 'var') hasVar = true
      if (node.type !== 'LabeledStatement') return
      const { name, start, end } = node.label
      // Strudel gives labels containing $ a unique ID. Preserve mute and
      // solo markers, including a plain S which must not turn into solo S$.
      if (name.includes('$') || name.startsWith('_') || name.endsWith('_')) return
      insertions.push([name === 'S' ? start : end, '$'])
    },
    leave(node) {
      if (node.type.includes('Function')) functionDepth--
    },
  })
  const last = tree.body.at(-1)
  const returnsPattern = last?.type === 'ExpressionStatement'
  if ((local || hasVar) && returnsPattern) insertions.push([last.start, 'return '])
  let copy = '', offset = 0
  for (const [at, text] of insertions.sort(([a], [b]) => a - b)) {
    copy += source.slice(offset, at) + text
    offset = at
  }
  copy += source.slice(offset)
  if (!local && !hasVar) return copy
  // A block hides let/const but cannot hide var or return the final
  // expression as a channel. An async function also permits top-level await.
  return hasVar || returnsPattern ? 'await (async () => {\n' + copy + '\n})()' : '{\n' + copy + '\n}'
}
