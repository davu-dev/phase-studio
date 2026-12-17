// Run from repo root with the extracted, SHA-verified reference archive as argument.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'

const root = process.argv[2]
const read = (path) => readFileSync(path, 'utf8')
const json = (path) => JSON.parse(read(path))
const dest = 'src/strudel/upstream'
const hashes = {}
const aliases = {
  '@strudel/core': '../core/index.mjs',
  '@strudel/mini': '../mini/index.mjs',
  '@strudel/pattern': '../pattern/index.mjs',
  '@strudel/transpiler': '../transpiler/index.mjs',
  hs2js: '../hs2js/src/index.mjs',
  mondolang: '../mondo/mondo.mjs',
  acorn: 'pinned-acorn',
}
const packages = [
  'pattern',
  'core',
  'mini',
  'tonal',
  'transpiler',
  'edo',
  'xen',
  'mondo',
  'mondough',
  'tidal',
  'hs2js/src',
  'dough',
]
const sources = new Map()
for (const pkg of packages) {
  for (const name of readdirSync(join(root, 'packages', pkg)).sort()) {
    if (!/\.m?js$/.test(name) || /vite\.config|vitest\./.test(name) || (pkg === 'dough' && name !== 'lib.mjs')) continue
    const path = pkg + '/' + name
    let code = read(join(root, 'packages', path))
    hashes[path] = createHash('sha256').update(code).digest('hex')
    for (const [pkg, local] of Object.entries(aliases))
      code = code.replaceAll("from '" + pkg + "'", "from '" + local + "'")
    if (pkg === 'tidal') code = code.replaceAll('window.', 'globalThis.').replace('code, window,', 'code, globalThis,')
    if (name === 'parser.mjs')
      code = code.replace(/^import .*Wasm from .*$/gm, '').replace(
        '  await Parser.init({',
        `  const treeSitterWasm = import.meta.env
    ? (await import('web-tree-sitter/tree-sitter.wasm?url')).default
    : import.meta.resolve('web-tree-sitter/tree-sitter.wasm');
  const grammarWasm = import.meta.env
    ? (await import('tree-sitter-haskell/tree-sitter-haskell.wasm?url')).default
    : new URL(import.meta.resolve('tree-sitter-haskell/tree-sitter-haskell.wasm'));
  await Parser.init({`,
      )
    // Label IDs and the file that registered each pattern must survive
    // the upstream solo filter, each/all transformations and stacking.
    if (path === 'core/repl.mjs')
      code = code
        .replace('  beforeEval,', '  beforeEval,\n  onLayer,')
        .replace('pPatterns[id] = this;', 'pPatterns[id] = onLayer?.(id, this) ?? this;')
    if (path === 'transpiler/transpiler.mjs')
      code = code
        .replace("type: 'ReturnStatement',", "type: 'ReturnStatement', loc: body[body.length - 1].loc,")
        .replace('this.replace(labelToP(node));', 'this.replace({ ...labelToP(node), loc: node.loc });')
        .replace(
          '  let output = escodegen.generate(ast);',
          '  options.instrument?.(body);\n  let output = escodegen.generate(ast);',
        )
    sources.set(path, code)
  }
}
const manifest = dest + '/manifest.json'
if (process.argv.includes('--initialize')) writeFileSync(manifest, JSON.stringify(hashes, null, 2) + '\n')
assert.deepEqual(hashes, json(manifest))
for (const [path, code] of sources) {
  const target = join(dest, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, code.replace(/[ \t]+$/gm, '').trimEnd() + '\n')
}
const sounds = json('tests/compat/surface.json').sounds
const { registry } = json('tests/compat/sample-observations.json')
const selectors = [...new Set([...sounds, ...registry.map(([key]) => key)])].sort()
writeFileSync('src/strudel/selectors.json', JSON.stringify(selectors) + '\n')
