import { test, expect } from '@playwright/test'
import { encodeStereo } from '../src/engine-encoding.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function edit(page, code) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText(code)
}
async function open(page) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Sampler')
  await page.locator('dialog button[type=submit]').click()
}
test('samples waits for consent on Play, loads just the selected hit and exposes its map', async ({page}) => {
  const requests = []
  const left = Float32Array.from({length: 8000}, (_, i) => Math.sin(2 * Math.PI * 240 * i / 8000))
  const wav = Buffer.from(await encodeStereo({ left, right: left, rate: 8000, format: 'wav' }, () => {}).arrayBuffer())
  await page.route('https://samples.test/**', route => {
    const path = new URL(route.request().url()).pathname
    requests.push(path)
    const headers = { 'Access-Control-Allow-Origin': '*' }
    return path.endsWith('.json')
      ? route.fulfill({ headers, json: { MyKit_bd: ['one.wav', 'two.wav'] } })
      : route.fulfill({ headers, body: wav, contentType: 'application/octet-stream' })
  })
  await open(page)
  await edit(page, "samples('https://samples.test/strudel.json')\ns(\"bd:3\").bank('MyKit')")
  await expect(page.getByText("Draft saved")).toBeAttached()
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('samples.test')
  expect(requests).toEqual([])
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(button(page, 'Allow origin')).toBeVisible({ timeout: 3500 })
  expect(requests).toEqual([])
  await button(page, 'Allow origin').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  expect(requests).toEqual(['/strudel.json', '/two.wav'])
  await page.locator('.stop').click()
  await button(page, 'Sample library').click()
  await button(page, 'Packs').click()
  await expect(page.locator('dialog')).toContainText(/mykit_bd/i)
  await expect(page.locator('dialog')).toContainText(/2 variants/)
})

test('denied origin never fetches, Stop cancels slow preload, failed update leaves the graph running', async ({page}) => {
  const requests = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('https://slow.test/**', async route => {
    requests.push(route.request().url())
    await pending
    await route.abort().catch(() => {})
  })
  await open(page)
  await edit(page, "samples({drone:'https://slow.test/slow.wav'})\ns('drone')")
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await button(page,'Deny').click()
  await expect(page.locator('.workspace')).toContainText(/denied/i)
  expect(requests).toEqual([])
  await page.locator('.run').click()
  await button(page,'Allow origin').click()
  await expect.poll(() => requests.length).toBe(1)
  await page.locator('.stop').click()
  release()
  await edit(page, "s('bd')")
  await expect(page.locator('.cm-content')).toHaveText("s('bd')")
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await edit(page, "samples({other:'https://slow.test/unused.wav'})\ns('missing')")
  await page.locator('.run').click()
  await expect(page.locator('.workspace')).toContainText('Sample is missing')
  await expect(page.locator('.stop')).toBeEnabled()
  expect(requests).toHaveLength(1)
})

test('export uses an explicitly approved local server and a decoded pack waveform', async ({page}) => {
  const { readFile } = await import('node:fs/promises')
  const { decodeWav } = await import('../src/platform/media.js')
  const { estimateRoot } = await import('../src/sampler/pitch.js')
  const left = Float32Array.from({length: 16000}, (_, i) => .5*Math.sin(2*Math.PI*330*i/16000))
  const wav = Buffer.from(await encodeStereo({ left, right:left, rate:16000, format:'wav' }, () => {}).arrayBuffer())
  await page.route('http://localhost:5432/**', route => {
    const headers = { 'Access-Control-Allow-Origin':'*' }
    return route.request().url().endsWith('/') ? route.fulfill({ json:{bd:['/tone.wav']},headers })
      : route.fulfill({ body:wav,headers })
  })
  await open(page)
  await edit(page, "samples('local:')\ns('bd')")
  await page.locator('.export').click()
  await page.getByRole('button',{ name:/Export audio/ }).click()
  await page.getByLabel('Cycles').fill('1')
  const download = page.waitForEvent('download')
  await button(page,'Export WAV').click()
  await expect(page.getByRole('dialog',{ name:'Sample permission' })).toContainText('http://localhost:5432')
  await button(page,'Allow origin').click()
  const { channelData:[mix],sampleRate } = decodeWav(await readFile(await (await download).path()))
  expect(estimateRoot(mix.slice(0,sampleRate*.8),sampleRate).hz).toBeCloseTo(330,0)
})

test('reopened pack never contacts an approved origin until a fresh approval', async ({page}) => {
  const requests = []
  await page.route('https://packs.test/**', route => {
    requests.push(route.request().url())
    return route.fulfill({json:{MyKit_bd:['bd.wav'],keys:{a4:'tone.wav',a3:'low.wav'}},headers:{'Access-Control-Allow-Origin':'*'}})
  })
  await open(page)
  await edit(page,"s('bd').bank('MyKit')")
  await button(page,'Sample library').click()
  await button(page,'Packs').click()
  await page.getByLabel('Sample source').fill('https://packs.test/strudel.json')
  await button(page,'Load').click()
  await button(page,'Allow origin').click()
  await expect(page.getByText('keys · 2 roots')).toBeVisible()
  await page.getByText('keys · 2 roots').click()
  await expect(page.locator('.packs')).toContainText('a4')
  await expect(page.getByText('Saved in this browser')).toBeAttached()
  expect(requests).toHaveLength(1)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('MyKit')
  expect(requests).toHaveLength(1)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await button(page,'Deny').click()
  await expect(page.locator('.workspace')).toContainText('denied')
  expect(requests).toHaveLength(1)
})

test('a later Arrange sample failure rejects the candidate before the old tempo and graph retire', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const requests = []
    const sampleHost = createSampleHost({ask:()=>true, fetch:url=>{
      requests.push(url)
      return new Response(null,{status:404})
    }})
    const song = {
      id:'song', mode:'arrange', bpm:120, tracks:[{id:'bus',volume:1}],
      patterns:[{id:'src',kind:'code',name:'p',source:'note("c3").s("sine").sustain(1)'}],
      clips:[{id:'a',patternId:'src',trackId:'bus',start:0,length:3840*5,offset:0}],
    }
    try {
      await engine.playSong(song,{sampleHost})
      const candidate = structuredClone(song)
      candidate.patterns[0].source = "samples({late:'https://bad.test/missing.wav'})\nsetcpm(24)\ns(\"<bd late>\")"
      let error
      try { await engine.playSong(candidate,{sampleHost}) } catch(e) { error=e.message }
      const playing = engine.isPlaying()
      const {bpm} = await engine.seek(0)
      return {error,playing,bpm,requests}
    } finally { engine.stop() }
  })
  expect(result).toEqual({error:expect.stringMatching(/late.*404/),playing:true,bpm:120,requests:['https://bad.test/missing.wav']})
})

test('unawaited samples aliases finish before evaluation and a project switch cancels a late response', async ({page}) => {
  await open(page)
  let finish
  const pending = new Promise(resolve=>{ finish=resolve })
  const requests = []
  await page.route('https://slow.test/**',async route=>{
    requests.push(route.request().url())
    await pending
    await route.fulfill({json:{bd:'new.wav'},headers:{'Access-Control-Allow-Origin':'*'}}).catch(()=>{})
  })
  await edit(page,"const load = samples; load('https://slow.test/strudel.json'); s('bd')")
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await button(page,'Allow origin').click()
  await expect.poll(()=>requests.length).toBe(1)
  await expect(page.locator('.readiness')).toHaveText('Loading')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({hasText:'Language'}).click()
  await expect(page.locator('.project-selector')).toContainText('Language')
  finish()
  await expect.poll(()=>page.workers().length).toBe(0)
  await button(page,'Sample library').click()
  await button(page,'Packs').click()
  await expect(page.locator('.packs')).toContainText('0 sounds')
  await expect(page.locator('.packs')).not.toContainText('slow.test')
  expect(requests).toHaveLength(1)
})

test('aliased samples registration waits for the selected audio and discloses escaped speech', async ({page}) => {
  await open(page)
  const requests = []
  await page.route('https://shabda.ndre.gr/**',route=>{
    requests.push(route.request().url())
    const headers = {'Access-Control-Allow-Origin':'*'}
    if (requests.length===1) return route.fulfill({headers,json:{bd:'unavailable.wav'}})
    return route.fulfill({headers,status:404})
  })
  await edit(page,"const load = samples; load('https://shabda.ndre.gr/demo.json'); s('bd')")
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await button(page,'Allow origin').click()
  await expect(page.locator('.workspace')).toContainText(/bd.*404/)
  expect(requests).toEqual(['https://shabda.ndre.gr/demo.json','https://shabda.ndre.gr/unavailable.wav'])
  await edit(page,"samples('https://shabda.ndre.gr/%73peech/hello.json'); s('hello')")
  await page.locator('.run').click()
  await expect(page.getByRole('dialog')).toContainText(/Google Cloud.*hello/)
  await button(page,'Deny').click()
  await expect(page.locator('.workspace')).toContainText('denied')
  expect(requests).toHaveLength(2)
})

test('handoff after a wrap cannot enter an unprepared part of an unlooped candidate', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const left = new Float32Array(800).fill(.125)
    const wav = encodeStereo({ left, right:left, rate:8000, format:'wav' },()=>{})
    const sampleHost = createSampleHost({ask:()=>true, fetch:async url=>{
      if (url.endsWith('broken.wav')) return new Response(null,{status:404})
      while (engine.getTick() > 7680) await new Promise(resolve=>setTimeout(resolve,20))
      return new Response(wav)
    }})
    const song = {
      id:'loop', mode:'arrange', bpm:120, tracks:[{id:'bus',volume:1}],
      patterns:[{id:'src',kind:'code',name:'p',source:'s("hh*4")'}],
      clips:[{id:'a',patternId:'src',trackId:'bus',start:0,length:15360,offset:0}],
      loop:{start:0,end:15360},
    }
    try {
      await engine.playSong(song,{sampleHost,from:12960})
      const candidate = structuredClone(song)
      candidate.loop = null
      candidate.patterns[0].source = "samples({slow:'https://slow.test/tone.wav',broken:'https://slow.test/broken.wav'})\nstack(s(\"slow*16\"),s(\"<bd bd broken bd>\"))"
      let error
      try { await engine.playSong(candidate,{sampleHost}) } catch(e) { error=e.message }
      return { error, playing:engine.isPlaying(), committed:sampleHost.list().length }
    } finally { engine.stop() }
  })
  expect(result).toEqual({error:expect.stringMatching(/still playing|broken.*404/),playing:true,committed:0})
})

test('stateful onsets stay consecutive across scheduler windows, with packs and without', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const counts = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = source=>({
      id:'song', mode:'live', bpm:240, tracks:[{id:'bus',volume:1}],
      patterns:[{id:'src',homeTrackId:'bus',kind:'code',name:'p',source}],
    })
    const output = []
    try {
      await engine.playSong(song("s('bd')"))
      for (const setup of ['', "samples({unused:'https://unused.test/one.wav'})\n"]) {
        await engine.playSong(song(setup+"let counter=0; s(\"hh*16\").onsetsOnly().withValue(v=>({...v,n:++counter}))"))
        async function hit(after) {
          for (let i=0; i<150; i++) {
            // The old graph can still be audible until the scheduled handoff.
            const event = engine.getActiveEvents().find(e=>e.value.s==='hh' && e.start>=after && !e.carried)
            if (event) return event
            await new Promise(resolve=>setTimeout(resolve,20))
          }
          throw Error('Expected another sounding note')
        }
        const first = await hit(0)
        const later = await hit(1)
        output.push([later.value.n-first.value.n,(later.tick-first.tick)/240])
      }
      return output
    } finally { engine.stop() }
  })
  for (const [increments,steps] of counts) expect(increments).toBe(steps)
})

test('a slow pack handoff inside the prepared range resumes at the original counter and rejects excess queue length', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = {
      id:'song', mode:'arrange', bpm:240, tracks:[{id:'bus',volume:1}],
      patterns:[{id:'src',kind:'code',name:'p',source:"s('bd')"}],
      clips:[{id:'a',patternId:'src',trackId:'bus',start:0,length:3840*8,offset:0}],
    }
    try {
      await engine.playSong(song)
      const candidate = structuredClone(song)
      candidate.patterns[0].source = `samples({unused:'https://unused.test/one.wav'})
        let count = 0
        s(\"hh*16\").withValue(v=>{
          if (!count) {
            const until = performance.now() + 300
            while (performance.now() < until) {}
          }
          return {...v,n:++count}
        })`
      await engine.playSong(candidate)
      const start = engine.getTick()
      await new Promise(resolve => setTimeout(resolve,600))
      const hit = engine.getActiveEvents().find(event=>event.value.s==='hh')
      candidate.clips[0].length = 3840*4112
      let error
      try { await engine.playSong(candidate) } catch(e) { error=e.message }
      return { start, count:hit.value.n, tick:hit.tick, error, playing:engine.isPlaying() }
    } finally { engine.stop() }
  })
  expect(result.start).toBeGreaterThanOrEqual(960)
  expect(result.count).toBe(1 + result.tick/240)
  expect(result.error).toContain('4,096 windows')
  expect(result.playing).toBe(true)
})

test('removing the final pack with a later banked clip keeps the previous registry and tempo', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const left = new Float32Array(800).fill(.125)
    const wav = encodeStereo({ left, right:left, rate:8000, format:'wav' },()=>{})
    const sampleHost = createSampleHost({ask:()=>true,fetch:()=>new Response(wav)})
    const song = {
      id:'song', mode:'arrange', bpm:120, tracks:[{id:'bus',volume:1}],
      patterns:[
        {id:'intro',kind:'code',name:'intro',source:"samples({MyKit_bd:'https://kit.test/hit.wav'})\ns(\"hh*4\")"},
        {id:'later',kind:'code',name:'later',source:"s('bd').bank('MyKit')"},
      ],
      clips:[
        {id:'a',patternId:'intro',trackId:'bus',start:0,length:7680,offset:0},
        {id:'b',patternId:'later',trackId:'bus',start:7680,length:7680,offset:0},
      ],
    }
    try {
      await engine.playSong(song,{sampleHost})
      const candidate = structuredClone(song)
      candidate.bpm = 96
      candidate.patterns[0].source = "s(\"hh*4\")"
      let error
      try { await engine.playSong(candidate,{sampleHost}) } catch(e) { error=e.message }
      const registry = sampleHost.list().map(entry=>entry.name)
      const playing = engine.isPlaying()
      const {bpm} = await engine.seek(0)
      return {error,playing,bpm,registry}
    } finally { engine.stop() }
  })
  expect(result).toEqual({error:expect.stringMatching(/MyKit_bd.*missing/),playing:true,bpm:120,registry:['mykit_bd']})
})

test('a delayed Live seek with packs resumes a custom patch without an explicit pitch', async ({page}) => {
  await open(page)
  await page.locator('.cm-content').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { newPatch } = await import('/src/synthPatches.js')
    const song = {
      id:'song', mode:'live', bpm:120, tracks:[{id:'bus',volume:1}],
      patterns:[{id:'p',kind:'code',name:'p',homeTrackId:'bus',source:"s('hh')"}],
      patches:[newPatch('My Pad')],
    }
    try {
      await engine.playSong(song)
      const candidate = structuredClone(song)
      candidate.patterns[0].source = `samples({unused:'https://unused.test/one.wav'})
        let delayed = false
        s('my_pad').slow(8).withValue(v=>{
          if (!delayed) {
            delayed = true
            const until = performance.now() + 350
            while (performance.now() < until) {}
          }
          return v
        })`
      await engine.playSong(candidate, {from: 960})
      await new Promise(resolve=>setTimeout(resolve,850))
      const analyser = engine.getAnalyser()
      const data = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(data)
      const event = engine.getActiveEvents().find(e=>e.value.s==='my_pad')
      return { elapsed:event?.elapsed??0, audible:data.some(x=>Math.abs(x)>.001) }
    } finally { engine.stop() }
  })
  expect(result.elapsed).toBeGreaterThan(.25)
  expect(result.audible).toBe(true)
})
