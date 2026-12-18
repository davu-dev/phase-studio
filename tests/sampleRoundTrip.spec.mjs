import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { createHash } from 'node:crypto'
import { encodeStereo } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'
import { estimateRoot } from '../src/sampler/pitch.js'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const press = (page,name) => button(page,name).click()
const tone = async hz => {
  const left = Float32Array.from({length:16000},(_,i)=>.5*Math.sin(2*Math.PI*hz*i/16000))
  return Buffer.from(await encodeStereo({left,right:left,rate:16000,format:'wav'},()=>{}).arrayBuffer())
}
const source = "samples('https://sounds.test/strudel.json')\ns(\"bd:-1\").bank('Kit').speed(-1)"
async function play(page, code=source, map={Kit_bd:['one.wav','two.wav']}) {
  const marker = await tone(330)
  await page.route('https://sounds.test/**',async route => {
    const headers = {'Access-Control-Allow-Origin':'*'}
    const path = new URL(route.request().url()).pathname
    return path.endsWith('.json') ? route.fulfill({headers,json:map})
      : route.fulfill({headers,body:path === '/two.wav' ? marker : await tone(220)})
  })
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({hasText:'New blank project'}).click()
  await page.locator('[data-initial]').fill('Samples')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText(code)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await press(page,'Allow origin')
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.waitForTimeout(360)
  await page.locator('.stop').click()
  await press(page,'Sample library')
  await press(page,'Packs')
  return marker
}
async function save(page,name) {
  const result = page.waitForEvent('download')
  await press(page,name)
  const file = await result
  return {name:file.suggestedFilename(),buffer:await readFile(await file.path()),mimeType:'application/zip'}
}
test('offline restore plays the same variant', async ({page,browser,baseURL})=>{
  const marker = await play(page)
  await page.getByLabel(/I have permission/).check()
  await press(page,'Pin played samples')
  await expect(page.locator('.packs')).toContainText('1 pinned file ready offline')
  await press(page,'Close')
  await press(page,'Capture selection')
  await press(page,'Create muted copy')
  await press(page,'View Code')
  const code = await page.getByLabel('Phrase code').inputValue()
  expect(code).toMatch(/\.bank\(['"]Kit['"]\)/)
  expect(code).toMatch(/\.speed\(-1\)/)
  await press(page,'Cancel')
  await page.locator('.export').click()
  await page.getByText('Project backup').click()
  const file = await save(page,'Download project')
  const entries = unzipSync(file.buffer)
  expect(Buffer.from(entries[Object.keys(entries).find(name=>name.startsWith('samples/'))])).toEqual(marker)
  const {project} = JSON.parse(new TextDecoder().decode(entries['project.json']))
  expect(project.patterns[0].source).toBe(source)
  const other = await browser.newPage()
  try {
    const requests = []
    await page.route('https://sounds.test/**',async route=>{
      requests.push(route.request().url())
      await route.fulfill({body:await tone(110)})
    })
    await other.goto('/')
    await other.getByTitle('Import',{exact:true}).click()
    // Keep the provisioned app and its worker modules available locally.
    await other.context().route('**/*', route=>{
      const request = route.request().url()
      if (request.startsWith(new URL('/',baseURL).href)) return route.continue()
      requests.push(request)
      return route.abort()
    })
    await other.locator('dialog input[type=file]').setInputFiles(file)
    await expect(other.locator('.project-selector')).toContainText('Samples')
    await expect(other.getByText('Saved in this browser',{exact:true})).toBeVisible()
    await other.reload()
    await expect(other.locator('.project-selector')).toContainText('Samples')
    await other.locator('.run').click()
    await other.getByRole('button', { name: 'Run trusted code' }).click()
    await expect(other.locator('.readiness')).toHaveText('Playing')
    await other.locator('.stop').click()
    for (const format of ['WAV','MP3']) {
      await other.locator('.export').click()
      await other.getByRole('button',{name:/Export audio/}).click()
      await other.getByLabel('Cycles').fill('1')
      if (format === 'MP3') await press(other,'MP3')
      const output = await save(other,'Export '+format)
      expect(output.buffer.length).toBeGreaterThan(10000)
      if (format === 'WAV') {
        const {channelData:[mix],sampleRate} = decodeWav(output.buffer)
        expect(estimateRoot(mix.slice(0,sampleRate*.7),sampleRate).hz).toBeCloseTo(330,0)
      }
    }
    expect(requests).toEqual([])
  } finally { await other.close() }
})

test('bank, variant and reverse survive drum audition and portable code export',async ({page})=>{
  await page.addInitScript(()=>{
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function(...args) {
      const samples = this.buffer?.getChannelData(0)
      if (samples && this.buffer.duration > .95) window.lastSample = samples[24]
      return start.apply(this,args)
    }
  })
  await play(page)
  await press(page,'Pin played samples')
  await press(page,'Close')
  await press(page,'Capture selection')
  await press(page,'Create muted copy')
  await press(page,'bd step 1')
  await expect(page.getByLabel('Bank',{exact:true})).toHaveValue('Kit')
  await expect(page.getByLabel('Variant',{exact:true})).toHaveValue('-1')
  await page.evaluate(()=>{window.lastSample = null})
  await press(page,'Audition bd')
  await expect.poll(()=>page.evaluate(()=>window.lastSample)).toBeLessThan(-.25)
  await page.locator('.export').click()
  await page.getByText('Export composition code').click()
  await press(page,'Convert played events')
  const {buffer} = await save(page,'Download composition')
  expect(buffer.toString()).toContain('samples(')
  expect(buffer.toString()).toContain("bank: 'Kit'")
  expect(buffer.toString()).toContain('speed: -1')
})

test('review a changed host response and keep the saved revision until accepted',async ({page})=>{
  const original = await play(page)
  await press(page,'Pin played samples')
  const updated = await tone(550)
  const headers = {'Access-Control-Allow-Origin':'*'}
  await page.route('https://sounds.test/two.wav',route=>route.fulfill({headers,body:updated}))
  await press(page,'Refresh pins')
  await expect(page.getByText('Previous SHA-256',{exact:false})).toBeVisible()
  await press(page,'Keep saved revision')
  await press(page,'Refresh pins')
  await press(page,'Accept new revision')
  await page.getByLabel(/I have permission/).check()
  await press(page,'Save permission')
  await press(page,'Close')
  await page.locator('.export').click()
  await page.getByText('Project backup').click()
  const file = await save(page,'Download project')
  const entries = unzipSync(file.buffer)
  const data = Buffer.from(entries[Object.keys(entries).find(name=>name.startsWith('samples/'))])
  expect(data.equals(original)).toBe(false)
  expect(data.equals(updated)).toBe(true)
})

test('Piano Roll preserves bank, pitch root, named n and slice edits on a new note',async ({page})=>{
  const code = "samples('https://sounds.test/strudel.json')\nnote('a4').s(\"keys:rim\").bank('Stage').begin(.25).end(.75)"
  await play(page,code,{Stage_keys:{a3:'one.wav',a4:'two.wav'}})
  await press(page,'Pin played samples')
  await press(page,'Close')
  await press(page,'Make visual copy')
  await expect(page.locator('.roll-note')).toHaveCount(1)
  await page.locator('.roll-note').click()
  await expect(page.getByLabel('Bank',{exact:true})).toHaveValue('Stage')
  await expect(page.getByLabel('Variant',{exact:true})).toHaveValue('rim')
  await expect(page.locator('.grid-inspector')).toContainText('440.0 Hz')
  await page.getByText('Sample controls',{exact:true}).click()
  const speed = page.getByLabel('speed',{exact:true})
  await speed.fill('-1')
  await speed.press('Enter')
  await page.locator('[data-pitch="67"]').click({position:{x:140,y:12}})
  await press(page,'View Code')
  const phrase = await page.getByLabel('Phrase code').inputValue()
  for (const fragment of ['.n("rim")','.bank("Stage")','.begin(0.25)','.end(0.75)','.speed(-1)'])
    expect(phrase.split(fragment)).toHaveLength(3)
  await press(page,'Cancel')
  await page.locator('.file-tab button').first().click()
  await expect(page.locator('.cm-content')).toContainText("note('a4').s(\"keys:rim\")")
})

test('pin-only quota failure retains a downloadable original and retries through reload',async ({page})=>{
  const marker = await play(page)
  await page.evaluate(()=>{
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name==='revisions' && !window.retry) throw new DOMException('Full','QuotaExceededError')
      return put.apply(this,args)
    }
  })
  await page.getByLabel(/I have permission/).check()
  await press(page,'Pin played samples')
  await expect(page.locator('.packs')).toContainText('ready offline')
  await press(page,'Close')
  await page.getByText('Unsaved changes',{exact:true}).click()
  const entries = unzipSync((await save(page,'Download project')).buffer)
  expect(Buffer.from(entries[Object.keys(entries).find(k=>k.startsWith('samples/'))]).equals(marker)).toBe(true)
  await page.evaluate(()=>{window.retry=true})
  await press(page,'Retry save')
  await expect(page.getByText('Saved in this browser',{exact:true})).toBeVisible()
  await page.reload()
  await press(page,'Sample library')
  await press(page,'Packs')
  await expect(page.locator('.packs')).toContainText('1 pinned file ready offline')
})

test('restricted download excludes original, relinking by digest is reversible after a wrong file',async ({page,browser})=>{
  const marker = await play(page)
  await press(page,'Pin played samples')
  await expect(page.locator('.packs')).toContainText('ready offline')
  await press(page,'Close')
  await page.locator('.export').click()
  await page.getByText('Project backup').click()
  await expect(page.locator('dialog')).toContainText('redistribution unverified')
  const file = await save(page,'Download incomplete project')
  expect(Object.keys(unzipSync(file.buffer))).toHaveLength(2)
  const copy = await browser.newPage()
  try {
    await copy.goto('/')
    await copy.getByTitle('Import',{exact:true}).click()
    await copy.locator('dialog input[type=file]').setInputFiles(file)
    await expect(copy.locator('.project-selector')).toContainText('Samples')
    await press(copy,'Sample library')
    await press(copy,'Packs')
    const relink = copy.getByLabel(/Relink kit_bd/)
    await relink.setInputFiles({name:'wrong.wav',mimeType:'audio/wav',buffer:await tone(440)})
    await expect(copy.getByRole('alert')).toContainText(/match/i)
    await relink.setInputFiles({name:'renamed.wav',mimeType:'audio/wav',buffer:marker})
    await expect(copy.locator('.packs')).toContainText('ready offline')
    await press(copy,'Close')
    await copy.keyboard.press('ControlOrMeta+z')
    await press(copy,'Sample library')
    await press(copy,'Packs')
    await expect(copy.locator('.packs')).toContainText('originals missing')
  } finally { await copy.close() }
})

test('a shadowing map is rejected before the existing session and its saved pins can change',async ({page})=>{
  const marker = await tone(310)
  const headers = {'Access-Control-Allow-Origin':'*'}
  await page.route('https://packs.test/**',route=>{
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('json')) return route.fulfill({headers,json:{bd:path==='/a.json'?'a.wav':'b.wav'}})
    return route.fulfill({headers,body:marker})
  })
  await page.goto('/')
  await press(page,'Sample library')
  await press(page,'Packs')
  const input = page.getByLabel('Sample source')
  await input.fill('https://packs.test/a.json')
  await press(page,'Load')
  await press(page,'Allow origin')
  await page.locator('.sample-list summary').first().click()
  await press(page,'Pin')
  await expect(page.locator('.packs')).toContainText('ready offline')
  await input.fill('https://packs.test/b.json')
  await press(page,'Load')
  await expect(page.getByRole('alert')).toContainText(/pin.*bd|bd.*pin/i)
  await expect(page.locator('.sample-list')).toContainText('a.wav')
  await expect(page.locator('.sample-list')).not.toContainText('b.wav')
})

test('repair after physical loss stays undoable after reload with a full disk',async ({page})=>{
  const marker = await play(page)
  await press(page,'Pin played samples')
  await expect(page.locator('.packs')).toContainText('ready offline')
  await press(page,'Close')
  await expect(page.getByText('Saved in this browser',{exact:true})).toBeVisible()
  await page.evaluate(async()=>{
    const db = await new Promise(resolve=>{
      const request = indexedDB.open('phase-studio')
      request.onsuccess = ()=>resolve(request.result)
    })
    const tx = db.transaction('assets','readwrite')
    tx.objectStore('assets').clear()
    await new Promise(resolve=>{tx.oncomplete=resolve})
    db.close()
  })
  await page.reload()
  await press(page,'Sample library')
  await press(page,'Packs')
  await expect(page.locator('.packs')).toContainText('originals missing')
  await page.getByLabel(/Relink kit_bd/).setInputFiles({name:'original.wav',mimeType:'audio/wav',buffer:marker})
  await expect(page.locator('.packs')).toContainText('ready offline')
  await press(page,'Close')
  await page.keyboard.press('ControlOrMeta+z')
  await press(page,'Sample library')
  await press(page,'Packs')
  await expect(page.locator('.packs')).toContainText('originals missing')
  await press(page,'Close')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await page.evaluate(()=>Object.defineProperty(navigator,'storage',{value:{estimate:async()=>({quota:100,usage:70})}}))
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
})

test('an older complete v2 backup opens with a new warning for an unpinned variant',async({page,browser})=>{
  await play(page)
  await page.getByLabel(/I have permission/).check()
  await press(page,'Pin played samples')
  await expect(page.locator('.packs')).toContainText('ready offline')
  await press(page,'Close')
  await page.locator('.export').click()
  await page.getByText('Project backup').click()
  const file = await save(page,'Download project')
  const entries = unzipSync(file.buffer)
  const project = JSON.parse(new TextDecoder().decode(entries['project.json']))
  const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']))
  expect(manifest.incomplete).toBe(false)
  project.project.patterns[0].source = "samples('https://sounds.test/strudel.json')\nn(1).s(\"bd:0\").bank('Kit').chop(2)"
  entries['project.json'] = strToU8(JSON.stringify(project))
  manifest.project = createHash('sha256').update(entries['project.json']).digest('hex')
  entries['manifest.json'] = strToU8(JSON.stringify(manifest))
  const other = await browser.newPage()
  try {
    await other.goto('/')
    await other.getByTitle('Import',{exact:true}).click()
    await other.locator('dialog input[type=file]').setInputFiles({...file,buffer:Buffer.from(zipSync(entries))})
    await expect(other.locator('.toast')).toContainText(/Project restored.*incomplete.*Export → Project backup/i)
    await other.locator('.export').click()
    await other.getByRole('button',{name:/Project backup/}).click()
    await expect(other.locator('dialog')).toContainText('kit_bd:0')
    await expect(button(other,'Download incomplete project')).toBeVisible()
  } finally { await other.close() }
})

test('capture rejects added instruments, changed pads, tuning and pack maps before a handoff',async({page})=>{
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async bytes=>{
    const engine = await import('/src/engine.js')
    const {newInstrument,sliceZones} = await import('/src/sampler/instrument.js')
    const {ingestWav} = await import('/src/platform/media.js')
    const {asset} = await ingestWav(Uint8Array.from(bytes),'tone.wav')
    const p = newInstrument(asset,'Tone','tone',220,'instrument')
    const options = {readAsset:()=>Uint8Array.from(bytes)}
    const pattern = {id:'p',homeTrackId:'t',name:'main',kind:'code',source:'s("bd")'}
    const song = {mode:'live',bpm:120,id:'live',revision:1,patterns:[pattern],
      tracks:[{id:'t',volume:1}],patches:[],instruments:[],assets:[]}
    const sampled = {...song,assets:[asset],instruments:[p],patterns:[{...pattern,source:'s("tone")'}]}
    const attempts = []
    for (const [first,changes] of [[song,[sampled]],[sampled,[
      {instruments:[{...p,rootHz:440}]},{instruments:[{...p,zones:sliceZones(p,2,[])}]},
      {samplePacks:{version:1,defaults:false,sources:[],folders:[{id:'b'.repeat(36),name:'Kit',
        map:{kit:['folder:'+'b'.repeat(36)+'/0']}}]}},
      {patterns:[{...pattern,source:"samples({kit:'https://sounds.test/hit.wav'})\ns('tone')"}]},
    ]]]) {
      engine.beginPerformance()
      try {
        await engine.playSong(first,options)
        while (engine.getTick()<240) await new Promise(resolve=>setTimeout(resolve,30))
        const errors = []
        for (const change of changes) {
          try {
            await engine.playSong({...first,...change,revision:2},options)
            errors.push('accepted')
          } catch (error) { errors.push(error.message) }
        }
        while (engine.getTick()<720) await new Promise(resolve=>setTimeout(resolve,30))
        const take = engine.finishPerformance()
        attempts.push({errors,revisions:take.changes.map(c=>c.song.revision)})
      } finally { engine.stop() }
    }
    return attempts
  },[...await tone(220)])
  for (const attempt of result) {
    for (const error of attempt.errors) expect(error).toMatch(/fixed track and sound list/)
    expect(attempt.revisions).toEqual([1])
  }
})

test('folder reconnect keeps a visual pattern and checks pinned audio before loading other variants',async({page})=>{
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({hasText:'New blank project'}).click()
  await page.locator('[data-initial]').fill('Folder')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText("s(\"kit:0\")")
  const choose = async (name,hz)=>{
    await page.locator('.packs').evaluate((packs,{name,data})=>{
      const input = packs.querySelector('input[webkitdirectory]')
      input.click = ()=>{}
      Array.from(packs.querySelectorAll('button')).find(b=>b.textContent.includes(name)).click()
      const files = data.map((bytes,i)=>{
        const file = new File([Uint8Array.from(bytes)],i+'.wav')
        Object.defineProperty(file,'webkitRelativePath',{value:'Kit/'+file.name})
        return file
      })
      Object.defineProperty(input,'files',{value:files,configurable:true})
      input.dispatchEvent(new Event('change',{bubbles:true}))
    },{name,data:[[...await tone(hz)],[...await tone(440)]]})
  }
  const pin = async i=>page.locator('.sample-summary').nth(i).getByText('Pin',{exact:true}).click()
  await press(page,'Sample library')
  await press(page,'Packs')
  await choose('Add folder',220)
  await page.getByText('kit · 2 variants').click()
  await pin(0)
  await expect(page.locator('.packs')).toContainText('1 pinned file ready offline')
  await press(page,'Close')
  await press(page,'Make visual copy')
  await expect(button(page,'kit step 1')).toBeVisible()
  await expect(page.getByText('Saved in this browser',{exact:true})).toBeVisible()
  await page.reload()
  await press(page,'Sample library')
  await press(page,'Packs')
  await page.getByText('kit · 2 variants').click()
  await pin(1)
  await expect(page.locator('.packs')).toContainText('Sample folder offline')
  await expect(button(page,'Reconnect')).toBeVisible()
  await choose('Reconnect',330)
  await expect(page.locator('.packs')).toContainText(/checksum/i)
  await pin(1)
  await expect(page.locator('.packs')).toContainText('Sample folder offline')
  await choose('Reconnect',220)
  await pin(1)
  await expect(page.locator('.packs')).toContainText('2 pinned files ready offline')
  await press(page,'Close')
  await expect(button(page,'kit step 1')).toHaveAttribute('aria-pressed','true')
})

test('re-imported composition stops a local sample at its placement edge with an Arrange-only solo in Live',async({page})=>{
  await page.goto('/')
  const result = await page.evaluate(async bytes=>{
    const {compositionReport,renderSong} = await import('/src/engine.js')
    const {newInstrument} = await import('/src/sampler/instrument.js')
    const {ingestWav,decodeWav} = await import('/src/platform/media.js')
    const {asset} = await ingestWav(Uint8Array.from(bytes),'tone.wav')
    const pattern = {id:'p',homeTrackId:'t',name:'main',kind:'code',source:'s("tone")'}
    const range = {start:0,end:3840}
    const song = {mode:'arrange',bpm:120,id:'song',patterns:[pattern],tracks:[{id:'t',volume:1}],
      patches:[],instruments:[newInstrument(asset,'Tone','tone',220,'local')],assets:[asset],
      clips:[{id:'short',patternId:'p',trackId:'t',start:0,length:480,offset:0}]}
    const report = input=>compositionReport({song:input,range},new AbortController().signal)
    const live = {...song,mode:'live',tracks:[...song.tracks,{id:'independent',volume:1,solo:true}]}
    const {code,omissions} = await report(song)
    const copy = {...live,patterns:[{...pattern,source:code}]}
    const wav = await renderSong(copy,{range,readAsset:()=>Uint8Array.from(bytes)})
    const {channelData:[mix],sampleRate} = decodeWav(new Uint8Array(await wav.arrayBuffer()))
    const edges = [mix.findIndex(x=>Math.abs(x)>.0002),mix.findLastIndex(x=>Math.abs(x)>.0002)]
    return {omissions,liveCount:(await report(live)).count,seconds:(edges[1]-edges[0])/sampleRate}
  },[...await tone(220)])
  expect(result.liveCount).toBe(1)
  expect(result.omissions).toEqual([])
  expect(result.seconds).toBeCloseTo(.25,2)
})
