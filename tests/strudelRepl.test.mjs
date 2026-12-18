import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import surface from './compat/surface.json' with { type: 'json' }
import { reference } from '../src/strudel/replReference.js'
import { editorThemes } from '../src/strudel/editorThemes/index.js'
import { documentedCompletions } from '../src/strudel/replEditor.js'
import { importPatterns, exportPatterns, matchesPattern, patternMetadata, readStrudelLink, strudelLink } from '../src/strudel/workspace.js'

test('offline reference entries and example hashes match the pinned public catalog', () => {
  const digest = (s) => createHash('sha256').update(s).digest('hex')
  assert.deepEqual(Object.fromEntries(reference.map((row) => [row.id, row.examples.map(digest)])), surface.documented)
  const suggestions = documentedCompletions([])
  assert.equal(new Set(suggestions.map((entry) => entry.label)).size, suggestions.length)
  assert.ok(suggestions.find((entry) => entry.label === 'euclid' && entry.detail === 'pulses, steps'))
  assert.equal(Object.keys(editorThemes).length, 39)
  for (const [name, theme] of Object.entries(editorThemes)) {
    assert.ok(theme.default && theme.settings.background, name)
  }
})

test('keyed REPL archives, metadata search and plain text roundtrip only approved fields', () => {
  const code = 'const label = "// @by Impostor"\n// "四季" @by Yuna @tag beats\nthrow Error("never run")'
  const source = { original: { code, collection: 'user', id: 'secret', private: 'secret' } }
  const rows = importPatterns(JSON.stringify(source), 'my-patterns.json')
  assert.deepEqual(rows, [{ code, group: 'Strudel', title: '四季', by: 'Yuna', tags: 'beats' }])
  for (const query of ['tag:beats', 'by: yuna', 'title: 四季']) assert.ok(matchesPattern(rows[0], query))
  assert.equal(matchesPattern(rows[0], 'by: Impostor'), false)
  const result = exportPatterns(rows)
  assert.doesNotMatch(result, /secret|original/)
  const [[id, row]] = Object.entries(JSON.parse(result))
  assert.equal(row.id, id)
  assert.equal(row.collection, 'user')
  assert.deepEqual(importPatterns(result, 'copy.json'), rows)
  assert.deepEqual(importPatterns(code, 'input.md'), rows)
  assert.equal(importPatterns('s("hh")', 'Hats.strudel')[0].title, 'Hats')
  assert.throws(() => importPatterns('{"a":{"code":false}}', 'malformed.json'))
  assert.throws(() => importPatterns('{"a":{"code":"a\\u0000b"}}', 'invalid.json'))
  assert.deepEqual(patternMetadata('const example = "// @by Impostor"'), {})
})

test('Strudel instance links are read locally and unrelated query parameters remain invalid', () => {
  const code = 'note("c3 e3")'
  const url = strudelLink(code)
  assert.equal(readStrudelLink(url.replace('#', '?instance=2#')), code)
  assert.throws(() => readStrudelLink(url.replace('#', '?token=secret#')))
})
