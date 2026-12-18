import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { encodeStereo } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'

async function mappedProject(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await page.locator('.project-selector').click()
  await button('New audio project').click()
  await page.locator('[data-initial]').fill('Mapped input')
  await page.locator('dialog button[type=submit]').click()
  await button('Tempo & meter').click()
  await button('Add meter').click()
  await page.getByLabel('Numerator 1').fill('3')
  await page.getByLabel('Denominator 1').selectOption('8')
  await button('Add tempo').click()
  await page.getByLabel('BPM 1').fill('120')
  await button('Add tempo').click()
  await page.getByLabel('BPM 2').fill('60')
  await button('Apply maps').click()
  return button
}

test('a recorded take and its transcription follow a 3/8 tempo change', async ({ page }) => {
  // Exercise the worklet and real audio clock without opening a microphone.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(new EventTarget(), {
      getUserMedia: async () => {
        const context = new AudioContext()
        await context.resume()
        const source = context.createOscillator()
        const output = context.createMediaStreamDestination()
        source.frequency.value = 220
        source.connect(output)
        source.start()
        window.virtualInput = { context, source, output }
        return output.stream
      },
    }) })
  })
  const button = await mappedProject(page)
  await button('Record audio').click()
  await page.getByLabel('Count-in').selectOption('1')
  await page.getByLabel('Click during take').check()
  await button('Arm input').click()
  await button('Record take').click()
  await expect(page.locator('.take-screen')).toContainText('Counting in')
  await expect(page.locator('.take-recorder')).toContainText(/Bar 2 · Beat [1-3] · 60 BPM/)
  await button('Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await button('Hum to notes').click()
  await expect(page.getByLabel('Note 1 pitch')).toHaveValue('57')
  await button('Insert notes').click()
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Project backup').click()
  const files = unzipSync(await readFile(await (await download).path()))
  const { project } = JSON.parse(Buffer.from(files['project.json']).toString())
  const take = project.takes[0]
  expect(take.tempoMap).toEqual([{ seconds: 0, cycle: 0, cps: .5 }, { seconds: .75, cycle: .375, cps: .25 }])
  const ticks = 1440 + (take.frames / take.sampleRate - .75) * 960
  expect(project.clips.map(c => c.length)).toEqual([Math.ceil(ticks - 1e-8), Math.round(ticks)])
})

test('a WAV exported from bar 2 keeps the exact impulse time after the tempo change', async ({ page }) => {
  const button = await mappedProject(page)
  const left = new Float32Array(96000)
  left[60000] = 1
  const wav = encodeStereo({ left, right: left, rate: 48000, format: 'wav' }, () => {})
  await button('Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Impulse.wav', mimeType: 'audio/wav', buffer: Buffer.from(await wav.arrayBuffer()),
  })
  await button('Place at playhead').click()
  await expect(page.getByLabel('Length in quarter notes')).toHaveValue('2.75')
  await page.getByTitle('Edit selection').click()
  for (const [name, value] of [['End bar', '3'], ['Start bar', '2']]) {
    const field = page.getByLabel(name, { exact: true })
    await field.fill(value)
    await field.press('Enter')
  }
  await page.locator('.export').click()
  await page.getByText('Export audio').click()
  const download = page.waitForEvent('download')
  await button('Export WAV').click()
  const { channelData: [mix], sampleRate } = decodeWav(await readFile(await (await download).path()))
  const peak = mix.reduce((index, value, i) => Math.abs(value) > Math.abs(mix[index]) ? i : index, 0)
  expect(mix.length).toBe(1.5 * sampleRate)
  expect(Math.abs(mix[peak])).toBeGreaterThan(.8)
  // The selected bar starts at 750 ms. The impulse was at 1,250 ms.
  expect(Math.abs(peak - .5 * sampleRate)).toBeLessThanOrEqual(1)
})
