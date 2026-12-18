import { expect, test } from '@playwright/test'
import { createAudioProject } from '../src/project.js'
import { ingestWav } from '../src/platform/media.js'
import { encodeStereo } from '../src/engine-encoding.js'
import { packSong } from '../src/studio/bundle.js'
import { applyBatch } from '../src/studio/edits.js'
import { takeEdits } from '../src/record/comp.js'

async function alternateTakes() {
  let song = createAudioProject('Vocal takes')
  song.bpm = 120
  song.tracks = [{ id: 'voice', name: 'Voice', color: '#ace', muted: false, solo: false, volume: 1, pan: 0, outputId: 'master' }]
  const media = new Map()
  for (const hz of [220, 330]) {
    const rate = 48000
    const data = [Float32Array.from({ length: 2 * rate }, (_, i) => .2 * Math.sin(2 * Math.PI * hz * i / rate))]
    const wav = encodeStereo({ data, rate, format: 'wav', normalize: false })
    const { asset, bytes } = await ingestWav(await wav.arrayBuffer(), hz + '.wav')
    media.set(asset.id, bytes)
    const { edits } = takeEdits(song, { id: 'voice-' + hz, asset, trackId: 'voice', start: 0 })
    edits.unshift({ type: 'add', targetId: song.id, payload: { asset } })
    song = applyBatch(song, { projectId: song.id, revision: song.revision, edits })
  }
  const bundle = await packSong(song, id => media.get(id))
  return { name: 'Takes.phase.zip', mimeType: 'application/zip', buffer: Buffer.from(await bundle.arrayBuffer()) }
}

test('audition and comp a selected range, undo the edit and reuse the trimmed take', async ({ page }) => {
  const button = name => page.getByRole('button', { name, exact: true })
  const clips = page.locator('.clip')
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles(await alternateTakes())
  await expect(clips).toHaveCount(1)
  await page.getByTitle('Edit selection').click()
  const start = page.getByLabel('Start beat', { exact: true })
  await start.fill('3')
  await start.press('Enter')
  await clips.click()
  const takes = page.getByLabel('Alternate takes', { exact: true })
  await expect(takes.locator('option:checked')).toContainText('330.wav')
  await takes.selectOption({ index: 0 })
  await button('Audition take').click()
  await expect(button('Stop take audition')).toBeVisible()
  await button('Use take').click()
  await expect(clips).toHaveCount(2)
  await expect(page.getByLabel('Trim start', { exact: true })).toHaveValue('48000')
  await expect(takes.locator('option:checked')).toContainText('220.wav')
  await button('Undo project edit').click()
  await expect(clips).toHaveCount(1)
  await button('Redo project edit').click()
  await expect(clips).toHaveCount(2)
  await page.locator('.clip').filter({ hasText: '220' }).click()
  const length = page.getByLabel('Length in beats', { exact: true })
  await length.fill('1')
  await length.press('Enter')
  await expect(page.getByLabel('Trim end', { exact: true })).toHaveValue('72000')
  await button('Loop audio').click()
  await length.fill('2')
  await length.press('Enter')
  await expect(page.getByLabel('Trim end', { exact: true })).toHaveValue('72000')
  for (const width of [1260, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(takes).toBeVisible()
    expect(await page.locator('.region-editor').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
  await button('Send to Sampler').click()
  await expect(page.locator('dialog')).toContainText('220.wav · 0.50 s')
})
