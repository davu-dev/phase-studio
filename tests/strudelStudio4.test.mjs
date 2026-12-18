import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as library from '../src/strudel/workspace.js'
test('Strudel source links keep Unicode and remain separate from Phase links', () => {
  const code = '// 青い空\ns("bd")'
  const url = 'https://strudel.cc/#' + encodeURIComponent(Buffer.from(code).toString('base64'))
  assert.equal(library.strudelLink(code), url)
  assert.equal(library.readStrudelLink(url), code)
  for (const link of [
    'https://wrong.example/#QQ==',
    'https://strudel.cc/#%',
    'https://strudel.cc/#AA==',
    'https://strudel.cc/#/w==',
  ])
    assert.throws(() => library.readStrudelLink(link))
})
test('credits and tags survive library export without arbitrary fields', () => {
  const code = '// @title Evening\n// @by April\n// @license CC0\n// @tags synth, dub\ns("bd")'
  const metadata = library.patternMetadata(code)
  assert.deepEqual(metadata, { title: 'Evening', by: 'April', license: 'CC0', tags: 'synth, dub' })
  const [saved] = library.saveClip([], { ...metadata, group: 'Live', code, secret: 'test' })
  assert.deepEqual(saved, { ...metadata, group: 'Live', code })
  assert.throws(() => library.saveClip([], { ...saved, by: 'x'.repeat(500) }))
})
test('Strudel credit headers handle block comments, quoted titles and repeated authors', () => {
  const code = '/* "Subway" @by Zoë @by Max\n * @genre garage @tag bass @license CC BY */\ns("hh")'
  assert.deepEqual(library.patternMetadata(code), {
    title: 'Subway',
    by: 'Zoë, Max',
    tags: 'garage, bass',
    license: 'CC BY',
  })
})
