// Regenerate only from the reviewed Strudel archive. No Phase compiler,
// runtime, app host or candidate trace participates in the reference arm.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from '@playwright/test'
import { unzipSync } from 'fflate'
import { lock, digest } from '../tests/compat/sampleFixtures.mjs'

const archive = await readFile(process.argv[2])
if (digest(archive) !== lock.surface.digests[lock.surface.archive]) throw Error('Reference archive drift')
const files = unzipSync(archive, { filter: f => /\/(packages\/(core|mini|pattern|transpiler)\/|website\/src\/repl\/drum_patterns.mjs$)/.test(f.name) })
const root = resolve(process.argv[3])
const packages = ['core','mini','pattern','transpiler']
for (const [path, bytes] of Object.entries(files)) {
  if (!/\.(?:mjs|js|json)$/.test(path)) continue
  const local = resolve(root, path.slice(path.indexOf('/') + 1))
  if (digest(await readFile(local)) !== digest(bytes)) throw Error('Archive differs at ' + local)
}
const drums = resolve(root,'website/src/repl/drum_patterns.mjs')
if (digest(await readFile(drums)) !== digest(await readFile('src/strudel/drumPatterns.mjs')))
  throw Error('The bundled drum sources differ from the archive.')
const alias = { acorn:'pinned-acorn', drums }
for (const name of packages) alias['@strudel/'+name]=resolve(root,'packages',name,'index.mjs')
const bundle = await build({
  stdin:{contents:`
    import * as core from '@strudel/core'
    import * as mini from '@strudel/mini'
    import { evaluate } from '@strudel/transpiler'
    import * as drums from 'drums'
    import { comparePatterns } from './tests/compat/performance.mjs'
    window.capture = async () => {
      await core.evalScope(core,mini)
      return comparePatterns(drums,async code => {
        const {pattern} = await evaluate(code)
        return (a,b)=>pattern.queryArc(a,b,{_cps:.5,propagateExceptions:true})
      }, window.hash)
    }
  `,resolveDir:process.cwd()},
  bundle:true, write:false, alias, nodePaths:[resolve('node_modules')],
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.exposeFunction('hash', digest)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const traces = await page.evaluate(()=>window.capture())
  const names = JSON.parse(await readFile('tests/compat/surface.json')).drums
  if (names.length !== Object.keys(traces).length || names.some(key=>!traces[key]))
    throw Error('Drum corpus does not match the pinned inventory.')
  console.log('Reference patterns',names.length,'hits',Object.values(traces).reduce((n,t)=>n+t.hits,0))
  await writeFile('tests/compat/drum-observations.json',JSON.stringify(traces,null,2)+'\n')
} finally { await browser.close() }
