import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseMidi, writeMidi } from '../src/midi/file.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const notes = [
  { key: 60, velocity: 81, tick: 0, duration: 1920 },
  { key: 64, velocity: 102, tick: 0, duration: 960 },
]
const demo = {
  tempoMap: [{ tick: 0, bpm: 108 }, { tick: 2880, bpm: 120 }],
  meterMap: [{ tick: 0, numerator: 3, denominator: 4 }, { tick: 2880, numerator: 4, denominator: 4 }],
  length: 6720,
  parts: [
    { name: 'Chords', program: 0, channel: 2, notes },
    { name: 'Break', channel: 10, notes: [{ key: 36, velocity: 92, tick: 0, duration: 240 }] },
  ],
}
const upload = { name: 'Pocket.mid', mimeType: 'audio/midi', buffer: Buffer.from(writeMidi(demo)) }

async function download(page) {
  const pending = page.waitForEvent('download')
  await button(page, 'Download MIDI').click()
  return parseMidi(await readFile(await (await pending).path()))
}

test('MIDI quick action creates an independent editable arrangement and exports MIDI after reload', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Quick actions').click()
  const search = page.getByRole('combobox', { name: 'Find an action, pattern or sound' })
  await search.fill('Import MIDI')
  await search.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Import MIDI' })
  const input = dialog.locator('input[type=file]')
  await input.setInputFiles({ ...upload, buffer: Buffer.from('Invalid MIDI') })
  await expect(dialog.getByRole('alert')).toContainText('MThd')
  await expect(button(page, 'Create project')).toBeDisabled()
  await input.setInputFiles(upload)
  await expect(dialog).toContainText('3 notes · 2 parts')
  await dialog.getByLabel('Voice for Chords').selectOption('flute')
  await expect(dialog.getByLabel('Voice for Break')).toHaveValue('drums')
  await button(page, 'Create project').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(page.locator('.clip')).toHaveCount(2)
  await button(page, 'MIDI files').click()
  await button(page, 'Export MIDI').click()
  const midi = await download(page)
  expect(midi.format).toBe(1)
  expect(midi.parts[0].notes).toEqual(notes)
  expect(midi.parts[1].channel).toBe(10)
  expect(midi.meterMap).toEqual(demo.meterMap)
  expect(midi.tempoMap).toEqual(demo.tempoMap)
  await page.locator('.clip').first().click()
  await button(page, 'Edit source').click()
  await expect(page.locator('.roll-note')).toHaveCount(2)
  await button(page, 'View Code').click()
  await expect(page.getByLabel('Phrase code', { exact: true })).toHaveValue(/flute/)
})

test('compact export menu, import picker and single-track export fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  await page.getByTitle('Export', { exact: true }).click()
  await page.getByRole('button', { name: /Export MIDI/ }).click()
  await expect(page.getByRole('dialog', { name: 'Export MIDI' })).toBeVisible()
  await button(page, 'Import MIDI').click()
  await page.locator('dialog input[type=file]').setInputFiles(upload)
  await expect(page.getByRole('dialog')).toContainText('3 notes')
  expect(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await button(page, 'Create project').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await button(page, 'MIDI files').click()
  await button(page, 'Export MIDI').click()
  await page.getByLabel('MIDI format').selectOption('0')
  expect(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const midi = await download(page)
  expect(midi.format).toBe(0)
  expect(midi.count).toBe(3)
})

test('Live MIDI export can use a real playback pass for a generative pattern', async ({ page }) => {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Generative')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText('note("c4 e4 g4 b4").sometimes(x => x.rev())')
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 15000 })
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await button(page, 'Stop (⌘ .)').click()
  await page.getByTitle('Export', { exact: true }).click()
  await page.getByRole('button', { name: /Export MIDI/ }).click()
  await expect(page.getByRole('dialog')).toContainText('sometimes')
  await expect(button(page, 'Download MIDI')).toBeDisabled()
  await page.locator('dialog').getByLabel('Source').selectOption('pass0')
  const midi = await download(page)
  expect(midi.count).toBeGreaterThanOrEqual(2)
  expect(midi.parts[0].notes.every(n => [60, 64, 67, 71].includes(n.key))).toBe(true)
})

test('general import opens MIDI preview and the revoiced arrangement plays locally', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles({ ...upload, name: 'Keys.midi' })
  const dialog = page.getByRole('dialog', { name: 'Import MIDI' })
  await expect(dialog).toContainText('Keys.midi')
  const voice = dialog.getByLabel('Voice for Chords')
  const patch = voice.locator('optgroup[label="Sound Lab"] option').first()
  await voice.selectOption(await patch.getAttribute('value'))
  await button(page, 'Create project').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 15000 })
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await button(page, 'Stop (⌘ .)').click()
})
