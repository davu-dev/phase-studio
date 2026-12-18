// Regenerate the editor's local reference from the same reviewed artifacts
// as strudel-surface.mjs. No fetching, executing examples or changing pins.
// node scripts/strudel-editor.mjs <locked-homepage.html> <locked-source.zip>
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import pin from '../tests/compat/reference.lock.json' with { type: 'json' }
import surface from '../tests/compat/surface.json' with { type: 'json' }

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function checked(file, expected) {
  const bytes = await readFile(file)
  if (sha(bytes) !== expected) throw Error('Source differs from the reviewed release: ' + file)
  return bytes
}
const html = await checked(process.argv[2], pin.digests[pin.site + '/'])
const archive = await checked(process.argv[3], pin.surface.digests[pin.surface.archive])
const files = unzipSync(archive, { filter: ({ name }) => name.includes('/packages/') })
const read = (path) => Buffer.from(files['strudel/packages/' + path]).toString()
const header = [
  '// Derived from Strudel ' + pin.commit + ', copyright Strudel contributors.',
  '// AGPL-3.0-or-later. See LICENSE and THIRD_PARTY_NOTICES.txt at the project root.',
  '// Regenerate with scripts/strudel-editor.mjs using the locked source archive and homepage.',
]
const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }
const decode = (v) => v.replace(/&(amp|quot|apos|lt|gt|#39|#x27);/g, (_, key) => entities[key] ?? "'")
const plain = (text) => decode(text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
const attr = html.toString().match(/<astro-island [^>]*?props="([^"]+)"/)[1]
const docs = JSON.parse(decode(attr)).docs[1]
const list = (field) => field?.[1].map(([, value]) => value) ?? []
const catalog = []
for (const [id, [, entry]] of Object.entries(docs)) {
  const pkg = entry.meta[1].path[1].split('/packages/')[1].split('/')[0]
  if (JSON.parse(read(pkg + '/package.json')).license !== 'AGPL-3.0-or-later')
    throw Error('Review package license for ' + pkg)
  const examples = list(entry.examples)
  if (JSON.stringify(examples.map(sha)) !== JSON.stringify(surface.documented[id]))
    throw Error('Example mismatch for ' + id)
  catalog.push({
    id,
    name: entry.name?.[1] ?? id,
    aliases: list(entry.synonyms),
    tags: list(entry.tags),
    params: list(entry.params).map((param) => param.name?.[1]).filter(Boolean),
    detail: plain(entry.description?.[1] ?? ''),
    examples,
  })
}
const root = new URL('../src/strudel/', import.meta.url)
await writeFile(new URL('replReference.js', root), [
  ...header, 'export const reference = [', ...catalog.map((row) => '  ' + JSON.stringify(row) + ','), ']', '',
].join('\n'))

const themes = new URL('editorThemes/', root)
await mkdir(themes, { recursive: true })
const styles = read('codemirror/themes.mjs')
const names = [...styles.matchAll(/import (\w+), .*? from '\.\/themes\/([\w-]+\.mjs)';/g)]
const index = [...header]
for (const [, name, file] of names) {
  await writeFile(new URL(file, themes), read('codemirror/themes/' + file))
  index.push('import * as ' + name + " from './" + file + "'")
}
await writeFile(new URL('theme-helper.mjs', themes), read('codemirror/themes/theme-helper.mjs'))
await writeFile(new URL('index.js', themes), [
  ...index, '', 'export const editorThemes = {', ...names.map(([, name]) => '  ' + name + ','), '}', '',
].join('\n'))
