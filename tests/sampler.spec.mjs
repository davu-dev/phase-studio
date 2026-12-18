import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { encodeStereo } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'

async function wav(silent = false) {
  const rate = 48000
  const left = Float32Array.from({ length: rate }, (_, i) => silent ? +(i === 66) : Math.sin(i * Math.PI * 440 / rate))
  const blob = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
  return { name: 'My Hum.wav', mimeType: 'audio/wav', buffer: Buffer.from(await blob.arrayBuffer()) }
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function openMaker(page, transient = false) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Session')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles(await wav(transient))
  await expect(button(page, 'Make instrument')).toBeVisible()
  await button(page, 'Make instrument').click()
}
test('single hum, chord and tail · preview, play and bounce the same sampler', async ({ page }) => {
  await openMaker(page)
  await expect(page.locator('dialog')).toContainText('100% confidence')
  await button(page, 'Create instrument').click()
  await expect(page.getByTitle('Pattern selector')).toHaveText('.s("my_hum")')
  await expect(page.locator('.sampler')).toContainText('A4')
  await page.evaluate(() => {
    window.sampleRates = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer.sampleRate === 48000) window.sampleRates.push(this.playbackRate.value)
      return start.apply(this, args)
    }
  })
  await button(page, 'A3').click()
  await button(page, 'A4').click()
  await expect.poll(() => page.evaluate(() => window.sampleRates.map(v => +v.toFixed(3)))).toEqual([1, 2])
  await button(page, 'Sustain').click()
  for (const key of ['h', 'k', 'p']) await page.keyboard.down(key)
  await expect(page.locator('.key.held')).toHaveCount(3)
  for (const key of ['h', 'k', 'p']) await page.keyboard.up(key)
  await expect(page.locator('.key.held')).toHaveCount(0)
  await button(page, 'Add pattern').click()
  await expect(page.locator('.cm-content')).toContainText('note("[a3,c4,e4]").s("my_hum")')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect.poll(() => page.evaluate(() => window.sampleRates.length)).toBeGreaterThanOrEqual(8)
  await page.locator('.stop').click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note("a3 a4").s("my_hum").release(.03)')
  await page.locator('.export').click()
  await page.getByRole('button', { name: /Export audio/ }).click()
  await page.getByLabel('Cycles').fill('1')
  const file = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const { channelData: [mix], sampleRate } = decodeWav(await readFile(await (await file).path()))
  const { estimateRoot } = await import("../src/sampler/pitch.js")
  for (const [i, hz] of [220, 440].entries()) {
    const measured = estimateRoot(mix.slice((i + 0.1) * sampleRate, (i + 0.9) * sampleRate), sampleRate)
    expect(Math.abs(measured.hz - hz)).toBeLessThan(1)
  }
})

test('weak pitch needs confirmation and slice selectors reach both visual editors', async ({ page }) => {
  await openMaker(page, true)
  await expect(page.locator('dialog')).toContainText(/no steady pitch/i)
  await expect(button(page, 'Create instrument')).toBeDisabled()
  await page.getByLabel('Confirm manual root').check()
  await button(page, 'Create instrument').click()
  await page.getByLabel('Slice pads').selectOption('4')
  await button(page, 'Play my_hum_2').click()
  await page.getByTitle("Code Editor", { exact: true }).click()
  await button(page, 'New pattern').click()
  await button(page, 'Drums').click()
  await page.getByLabel('Lane 1 sound').selectOption('my_hum_2')
  await button(page, 'my_hum_2 step 1').click()
  await button(page, 'New pattern').click()
  await button(page, 'Piano Roll').click()
  await page.getByLabel('Voice', { exact: true }).selectOption('my_hum')
  await button(page, 'Add note').click()
})

test('trim, loop and zoom editing fits a narrow window and remains undoable', async ({ page }) => {
  await openMaker(page)
  await button(page, 'Create instrument').click()
  await expect(page.locator('.sampler canvas')).toBeVisible()
  const trim = page.getByLabel('Trim start', { exact: true })
  const wave = await page.locator('.wave-display').boundingBox()
  await page.mouse.move(wave.x + 8, wave.y + 8)
  await page.mouse.down()
  await page.mouse.move(wave.x + 8 + wave.width / 4, wave.y + 8, { steps: 4 })
  await page.mouse.up()
  expect(+await trim.inputValue()).toBeGreaterThan(11000)
  await button(page, 'Undo project edit').click()
  await expect(trim).toHaveValue('0')
  await button(page, 'Sustain').click()
  await button(page, 'Zoom in').click()
  await expect(page.getByLabel('Waveform position')).toBeVisible()
  await page.getByLabel('Loop start').fill('12000')
  await page.getByLabel('Loop start').press('Enter')
  await button(page, 'Reverse').click()
  await button(page, 'Normalize').click()
  await page.getByLabel('Slice pads').selectOption('4')
  for (const width of [1440, 980, 820, 375, 320]) {
    await page.setViewportSize({ width, height: 820 })
    expect(await page.locator('.lab').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    expect(await page.locator('.sampler-controls button').evaluateAll(buttons =>
      buttons.every(b => b.scrollWidth <= b.clientWidth + 1))).toBe(true)
  }
})

test('offline bundle restore retains the WAV, selector, edited trim and held chord', async ({ page, browser }) => {
  await openMaker(page)
  await button(page, 'Create instrument').click()
  await button(page, 'Sustain').click()
  await page.getByLabel('Trim end', { exact: true }).fill('12000')
  await page.getByLabel('Trim end', { exact: true }).press('Enter')
  await button(page, 'Sound options').click()
  await button(page, 'Rename').click()
  await page.locator('[data-initial]').fill('Warm chord')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Add pattern').click()
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Project backup').click()
  const file = await download
  const buffer = await readFile(await file.path())
  const entries = unzipSync(buffer)
  const [recording] = Object.keys(entries).filter(key => key.endsWith('.wav'))
  expect(Buffer.from(entries[recording]).equals((await wav()).buffer)).toBe(true)

  const fresh = await browser.newPage()
  try {
    await fresh.goto(page.url())
    await expect(fresh.locator('.readiness')).toHaveText('Ready')
    // Warm the locally served engine modules before disabling all networking.
    await fresh.evaluate(async () => {
      const { compileScore } = await import('/src/studio/score.js')
      const { createSynth } = await import('/src/synth.js')
      const { sampleLibrary } = await import('/src/sampler/buffers.js')
      const { openStore } = await import('/src/platform/store.js')
      window.bounce = async () => {
        const store = await openStore()
        const { studio } = await store.start()
        const song = studio.projects.find(p => p.id === studio.current)
        const [p] = song.instruments
        const score = await compileScore(song)
        const events = score.events({ start: 0, end: 960 })
        const ctx = new OfflineAudioContext(1, 48000, 48000)
        let reads = 0
        const library = sampleLibrary(ctx, song, {
          signal: new AbortController().signal,
          readAsset: async id => { reads++; return store.readAsset(id) },
        })
        await library.preload(events)
        const synth = createSynth(ctx, ctx.destination, song.patches, library)
        for (const event of events) synth.trigger(event.value, 0, .6)
        const output = (await ctx.startRendering()).getChannelData(0)
        store.close()
        return {
          name: p.name, slug: p.slug, end: p.trimFrames.end, reads, count: events.length,
          held: output.slice(24000, 27000).some(v => Math.abs(v) > .03),
          released: output.slice(34000).every(v => Math.abs(v) < .0001),
        }
      }
    })
    await fresh.context().setOffline(true)
    await fresh.getByTitle('Import', { exact: true }).click()
    await fresh.locator('dialog input[type=file]').setInputFiles({
      name: file.suggestedFilename(), mimeType: 'application/zip', buffer,
    })
    await expect(fresh.locator('.project-selector')).toHaveText('Session')
    await expect(fresh.getByText('Saved in this browser', { exact: true })).toBeVisible()
    expect(await fresh.evaluate(() => window.bounce())).toEqual({
      name: 'Warm chord', slug: 'my_hum', end: 12000, reads: 1, count: 3, held: true, released: true,
    })
  } finally {
    await fresh.close()
  }
})

test('one-shots, reverse, loop seams, ADSR release and panning operate on actual PCM', async ({ page }) => {
  await page.goto('/')
  const measured = await page.evaluate(async () => {
    const { sampleVoice } = await import('/src/sampler/voice.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const { createSynth } = await import('/src/synth.js')
    const rate = 48000
    const p = newInstrument({ id: 'a', frames: rate, sampleRate: rate }, 'Hum', 'hum', 220, 'i')
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: rate, sampleRate: rate })
    const wave = buffer.getChannelData(0)
    for (let i = 0; i < rate; i++) wave[i] = .25 * Math.sin(i * 2 * Math.PI * 220 / rate)
    const peak = signal => signal.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
    const ctx = new OfflineAudioContext(2, rate, rate)
    const synth = createSynth(ctx, ctx.destination, [], {
      instruments: new Map([['hum', p]]), buffers: new Map([['a', buffer]]),
    })
    synth.trigger({ s: 'hum', note: 'a4', pan: 0, gain: .5 }, 0, .05)
    const mix = await ctx.startRendering()
    const left = mix.getChannelData(0)
    const duration = left.findLastIndex(v => Math.abs(v) > .00001) / rate
    const right = peak(mix.getChannelData(1))

    const held = new OfflineAudioContext(1, rate, rate)
    const loop = sampleVoice(held, buffer, { ...p, mode: 'sustain',
      loopFrames: { start: 1100, end: 6227 }, crossfadeFrames: 240,
    }, {})
    loop.output.connect(held.destination)
    loop.release()
    const released = (await held.startRendering()).getChannelData(0)
    const seam = new OfflineAudioContext(1, rate, rate)
    const sustain = sampleVoice(seam, buffer, { ...p, mode: 'sustain',
      loopFrames: { start: 1100, end: 6227 }, crossfadeFrames: 240,
    }, { duration: .6 })
    sustain.output.connect(seam.destination)
    const output = (await seam.startRendering()).getChannelData(0)
    let jump = 0
    for (let i = 1; i < output.length; i++) jump = Math.max(jump, Math.abs(output[i] - output[i - 1]))

    const reverse = new OfflineAudioContext(1, rate, rate)
    const marked = reverse.createBuffer(1, rate, rate)
    marked.getChannelData(0)[1000] = .25
    const hit = sampleVoice(reverse, marked, { ...p, normalize: true, reverse: true, trimFrames: { start: 500, end: 6000 } }, {})
    hit.output.connect(reverse.destination)
    const reversed = (await reverse.startRendering()).getChannelData(0)
    return {
      duration, right, left: peak(left), jump, tail: peak(output.slice(.7 * rate)),
      sustain: peak(output.slice(.5 * rate, .6 * rate)), release: peak(released.slice(.15 * rate)),
      beforeRelease: peak(released.slice(400, 2000)), reversed: reversed[4999],
      original: marked.getChannelData(0)[1000],
    }
  })
  expect(measured.duration).toBeCloseTo(.5, 2)
  expect(measured.left).toBeCloseTo(.041, 3)
  expect(measured.right).toBeLessThan(.00001)
  expect(measured.sustain).toBeCloseTo(.25, 3)
  expect(measured.jump).toBeLessThan(.012)
  expect(measured.beforeRelease).toBeCloseTo(.25, 3)
  expect(measured.release).toBeLessThan(.0001)
  expect(measured.tail).toBeLessThan(.0001)
  expect(measured.reversed).toBeCloseTo(1, 4)
  expect(measured.original).toBe(.25)
})

test('missing media is silent and named, including an otherwise silent export', async ({ page }) => {
  await openMaker(page)
  await button(page, 'Create instrument').click()
  await button(page, 'Add pattern').click()
  await removeRecordings(page)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect(page.locator('.toast')).toContainText('My Hum.wav')
  await page.locator('.stop').click()
  expect(await page.evaluate(() => window.fallbacks)).toBe(0)
  await page.locator('.export').click()
  await page.getByRole('button', { name: /Export audio/ }).click()
  await button(page, 'Export WAV').click()
  await expect(page.locator('dialog .failure')).toContainText('My Hum.wav')
})

async function removeRecordings(page) {
  await expect(page.getByText('Saved in this browser', { exact: true })).toBeVisible()
  await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('phase-studio')
      request.onsuccess = () => resolve(request.result)
    })
    const tx = db.transaction('assets', 'readwrite')
    tx.objectStore('assets').clear()
    await new Promise(resolve => { tx.oncomplete = resolve })
    db.close()
    const start = OscillatorNode.prototype.start
    window.fallbacks = 0
    OscillatorNode.prototype.start = function (...args) {
      window.fallbacks++
      return start.apply(this, args)
    }
  })
}

test('relink while playing marks the revision dirty and Update plays restored bytes', async ({ page }) => {
  await openMaker(page)
  await button(page, 'Create instrument').click()
  await button(page, 'Add pattern').click()
  await removeRecordings(page)
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    window.starts = 0
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer.sampleRate === 48000) window.starts++
      return start.apply(this, args)
    }
  })
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  expect(await page.evaluate(() => window.starts)).toBe(0)
  await button(page, 'Sample library').click()
  const file = page.waitForEvent('filechooser')
  await button(page, 'Relink WAV').click()
  await (await file).setFiles(await wav())
  await expect(button(page, 'Make instrument')).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.locator('.readiness')).toHaveText('Playing · Edits pending')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect.poll(() => page.evaluate(() => window.starts)).toBeGreaterThan(0)
  await page.locator('.stop').click()
})

test('successful mixed export keeps all missing recordings visible until dismissed', async ({ page }) => {
  await openMaker(page)
  await button(page, 'Create instrument').click()
  await button(page, 'Add pattern').click()
  await button(page, 'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles({ ...await wav(true), name: 'Click.wav' })
  await page.locator('.recording').filter({ hasText: 'Click.wav' }).getByText('Make instrument').click()
  await page.getByLabel('Confirm manual root').check()
  await button(page, 'Create instrument').click()
  await button(page, 'Add pattern').click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('stack(s("click_2"), note("a3").s("sine"))')
  await page.locator('.export').click()
  await removeRecordings(page)
  await page.getByRole('button', { name: /Export audio/ }).click()
  await page.getByLabel('Cycles').fill('1')
  const download = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  expect((await download).suggestedFilename()).toBe('Session.wav')
  await expect(page.locator('dialog')).toContainText('My Hum.wav')
  await expect(page.locator('dialog')).toContainText('Click.wav')
  await button(page, 'Done').click()
  await expect(page.locator('dialog')).toHaveCount(0)
})

test('rendering a selection preserves a one-shot tail and stops at the selection end', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { ingestWav, decodeWav } = await import('/src/platform/media.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const rate = 48000
    const marker = Float32Array.from({ length: rate }, (_, i) => i > 36000 ? Math.sin(i / 50) : 0)
    const wav = encodeStereo({ left: marker, right: marker, rate, format: 'wav' }, () => {})
    const { asset, bytes } = await ingestWav(await wav.arrayBuffer(), 'tail.wav')
    const instrument = newInstrument(asset, 'My Hum', 'my_hum', 220, 'sampler')
    const song = {
      mode: 'arrange', bpm: 120, tracks: [{ id: 'bus', volume: 1 }], assets: [asset], instruments: [instrument],
      patterns: [{ id: 'p', name: 'Tail', kind: 'code', source: 's("my_hum ~ ~ ~")' }],
      clips: [{ id: 'c', patternId: 'p', trackId: 'bus', start: 0, length: 3840, offset: 0 }],
    }
    const mix = await renderSong(song, { range: { start: 1440, end: 1680 }, readAsset: async () => bytes })
    const { frames, channelData } = decodeWav(new Uint8Array(await mix.arrayBuffer()))
    return { frames, audible: channelData[0].slice(1000, 5000).some(v => Math.abs(v) > .5) }
  })
  expect(result).toEqual({ frames: 5513, audible: true })
})

test('local visual audition applies clip on both first decode and cached one-shots',async({page})=>{
  await openMaker(page)
  await expect(page.locator('dialog')).toContainText('100% confidence')
  await button(page,'Create instrument').click()
  await page.getByTitle('Code Editor',{exact:true}).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('s("my_hum*4").clip(.125)')
  await button(page,'Make visual copy').click()
  await page.evaluate(()=>{
    const start = AudioBufferSourceNode.prototype.start,stop = AudioBufferSourceNode.prototype.stop
    window.auditionStops = []
    AudioBufferSourceNode.prototype.start = function(time,...rest) {
      this.onset = time
      return start.call(this,time,...rest)
    }
    AudioBufferSourceNode.prototype.stop = function(time) {
      if (this.buffer?.sampleRate===48000) window.auditionStops.push(time-this.onset)
      return stop.call(this,time)
    }
  })
  for (let i=0;i<2;i++) {
    await button(page,'Audition my_hum').click()
    await expect.poll(()=>page.evaluate(()=>window.auditionStops.length)).toBeGreaterThan(i)
    // Quarter-note gate at one eighth length, plus 80 ms release and 10 ms node cleanup.
    const duration = await page.evaluate(()=>window.auditionStops.at(-1))
    expect(duration).toBeCloseTo(.1525,4)
  }
})

test('capture of a played pad prompts for replay when Sound Lab changes its slice',async({page})=>{
  await openMaker(page)
  await expect(page.locator('dialog')).toContainText('100% confidence')
  await button(page,'Create instrument').click()
  await page.getByLabel('Slice pads').selectOption('2')
  await page.getByTitle('Code Editor',{exact:true}).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note("a4").s("my_hum_2")')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.stop').click()
  await page.getByTitle('Sound Lab',{exact:true}).click()
  await page.getByLabel('Slice pads').selectOption('4')
  await page.getByTitle('Code Editor',{exact:true}).click()
  await button(page,'Capture selection').click()
  await button(page,'Create muted copy').click()
  await expect(page.locator('dialog')).toContainText(/settings changed.*play again/i)
  await button(page,'Close').click()
  await page.locator('.run').click()
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.stop').click()
  await button(page,'Capture selection').click()
  await button(page,'Create muted copy').click()
  await expect(page.locator('.roll-note')).toHaveCount(1)
})
