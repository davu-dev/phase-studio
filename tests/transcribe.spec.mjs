import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { encodeStereo } from '../src/engine-encoding.js'
import { createAudioProject } from '../src/project.js'
import { ingestWav } from '../src/platform/media.js'
import { recordEdits } from '../src/record/session.js'
import { packSong } from '../src/studio/bundle.js'
import { applyBatch } from '../src/studio/edits.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function prepare(page, silent = false) {
  const rate = 48000
  const right = Float32Array.from({ length: rate * 1.25 }, (_, frame) => {
    const t = frame / rate
    if (t >= .5 && t < .75) return 0
    return .4 * Math.sin(2 * Math.PI * t * (t < .5 ? 220 : 261.63))
  })
  const blob = encodeStereo({ left: new Float32Array(right.length), right, rate, format: 'wav' }, () => {})
  const buffer = Buffer.from(await blob.arrayBuffer())
  if (silent) buffer.fill(0, 44)
  await page.goto('/')
  await page.locator('.project-selector').click()
  await button(page, 'New audio project').click()
  await page.locator('[data-initial]').fill('Sketch')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles({ name: 'Melody.wav', mimeType: 'audio/wav', buffer })
  await expect(button(page, 'Make instrument')).toBeVisible()
  return buffer
}

async function backup(page) {
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Project backup').click()
  const files = unzipSync(await readFile(await (await download).path()))
  const { project } = JSON.parse(Buffer.from(files['project.json']).toString())
  const wave = Buffer.from(files[Object.keys(files).find(path => path.endsWith('.wav'))])
  return { project, wave }
}

test('review a stereo hum, audition both versions, correct and undo one linked phrase', async ({ page }) => {
  const wave = await prepare(page)
  await button(page, 'Make instrument').click()
  await page.getByLabel('Root frequency (Hz)').fill('220')
  await page.getByLabel('Confirm manual root').check()
  await button(page, 'Create instrument').click()
  await page.getByLabel('Slice pads').selectOption('2')
  const before = await backup(page)
  await button(page, 'Sample library').click()
  await button(page, 'Hum to notes').click()
  const dialog = page.getByRole('dialog', { name: 'Hum to notes' })
  await expect(dialog).toContainText('2 notes')
  await page.evaluate(() => {
    window.humRates = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.sampleRate === 48000) window.humRates.push(this.playbackRate.value)
      return start.apply(this, args)
    }
  })
  await button(page, 'Play original').click()
  await expect.poll(() => page.evaluate(() => window.humRates.length)).toBe(1)
  await page.getByLabel('Instrument', { exact: true }).selectOption('melody')
  await button(page, 'Play notes').click()
  await expect.poll(() => page.evaluate(() => window.humRates.some(r => r > 1.15))).toBe(true)
  await page.getByLabel('Instrument', { exact: true }).selectOption('piano')
  await button(page, 'Play notes').click()
  await expect(button(page, 'Stop notes')).toBeVisible()
  await page.getByLabel('Note 1 pitch').fill('58')
  await page.getByLabel('Note 1 pitch').press('Enter')
  await page.getByLabel('Note 2 start tick').fill('1390')
  await page.getByLabel('Note 2 start tick').press('Enter')
  await page.getByLabel('Timing', { exact: true }).selectOption('240')
  await expect(dialog.getByText('1440', { exact: true })).toBeVisible()
  await page.getByLabel('Timing', { exact: true }).selectOption('0')
  await expect(page.getByLabel('Note 2 start tick')).toHaveValue('1390')
  await page.setViewportSize({ width: 360, height: 760 })
  expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 860 })
  await button(page, 'Insert notes').click()
  await expect(page.getByLabel('Voice', { exact: true })).toHaveValue('piano')
  const after = await backup(page)
  expect(after.wave.equals(wave)).toBe(true)
  expect(after.project.instruments).toEqual(before.project.instruments)
  const [part] = after.project.patterns
  expect(part.phrase.events.map(e => e.midi)).toEqual([58, 60])
  expect(part.phrase.events[1].tick).toBe(1390)
  expect(after.project.clips[0].patternId).toBe(part.id)
  await button(page, 'Undo project edit').click()
  const undone = await backup(page)
  expect(undone.project.patterns).toEqual([])
  expect(undone.project.clips).toEqual([])
  expect(undone.project.instruments).toEqual(before.project.instruments)
  expect(undone.wave.equals(wave)).toBe(true)
})

test('review only the trimmed region and cancel a corrected proposal', async ({ page }) => {
  const wave = await prepare(page)
  await button(page, 'Place at playhead').click()
  const offset = page.getByLabel('Offset in frames')
  await offset.fill('36000')
  await offset.press('Enter')
  await button(page, 'Hum to notes').click()
  await expect(page.getByLabel('Note 1 pitch')).toHaveValue('60')
  await expect(page.getByLabel('Note 2 pitch')).toHaveCount(0)
  await button(page, 'Remove note 1').click()
  await expect(button(page, 'Insert notes')).toBeDisabled()
  await button(page, 'Reset notes').click()
  await expect(page.getByLabel('Note 1 pitch')).toHaveValue('60')
  await page.getByLabel('Note 1 pitch').fill('67')
  await page.getByLabel('Note 1 pitch').press('Enter')
  await button(page, 'Cancel').click()
  const after = await backup(page)
  expect(after.project.patterns).toEqual([])
  expect(after.project.clips).toHaveLength(1)
  expect(after.project.clips[0].offset).toBe(36000)
  expect(after.wave.equals(wave)).toBe(true)
})

test('silence and cancel leave the source untouched', async ({ page }) => {
  const wave = await prepare(page, true)
  await button(page, 'Hum to notes').click()
  await expect(page.locator('dialog')).toContainText('No steady notes')
  await expect(button(page, 'Insert notes')).toBeDisabled()
  await button(page, 'Cancel').click()
  const after = await backup(page)
  expect(after.project.patterns).toEqual([])
  expect(after.wave.equals(wave)).toBe(true)
})

test('a recorded tempo change keeps the inserted melody aligned with the source clip', async ({ page }) => {
  const song = createAudioProject('Tempo change')
  const rate = 48000
  const data = [Float32Array.from({ length: rate }, (_, i) => .4 * Math.sin(2 * Math.PI * 220 * i / rate))]
  const wav = encodeStereo({ data, rate, format: 'wav', normalize: false })
  const recording = await ingestWav(await wav.arrayBuffer(), 'Held note.wav')
  const tempoMap = [{ seconds: 0, cycle: 0, cps: .5 }, { seconds: .5, cycle: .25, cps: 1 }]
  const { edits } = recordEdits(song, [{
    ...recording, id: 'vocal', projectId: song.id, trackId: 'lead', bpm: 120, start: 960,
    frames: rate, sampleRate: rate, tempoMap,
  }])
  const recorded = applyBatch(song, { projectId: song.id, revision: song.revision, edits })
  const bundle = await packSong(recorded, () => recording.bytes)
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Tempo.phase.zip', mimeType: 'application/zip', buffer: Buffer.from(await bundle.arrayBuffer()),
  })
  await page.locator('.clip').click()
  await button(page, 'Hum to notes').click()
  await expect(page.getByLabel('Note 1 duration')).toHaveValue('2880')
  await button(page, 'Insert notes').click()
  const { project } = await backup(page)
  expect(project.takes[0].tempoMap).toEqual(tempoMap)
  expect(project.patterns[0].phrase.events[0].duration).toBe(1920)
  expect(project.clips.map(c => [c.start, c.length])).toEqual([[960, 1920], [960, 1920]])
})
