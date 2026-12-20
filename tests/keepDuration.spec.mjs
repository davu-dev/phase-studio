import { test, expect } from '@playwright/test'
import { asWave } from '../src/resample/edit.js'

const button = (page, name) => page.getByRole('button', { name, exact:true })

test('Sound Lab Keep duration toggles the actual pitched audio and survives reopening', async ({ page }) => {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await button(page, 'New blank project').click()
  await page.locator('[data-initial]').fill('Keep Duration session')
  await page.locator('dialog button[type=submit]').click()

  await button(page, 'Sample library').click()
  const rate = 24000
  const pcm = Float32Array.from({ length:rate }, (_, i) => .4*Math.sin(2*Math.PI*220*i/rate))
  const audio = { name:'Duration Tone.wav', mimeType:'audio/wav', buffer:Buffer.from(asWave({ rate, channels:[pcm] })) }
  await page.locator('dialog input[type=file]').setInputFiles(audio)
  await button(page, 'Make instrument').click()
  await expect(page.locator('dialog')).toContainText('confidence')
  await button(page, 'Create instrument').click()

  const toggle = page.getByRole('checkbox', { name:/Keep duration/i })
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('.tuning')).toContainText('A3 1.000 s · A4 0.500 s')
  await page.evaluate(() => {
    window.pitchTest = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.sampleRate === 24000) {
        const y = this.buffer.getChannelData(0)
        let z = 0
        for (let i=3001; i<15001; i++) if (y[i-1]<=0 && y[i]>0) z++
        window.pitchTest.push([this.playbackRate.value, this.buffer.duration, z*2])
      }
      return start.apply(this, args)
    }
  })
  await button(page, 'A4').click()
  await toggle.check()
  await expect(page.locator('.tuning')).toContainText('A3 1.000 s · A4 1.000 s')
  await button(page, 'A4').click()
  const hits = await page.evaluate(() => window.pitchTest)
  expect(hits).toHaveLength(2)
  expect(hits[0][0]).toBeCloseTo(2, 3)
  expect(hits[0][1]).toBe(1)
  expect(hits[0][2]).toBeCloseTo(220, 0)
  expect(hits[1][0]).toBe(1)
  expect(hits[1][1]).toBe(1)
  expect(Math.abs(hits[1][2]-440)).toBeLessThan(6)

  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(page.locator('.project-selector')).toContainText('Keep Duration session')
  if (!(await toggle.isVisible())) await page.getByTitle('Sound Lab', { exact:true }).click()
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(page.locator('.tuning')).toContainText('A3 1.000 s · A4 0.500 s')
})

test('native export uses the same fixed duration and pitch as the keyboard', async ({ page }) => {
  await page.goto('/')
  const take = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { ingestWav, decodeWav } = await import('/src/platform/media.js')
    const { asWave } = await import('/src/resample/edit.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const rate = 24000
    const pcm = Float32Array.from({ length:rate }, (_, i) => .4*Math.sin(2*Math.PI*220*i/rate))
    const { asset, bytes } = await ingestWav(asWave({ rate, channels:[pcm] }), 'Duration.wav')
    const song = createStrudelSet('Duration render',[newFile('Demo.strudel','note("a4 ~ ~ ~").s("duration_tone")')])
    song.assets = [asset]
    song.instruments = [newInstrument(asset,'Duration Tone','duration_tone',220,'tone')]
    const render = async enabled => {
      if (enabled) song.instruments[0].keepDuration = true
      const wav = decodeWav(await renderSample(song,{
        readAsset: () => bytes, range:{ start:0,end:3840 },
      }))
      const y = wav.channelData[0]
      let peak = 0, crossings = 0
      for (let i=Math.round(wav.sampleRate*.64); i<Math.round(wav.sampleRate*.84); i++) {
        peak = Math.max(peak, Math.abs(y[i]))
        if (y[i-1]<=0 && y[i]>0) crossings++
      }
      return { peak, pitch:crossings*5 }
    }
    return { classic:await render(false), fixed:await render(true) }
  })
  expect(take.classic.peak).toBeLessThan(.002)
  expect(take.fixed.peak).toBeGreaterThan(.1)
  expect(Math.abs(take.fixed.pitch-440)).toBeLessThan(12)
})
