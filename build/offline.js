import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runtimePin } from '../src/strudel/profile.js'

const hash = bytes => createHash('sha256').update(bytes).digest('base64')

export function offlineStudio() {
  return {
    name: 'phase-offline',
    apply: 'build',
    enforce: 'post',
    writeBundle({ dir }, bundle) {
      // Hash bytes after Vite rewrites lazy imports and finalizes chunks.
      // Public assets are explicitly named, never crawled from a deployment.
      const assets = {}
      for (const name of Object.keys(bundle)) {
        if (name === 'index.html' || /^assets\/[^/]+\.(?:js|mjs|css|wasm|woff2|png|svg)$/.test(name))
          assets[name] = 'sha256-' + hash(readFileSync(join(dir, name)))
      }
      for (const name of ['phase.svg', 'manifest.webmanifest', 'icons/phase-192.png', 'icons/phase-512.png'])
        assets[name] = 'sha256-' + hash(readFileSync(join(dir, name)))
      if (!assets['index.html']) throw Error('Missing Phase entry point for offline installation.')
      const worker = readFileSync(new URL('../src/offline/sw.js', import.meta.url), 'utf8')
      const revision = hash(runtimePin + JSON.stringify(assets) + worker)
      const config = JSON.stringify({ revision, runtimePin, assets })
      writeFileSync(join(dir, 'sw.js'), 'const studio = ' + config + '\n' + worker)
    },
  }
}
