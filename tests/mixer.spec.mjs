import { test, expect } from '@playwright/test'

test('shared sends stay on their orbit pair and post-fader keys duck only while audible', async ({ page }) => {
  await page.goto('/')
  const pcm = await page.evaluate(async () => {
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { renderSong } = await import('/src/engine.js')
    const song = createStrudelSet('Routing', [
      newFile('key', 's("sin ~ ~ ~").note("a3").clip(.4).orbit(1)'),
      newFile('lead', 's("sin").note("a4").orbit(0)'),
    ])
    const [key, lead] = song.tracks
    const render = async () => {
      const wav = await renderSong(song, { channels: 4, normalize: false, range: { start:0, end:3840 } })
      const data = new Int16Array(await wav.arrayBuffer(), 44)
      function rms(ch, start, end) {
        let energy = 0
        for (let i = Math.round(start*44100); i < Math.round(end*44100); i++) energy += data[4*i+ch]**2
        return Math.sqrt(energy / ((end-start)*44100))
      }
      return { lead:rms(0,.1,.17), late:rms(0,.7,.8), key:rms(2,.1,.17), tail:rms(2,.35,.55) }
    }
    const dry = await render()
    Object.assign(lead, { duckFrom:key.id, duckDepth:1 })
    const duck = await render()
    key.delaySend = .9
    const delay = await render()
    key.delaySend = 0
    key.reverbSend = .9
    const room = await render()
    key.muted = true
    const mute = await render()
    key.muted = false
    lead.solo = true
    return {dry, duck, delay, room, mute, solo:await render()}
  })
  expect(pcm.dry.key).toBeGreaterThan(100)
  expect(pcm.dry.tail).toBe(0)
  expect(pcm.duck.lead).toBeLessThan(pcm.dry.lead * .7)
  expect(pcm.duck.late).toBeCloseTo(pcm.dry.late, 1)
  for (const wet of [pcm.delay, pcm.room]) {
    expect(wet.tail).toBeGreaterThan(1)
    expect(wet.late).toBeCloseTo(pcm.dry.late, 1)
  }
  for (const quiet of [pcm.solo, pcm.mute]) expect(quiet).toEqual({...pcm.dry, key:0})
})

test('Strudel bus receivers listen to another file only when routed, with sender and receiver faders', async ({ page }) => {
  await page.goto('/')
  const peaks = await page.evaluate(async () => {
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { renderSong } = await import('/src/engine.js')
    const song = createStrudelSet('Send', [
      newFile('source', 's("sin").note("a4").bus(5).dry(0)'),
      newFile('return', 's("bus:5").orbit(1)'),
      newFile('control', 's("sin").note("c3").orbit(0)'),
    ])
    const [source, receiver] = song.tracks
    const peak = async () => {
      const wav = await renderSong(song, { channels:4, normalize:false, range:{ start:0, end:3840 } })
      const data = new Int16Array(await wav.arrayBuffer(), 44)
      return data.reduce((max,v,i) => i%4===2 ? Math.max(Math.abs(v),max) : max,0)
    }
    const local = await peak()
    receiver.busFrom = source.id
    const shared = await peak()
    source.volume /= 2
    const half = await peak()
    receiver.volume /= 2
    const quarter = await peak()
    source.muted = true
    return {local,shared,half,quarter,muted:await peak()}
  })
  expect(peaks.local).toBe(0)
  expect(peaks.shared).toBeGreaterThan(100)
  expect(peaks.half / peaks.shared).toBeCloseTo(.5, 2)
  expect(peaks.quarter / peaks.shared).toBeCloseTo(.25, 2)
  expect(peaks.muted).toBe(0)
})

test('edit FX during playback, undo a routing change and reopen the saved mix', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.getByText('Mixer', { exact:true }).click()
  const fx = page.getByTitle('Sends and routing for piano.strudel')
  await fx.click()
  const send = page.getByLabel('piano.strudel reverb send')
  await send.press('End')
  await expect(send).toHaveValue('1')
  const key = page.getByLabel('piano.strudel duck from')
  await key.selectOption({ index:1 })
  await expect(page.getByLabel('piano.strudel duck depth')).toBeEnabled()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.keyboard.press('Control+z')
  await expect(key).toHaveValue('')
  await page.locator('.stop').click()
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Saved in this browser', { exact:true })).toBeVisible()
  await page.reload()
  await page.getByText('Mixer', { exact:true }).click()
  await fx.click()
  await expect(send).toHaveValue('1')
})

test('live bus routing and sender mute change sounding voices without restarting the transport', async ({page}) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  const played = await page.evaluate(async () => {
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { playSong, setMix, getAnalyser, stop } = await import('/src/engine.js')
    const song = createStrudelSet('Live', [
      newFile('source', 's("sin").note("a4").bus(5).dry(0)'),
      newFile('return', 's("bus:5")'),
    ])
    const [key, target] = song.tracks
    try {
      await playSong(song)
      const tap = getAnalyser()
      const samples = new Float32Array(tap.fftSize)
      async function mix(on, level) {
        const levels = { [key.id]:level, [target.id]:1 }
        setMix(levels, [key, { ...target, busFrom:on ? key.id : null }])
        const deadline = performance.now() + 1500
        do {
          await new Promise(resolve => setTimeout(resolve, 50))
          tap.getFloatTimeDomainData(samples)
          const audible = samples.some(value => Math.abs(value) > .001)
          if (audible === Boolean(on && level)) return audible
        } while (performance.now() < deadline)
        throw Error('Live bus output did not settle.')
      }
      return [await mix(true,1), await mix(true,0), await mix(true,1), await mix(false,1), await mix(true,1)]
    } finally { stop() }
  })
  expect(played).toEqual([true,false,true,false,true])
  await page.waitForTimeout(130)
  expect(errors).toEqual([])
})

test('a narrow Strudel mixer exposes routed buses without allowing feedback', async ({page}) => {
  await page.goto('/')
  await page.setViewportSize({ width:375, height:740 })
  await page.getByText('Mixer', {exact:true}).click()
  await page.getByTitle('Sends and routing for piano.strudel').click()
  const source = page.getByLabel('piano.strudel receive buses from')
  await source.selectOption({ label:'main.strudel' })
  expect(await page.locator('.mixer').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.getByTitle('Sends and routing for main.strudel').click()
  const disabled = page.getByLabel('main.strudel receive buses from').locator('option').filter({hasText:'piano.strudel'})
  await expect(disabled).toBeDisabled()
})

test('duckorbit crosses files, keeps unrelated outputs separate and FX lanes alter rendered notes after seeking', async ({page}) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const {createStrudelSet, newFile} = await import('/src/project.js')
    const {renderSong} = await import('/src/engine.js')
    const song = createStrudelSet('Shared orbits', [
      newFile('trigger','note("a2").s("sine").orbit(1).duckorbit(0).duckattack(.45).duckdepth(1)'),
      newFile('pad','note("a4*4").s("sine").orbit(0)'),
    ])
    async function render(start=0) {
      const blob = await renderSong(song,{channels:4,normalize:false,range:{start,end:3840}})
      const pcm = new Int16Array(await blob.arrayBuffer(),44)
      function rms(ch, t) {
        let energy = 0
        for (let i = Math.round(t*44100); i < Math.round((t+.04)*44100); i++) energy += pcm[4*i+ch]**2
        return Math.sqrt(energy/1764)
      }
      return {early:rms(0,.05), late:rms(0,.58), key:rms(2,.05)}
    }
    const ducked = await render()
    song.patterns[0].source = 'note("a2").s("sine").orbit(1)'
    const plain = await render()
    song.lanes.push({id:'lane',targetId:song.tracks[1].id, parameter:'postgain',points:[
      {tick:0,value:1,curve:'hold'},{tick:960,value:0,curve:'hold'},{tick:1920,value:1,curve:'hold'},
    ]})
    return {ducked, plain, automated:await render(), seek:await render(960)}
  })
  expect(result.plain.early).toBeGreaterThan(100)
  expect(result.ducked.early).toBeLessThan(result.plain.early * .3)
  expect(result.ducked.late).toBeCloseTo(result.plain.late, 0)
  expect(result.ducked.key).toBeCloseTo(result.plain.key, 0)
  expect(result.automated.late).toBeLessThan(5)
  expect(result.seek.early).toBeLessThan(5)
  expect(result.seek.late).toBeGreaterThan(100)
})

test('draw, save and clear a Strudel FX lane, including reload and undo', async ({page}) => {
  await page.goto('/')
  async function open() {
    await page.getByText('Mixer',{exact:true}).click()
    await page.getByTitle('Sends and routing for piano.strudel').click()
    await page.getByText('Automate FX',{exact:true}).click()
  }
  await open()
  const dialog = page.getByRole('dialog',{name:'Strudel FX automation'})
  await dialog.getByLabel('Effect parameter').selectOption('room')
  await dialog.getByText('Add point').click()
  await dialog.getByLabel('Value',{exact:true}).fill('.8')
  await dialog.getByText('Apply lane').click()
  await expect(page.getByText('Automate FX · 1')).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Saved in this browser',{exact:true})).toBeVisible()
  await page.reload()
  await page.getByText('Mixer',{exact:true}).click()
  await page.getByTitle('Sends and routing for piano.strudel').click()
  await page.getByText('Automate FX · 1').click()
  await dialog.getByRole('combobox',{name:'Point',exact:true}).selectOption('1')
  await expect(dialog.getByLabel('Value',{exact:true})).toHaveValue('0.8')
  await dialog.getByText('Clear lane').click()
  await expect(page.getByText('Automate FX',{exact:true})).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(page.getByText('Automate FX · 1')).toBeVisible()
})

test('a future DJ filter leaves the beginning of the shared orbit dry', async ({page}) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const {createStrudelSet,newFile} = await import('/src/project.js')
    const {renderSong} = await import('/src/engine.js')
    async function energy(control) {
      const song = createStrudelSet('Orbit filter', [
        newFile('pad','note("a2*4").s("sine").orbit(0)'),
        newFile('control','note("~ a3").s("sine").gain(.001).orbit(0)' + control),
      ])
      const blob = await renderSong(song, {normalize:false,range:{start:0,end:3840}})
      const pcm = new Int16Array(await blob.arrayBuffer(),44)
      return [.1,1.35].map(t => {
        const at = Math.round(t*44100)*2
        return pcm.subarray(at,at+4096).reduce((s,v) => s + v*v,0)
      })
    }
    return {dry:await energy(''), dj:await energy('.djf(.99)')}
  })
  expect(result.dry[0]).toBeGreaterThan(0)
  expect(result.dj[0] / result.dry[0]).toBeCloseTo(1,2)
  expect(result.dj[1]).toBeLessThan(result.dry[1]*.1)
})
