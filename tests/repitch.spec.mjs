import { test, expect } from '@playwright/test'
import { encodeStereo } from '../src/engine-encoding.js'

test('Alt-drag, repeated edits, undo, shortcuts and overlap lanes preserve separate audio clips', async ({ page }) => {
  const button = name => page.getByRole('button', { name, exact: true })
  const rate = 48000
  const left = Float32Array.from({ length: rate * 2 }, (_, i) => .4 * Math.sin(i * 2 * Math.PI * 220 / rate))
  const blob = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
  await page.addInitScript(() => localStorage.setItem('phase.tour', 'done'))
  await page.goto('/')
  await page.locator('.project-selector').click()
  await button('New audio project').click()
  await page.locator('[data-initial]').fill('Edge modes')
  await page.locator('dialog button[type=submit]').click()
  await button('Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Sine.wav', mimeType: 'audio/wav', buffer: Buffer.from(await blob.arrayBuffer()),
  })
  await button('Place at playhead').click()
  const modes = page.getByRole('group', { name: 'Audio edge mode' })
  const clip = page.locator('.clip').first()
  const length = page.getByLabel('Length in beats', { exact: true })
  await expect(modes.getByText('Trim')).toHaveAttribute('aria-pressed', 'true')
  await expect(length).toHaveValue('4')
  await button('Zoom in').click()
  const edge = await clip.locator('.resize-edge').boundingBox()
  const dx = (await clip.boundingBox()).width
  const at = edge.x + edge.width / 2, y = edge.y + edge.height / 2
  await page.mouse.move(at, y)
  await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(at + dx, y, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(modes.getByText('Repitch')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.region-speed output')).toContainText('0.5× · -12 st')
  await expect(length).toHaveValue('8')
  await length.fill('2')
  await length.press('Enter')
  await expect(page.locator('.region-speed output')).toContainText('2× · +12 st')
  await button('Undo project edit').click()
  await expect(length).toHaveValue('8')
  await clip.press('Shift+r')
  await expect(modes.getByText('Trim')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.region-speed output')).toContainText('1× · 0 st')
  await modes.getByText('Loop').click()
  await expect(button('Loop audio')).toHaveAttribute('aria-pressed', 'true')
  await clip.press('r')
  await expect(page.locator('.clip')).toHaveCount(2)
  const lane = page.locator('.track-lane').filter({ has: page.locator('.clip') })
  const before = (await lane.boundingBox()).height
  await page.getByLabel('Start bar', { exact: true }).fill('1')
  await page.getByLabel('Start bar', { exact: true }).press('Enter')
  await expect.poll(async () => (await lane.boundingBox()).height).toBeGreaterThan(before * 1.9)
  await modes.getByText('Repitch').click()
  await expect(page.locator('.region-speed output')).toContainText('0.5× · -12 st')
  await clip.click()
  await expect(modes.getByText('Loop')).toHaveAttribute('aria-pressed', 'true')
})

test('audio render plays one pass at the requested duration and pitch, even after a split or seek', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { ingestWav, decodeWav } = await import('/src/platform/media.js')
    const { newRegion, resizeRegion, splitRegion } = await import('/src/sampler/regions.js')
    const rate = 44100
    const left = Float32Array.from({length: rate * 2}, (_, i) =>
      .4 * Math.sin(2 * Math.PI * (i < rate ? 220 : 440) * i / rate))
    const wave = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
    const { asset, bytes } = await ingestWav(await wave.arrayBuffer(), 'Sine.wav')
    const original = newRegion('a', asset, 'voice', 0, 120)
    const resize = n => ({ ...original, ...resizeRegion(original, asset, 120, n, 'repitch') })
    const long = resize(7680), short = resize(1920)
    async function render(clips, range) {
      const song = { mode: 'arrange', bpm: 120, patterns: [], tracks: [{ id: 'voice', volume: .2 }], assets: [asset], clips }
      const blob = await renderSong(song, { readAsset: () => bytes, range })
      const { channelData: [mix] } = decodeWav(await blob.arrayBuffer())
      const pitch = start => {
        let hits = 0
        for (let i = start; i < start + rate / 4; i++) if (mix[i] <= 0 && mix[i+1] > 0) hits++
        return hits * 4
      }
      return [mix.length / rate, pitch(1102), pitch(mix.length - rate / 4 - 1102)]
    }
    return [
      await render([long]), await render([short]),
      await render(splitRegion(long, 2400, 'b', asset, 120)),
      await render([long], { start: 4320, end: 6240 }),
    ]
  })
  for (const [i, [seconds, low, high]] of [[4,110,220], [1,440,880], [4,110,220], [1,220,220]].entries()) {
    expect(result[i][0]).toBe(seconds)
    expect(Math.abs(result[i][1]-low)).toBeLessThanOrEqual(4)
    expect(Math.abs(result[i][2]-high)).toBeLessThanOrEqual(4)
  }
})

test('live playback and a resumed source seek use the same repitch speed as the render', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const started = await page.evaluate(async () => {
    const { playSong, seek, stop } = await import('/src/engine.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { ingestWav } = await import('/src/platform/media.js')
    const { newRegion, resizeRegion } = await import('/src/sampler/regions.js')
    const rate = 48000
    const left = Float32Array.from({ length: rate * 2 }, (_, i) => .1 * Math.sin(i * 2 * Math.PI * 440 / rate))
    const wave = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
    const { asset, bytes } = await ingestWav(await wave.arrayBuffer(), 'Tone.wav')
    const clip = newRegion('a', asset, 'voice', 0, 120)
    Object.assign(clip, resizeRegion(clip, asset, 120, 7680, 'repitch'))
    const song = { mode: 'arrange', bpm: 120, patterns: [], tracks: [{ id: 'voice', volume: .1 }], assets: [asset], clips: [clip] }
    const seen = []
    const prototype = AudioBufferSourceNode.prototype
    const { start } = prototype
    prototype.start = function (when, offset) {
      if (this.buffer?.length === left.length) {
        // Playback and seek are in source seconds even for a different device rate.
        const ratio = this.buffer.sampleRate / rate
        seen.push([+(this.playbackRate.value * ratio).toFixed(5), +(offset * ratio).toFixed(5), this.loop])
      }
      return start.apply(this, arguments)
    }
    try {
      await playSong(song, { readAsset: () => bytes })
      await seek(1920)
      return seen
    } finally {
      stop()
      prototype.start = start
    }
  })
  expect(started).toEqual([[.5, 0, false], [.5, .5, false]])
})

test('high-rate WAVs keep both channels through the last frame when slowed, split and sought',async({page})=>{
  await page.goto('/')
  const results=await page.evaluate(async()=>{
    const {newRegion,resizeRegion,regionAt,scheduleRegion,splitRegion}=await import('/src/sampler/regions.js')
    const results=[]
    for(const sampleRate of [48000,96000]){
      const ctx=new OfflineAudioContext(2,44100*3,44100)
      const buf=ctx.createBuffer(2,sampleRate,sampleRate)
      for(let c=0;c<2;c++){
        const channel=buf.getChannelData(c)
        for(let i=0;i<sampleRate;i++) channel[i]=(c===0?1:-1)*(.2+i/sampleRate*.6)
      }
      const asset={sampleRate,frames:sampleRate,id:'input'}
      const original=newRegion('a',asset,'voice',0,120)
      const clip={...original,...resizeRegion(original,asset,120,7680,'repitch')}
      const parts=splitRegion(clip,3400,'b',asset,120)
      let copies=0
      for(const part of parts){
        const from=Math.max(part.start,1920)
        scheduleRegion(ctx,buf,regionAt(part,asset,from,120),(from-1920)/1920,ctx.destination,()=>copies++)
      }
      const audio=await ctx.startRendering()
      const channels=[]
      for(let c=0;c<2;c++){
        const data=audio.getChannelData(c)
        // Check each render quantum, including the splice and last partial
        // block. Native resamplers smooth the individual samples at a cut.
        let largest=0
        for(let i=0;i<data.length;i+=128){
          const block=data.subarray(i,i+128)
          const mean=block.reduce((sum,x)=>sum+x,0)/block.length
          const time=(i+(block.length-1)/2)/44100
          const expected=(c===0?1:-1)*(.2+((1+time)/4)*.6)
          largest=Math.max(largest,Math.abs(mean-expected))
        }
        channels.push([largest,data.at(-1)])
      }
      results.push({copies,channels})
    }
    return results
  })
  for(const {copies,channels} of results){
    expect(copies).toBe(1)
    for(const [error,tail] of channels) {
      expect(error).toBeLessThan(.025)
      expect(Math.abs(tail)).toBeGreaterThan(.01)
    }
  }
})
