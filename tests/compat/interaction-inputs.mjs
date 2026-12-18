// Rebuild from the upstream checkout extracted from the SHA-256-pinned tarball in
// THIRD_PARTY_NOTICES.txt: node tests/compat/interaction-inputs.mjs /path/to/strudel
// No Phase modules, worker adapters or recorded Phase events participate.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export const interactions = {
  mouse: {
    code: 'stack(note("c3").lpf(mousex.range(200,2000)).pan(mouseY),note("g3").lpf(mouseX.segment(4).range(200,2000)).pan(mousey))',
    sweep: [[0,1],[.5,0],[1,.5]],
  },
  slider: {
    code: 'note("c3").gain(slider(0.25,0,1,0.125))',
    sweep: [null,.875,0,.5],
  },
}

async function capture(root) {
  const { chromium } = await import('@playwright/test')
  const { build } = await import('esbuild')
  const { digest } = await import('./sampleFixtures.mjs')
  const { readFile, writeFile } = await import('node:fs/promises')
  const manifest = JSON.parse(await readFile('src/strudel/upstream/manifest.json'))
  manifest['codemirror/slider.mjs']='af1945f66ecec5a1baad6c2e9f92c4644d104d4f6a4b5fa24018bd2c80cf390b'
  const path = name => resolve(root,'packages',name)
  for (const [file, hash] of Object.entries(manifest)) {
    if (!/^(core|mini|pattern|transpiler|codemirror)\//.test(file)) continue
    if (digest(await readFile(path(file))) !== hash) throw Error('Strudel source drift in '+file)
  }
  const alias = { acorn:'pinned-acorn', slider:path('codemirror/slider.mjs') }
  for(const name of ['core','mini','pattern','transpiler']) alias['@strudel/'+name]=path(name+'/index.mjs')
  const bundle = await build({
    stdin:{contents:`
      import * as core from '@strudel/core'
      import * as mini from '@strudel/mini'
      import { evaluate } from '@strudel/transpiler'
      import * as slider from 'slider'
      window.compile = async code => {
        await core.evalScope(core,mini,slider)
        return evaluate(code)
      }
    `,resolveDir:process.cwd()},
    bundle:true, write:false, alias, nodePaths:[resolve('node_modules')],
  })
  const browser=await chromium.launch()
  try {
    const page=await browser.newPage()
    await page.setContent('<body style="margin:0;width:800px;height:600px"></body>')
    await page.addScriptTag({content:bundle.outputFiles[0].text})
    const trace=await page.evaluate(async cases=>{
      const observations={}
      for(const [name,{code,sweep}] of Object.entries(cases)){
        const {pattern,meta}=await window.compile(code)
        observations[name]=sweep.map(input=>{
          if(name==='mouse'){
            document.dispatchEvent(new MouseEvent('mousemove',{
              clientX:input[0]*document.body.clientWidth,clientY:input[1]*document.body.clientHeight,
            }))
          }else if(input!==null){
            window.dispatchEvent(new MessageEvent('message',{data:{
              type:'cm-slider',id:'slider_'+meta.sliders[0].from,value:input,
            }}))
          }
          return pattern.queryArc(0,.025,{_cps:.5,propagateExceptions:true}).filter(h=>h.hasOnset()).map(h=>h.value)
        })
      }
      return observations
    },interactions)
    await writeFile(new URL('interactions.json',import.meta.url),JSON.stringify(trace,null,2)+'\n')
  } finally { await browser.close() }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await capture(process.argv[2])
