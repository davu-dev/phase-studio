// Discovery runs only against the digest-checked deployment and its source archive.
// Store identifiers, locations, hashes and test-owned measurements, never third-party tunes.
// Retrieve original snippets from the locked homepage's astro-island props at
// docs[1][key][1].examples[1][index][1] and verify the UTF-8 digest in documented.
// Lesson offsets count UTF-16 code units from website/src/pages/ inside the pinned
// ZIP. Tune/drum keys identify named exports from website/src/repl/{tunes,drum_patterns}.mjs.
// exampleSet indexes website/src/examples.mjs. Never execute retrieved content on import.
import { chromium } from '@playwright/test'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'

const hash = data => createHash('sha256').update(data).digest('hex')
const matches = (source, pattern) => [...source.matchAll(pattern)].map(m => m[1])
const unique = names => [...new Set(names)].sort()

function sourceSurface(zip) {
  const files = unzipSync(zip, {filter: ({name}) => /\.(?:mdx|astro|pegjs|mjs|jsx|json)$/.test(name)})
  const read = path => Buffer.from(files['strudel/'+path]).toString()
  const web = path => read('website/src/'+path)
  const packages = {}
  for (const filename of Object.keys(files).sort()) {
    const pkg = filename.match(/^strudel\/packages\/([^/]+)\/package.json$/)?.[1]
    if (pkg) {
      const {name,version} = JSON.parse(read('packages/'+pkg+'/package.json'))
      packages[pkg] = {name,version}
    }
  }
  const loader = web('repl/util.mjs').split('export function loadModules()')[1].split('return evalScope')[0]
  const names = ['settings']
  for (const [,eager,lazy] of loader.matchAll(/strudel(Core|Webaudio)|import\('@strudel\/([^'/]+)'\)/g))
    names.push(lazy ?? eager.toLowerCase())
  const manual = unique(matches(web('pages/technical-manual/packages.mdx'), /^- \[([\w-]+)\]\(https:\/\/codeberg\.org\/uzu\/strudel\/src\/branch\/main\/packages\//gm))
  const lessons = {}
  for (const filename of Object.keys(files).sort()) {
    const page = filename.match(/^strudel\/website\/src\/pages\/(.+\.(?:mdx|astro))$/)?.[1]
    if (!page) continue
    const source = web('pages/'+page)
    const offsets = [...source.matchAll(/<(?:MiniRepl|EmbeddedReplEditor)\b|```(?:js|javascript|strudel)\s/g)]
    if (offsets.length) lessons[page] = offsets.map(m=>m.index)
  }
  const settings = web('settings.mjs').split('export const defaultSettings = {')[1].split('};')[0]
  const panel = web('repl/components/panel/Panel.jsx')
  const actions = []
  const keys = matches(settings,/^  (\w+):/gm)
  for (const filename of Object.keys(files).sort()) {
    const panel = filename.match(/^strudel\/website\/src\/repl\/components\/panel\/(.+)\.jsx$/)?.[1]
    if (!panel || panel==='FilesTab') continue
    const jsx = web('repl/components/panel/'+panel+'.jsx')
    for (const label of matches(jsx,/(?:label|title|aria-label)="([^"]+)"/g)) actions.push(panel+':'+label)
    keys.push(...matches(jsx,/settingsMap\.setKey\('([^']+)'/g))
  }
  const drums = matches(web('repl/drum_patterns.mjs'),/^export const (\w+)/gm)
  const tunes = matches(web('repl/tunes.mjs'),/^export const (\w+)/gm)
  const examples = matches(web('examples.mjs'),/^  `(.*)/gm).map((_,i)=>String(i))
  return {
    packages, manual, names, lessons, tunes, examples, drums, actions: unique(actions),
    shortcuts: matches(read('packages/codemirror/codemirror.mjs'), /key: '([^']+)'/g),
    settings: unique(keys),
    menu: [...matches(panel.split('const tabNames = {')[1].split('};')[0],/^  (\w+):/gm),
      ...matches(panel,/title="([^"]+)"/g),'stop','play','zen'],
    mini: matches(read('packages/mini/krill.pegjs').split('step_char "')[1].split('unicode_letter =')[0], /^(\w+) =/gm),
  }
}

export async function captureSurface(build, resources) {
  const {archive,loader,transpiler} = build.surface
  const source = sourceSurface(resources.get(archive))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({serviceWorkers:'block'})
    const probe = build.site+'/probe'
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url === probe) return route.fulfill({contentType:'text/html',body:'<body></body>'})
      if (!resources.has(url) || !url.endsWith('.js')) return route.abort()
      return route.fulfill({contentType:'application/javascript',body:resources.get(url)})
    })
    await page.goto(probe)
    const docs = await page.evaluate(html => {
      const props = new DOMParser().parseFromString(html,'text/html').querySelector('astro-island').getAttribute('props')
      return Object.entries(JSON.parse(props).docs[1]).map(([key,[,d]])=>[
        key, d.synonyms?.[1].map(([,v])=>v) ?? [], d.examples?.[1].map(([,v])=>v) ?? [],
      ])
    }, resources.get(build.site+'/').toString())
    const code = 'note("c3 [g3 a3] ~").s("sine")'
    const runtime = await page.evaluate(async ({loader,transpiler,code})=>{
      // Export names on this particular immutable deployment (see Repl and MiniRepl).
      const {J:loadModules} = await import(loader)
      const {t:transform} = await import(transpiler)
      const modules = await loadModules()
      const runtime = globalThis.repl({getTime:()=>0,transpiler:transform})
      runtime.setCps(.5)
      const pattern = await runtime.evaluate(code,false)
      const events = pattern.queryArc(0,2,{_cps:.5,propagateExceptions:true}).map(h => [
        h.whole.begin.toFraction(), h.duration.toFraction(), h.value, h.context.locations,
      ])
      await globalThis.registerSynthSounds()
      await globalThis.registerZZFXSounds()
      await globalThis.registerSoundfonts()
      const methods = Object.getOwnPropertyNames(globalThis.Pattern.prototype).sort()
      const globals = Object.keys(globalThis.strudelScope).sort()
      const controls = [...new Set([...methods,...globals])].filter(globalThis.isControlName).sort()
      const aliases = {}
      for (const name of controls) {
        const target = globalThis.getControlName(name)
        if (name!==target) aliases[name] = target
      }
      const canonical = new Map()
      for (const key of Object.getOwnPropertyNames(globalThis.Pattern.prototype)) {
        const fn = Object.getOwnPropertyDescriptor(globalThis.Pattern.prototype,key).value
        if (typeof fn !== 'function') continue
        if (canonical.has(fn)) aliases[key] ??= canonical.get(fn)
        else canonical.set(fn,key)
      }
      const functions = new Map()
      for (const key of globals) {
        const fn = globalThis.strudelScope[key]
        if (typeof fn!=='function' || controls.includes(key)) continue
        if (functions.has(fn)) aliases[key] ??= functions.get(fn)
        else functions.set(fn,key)
      }
      return {globals,methods,controls,aliases,sounds:Object.keys(globalThis.soundMap.get()).sort(),
        exports:modules.map(m=>Object.keys(m).sort()),probe:{code,events}}
    },{loader,transpiler,code})
    if (runtime.exports.length !== source.names.length) throw Error('Incomplete Strudel loader')
    const {names,...metadata} = source
    const {globals,methods,aliases} = runtime
    const documented = {}
    for (const [key,synonyms,examples] of docs) {
      documented[key] = examples.map(hash)
      for (const name of synonyms) aliases[name] ??= key.replace(/^Pattern#/,'')
    }
    const docsNames = Object.keys(documented).map(key=>key.replace(/^Pattern#/,''))
    runtime.aliases = Object.fromEntries(Object.entries(aliases).sort())
    const diff = {
      manualOnly: source.manual.filter(k=>!names.includes(k)),
      loaderOnly: names.filter(k=>!source.manual.includes(k)),
      docsOnly: docsNames.filter(k=>!globals.includes(k) && !methods.includes(k)),
      runtimeOnly: unique([...globals,...methods]).filter(k=>!docsNames.includes(k) && !(k in aliases)),
    }
    return { ...metadata, documented, ...runtime, exports:Object.fromEntries(names.map((n,i)=>[n,runtime.exports[i]])), diff }
  } finally { await browser.close() }
}
