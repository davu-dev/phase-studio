import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'

function wav(frames = 48000) {
  const b = Buffer.alloc(44 + frames * 2)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(48000, 24)
  b.writeUInt32LE(96000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < 48000; ++i) b.writeInt16LE(Math.sin(i * Math.PI * 440 / 48000) * 24000, 44 + i * 2)
  return { name: 'voice.wav', mimeType: 'audio/wav', buffer: b }
}
const saved = page => expect(page.getByText('Saved in this browser', { exact: true })).toBeVisible()
const library = page => page.getByTitle('Sample library', { exact: true }).click()
const close = page => page.getByRole('button', { name: 'Close', exact: true }).click()
async function load(page, file) {
  await page.getByTitle('Import', { exact: true }).click()
  await page.locator('dialog input[type=file]').setInputFiles(file)
}
async function backup(page, recovery = false) {
  if (!recovery) await page.getByTitle('Export', { exact: true }).click()
  const event = page.waitForEvent('download')
  await page.getByText(recovery ? 'Export backup' : 'Project backup').click()
  const zip = await event
  expect(zip.suggestedFilename()).toMatch(/\.phase\.zip$/)
  return { name: zip.suggestedFilename(), mimeType: 'application/zip', buffer: await readFile(await zip.path()) }
}

test('a large WAV survives reload and restores twice independently in a fresh browser without playback', async ({ page, browser }) => {
  await page.goto('/')
  const file = wav(2_000_001)
  await load(page, file)
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await page.reload()
  await library(page)
  await expect(page.getByText('voice.wav', { exact: true })).toBeVisible()
  await close(page)
  const bundle = await backup(page)
  const fresh = await browser.newPage()
  try {
    await fresh.goto(page.url())
    await saved(fresh)
    await fresh.context().setOffline(true)
    for (const name of ['Language 2', 'Language 3']) {
      await load(fresh, name === 'Language 2' ? bundle : { ...bundle, name: 'Language.phase (1).zip' })
      await expect(fresh.locator('.project-selector')).toHaveText(name)
      await expect(fresh.locator('.readiness')).toHaveText('Ready')
      await saved(fresh)
    }
    await library(fresh)
    await fresh.getByRole('button', { name: 'Remove voice.wav' }).click()
    await expect(fresh.getByText('voice.wav', { exact: true })).toHaveCount(0)
    await close(fresh)
    await saved(fresh)
    await fresh.locator('.project-selector').click()
    await fresh.locator('.popover button').filter({ hasText: 'Language 2' }).click()
    await library(fresh)
    await expect(fresh.getByText('voice.wav', { exact: true })).toBeVisible()
  } finally {
    await fresh.close()
  }
})

test('duplicate WAVs share a searchable, tagged entry and preview uses the original 48 kHz frames', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.goto('/')
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.sample = [this.buffer.sampleRate, this.buffer.length, this.buffer.getChannelData(0)[50]]
      return start.apply(this, args)
    }
  })
  await load(page, [wav(), { ...wav(), name: 'same.wav' }])
  await library(page)
  await expect(page.getByText('voice.wav', { exact: true })).toHaveCount(1)
  await expect(page.getByText('same.wav', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => window.sample)).toBeUndefined()
  await page.getByRole('button', { name: 'Preview voice.wav' }).click()
  await expect.poll(() => page.evaluate(() => window.sample)).toEqual([48000, 48000, expect.any(Number)])
  expect(await page.evaluate(() => window.sample[2])).toBeCloseTo(0.726, 2)
  await page.getByLabel('Tags for voice.wav').fill('vocal, dry')
  await page.getByLabel('Tags for voice.wav').press('Enter')
  await close(page)
  await saved(page)
  await page.reload()
  await library(page)
  const filter = page.getByRole('searchbox')
  await filter.fill('keys')
  await expect(page.getByText('voice.wav', { exact: true })).toHaveCount(0)
  await filter.fill('VOCAL')
  await expect(page.getByText('voice.wav', { exact: true })).toBeVisible()
  expect(await page.locator('dialog').evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
})

async function removeMedia(page) {
  await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const r = indexedDB.open('phase-studio')
      r.onsuccess = () => resolve(r.result)
    })
    const tx = db.transaction('assets', 'readwrite')
    tx.objectStore('assets').clear()
    await new Promise(resolve => { tx.oncomplete = resolve })
    db.close()
  })
}

test('missing audio is labeled offline and only the matching bytes relink it', async ({ page }) => {
  await page.goto('/')
  await load(page, wav())
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await removeMedia(page)
  async function restoreVersion() {
    await page.locator('.project-selector').click()
    await page.getByText('Previous versions', { exact: true }).click()
    await page.getByRole('button', { name: 'Restore revision 1 as copy' }).click()
  }
  await page.reload()
  await restoreVersion()
  await expect(page.locator('dialog .failure')).toContainText(/voice.wav.*offline/i)
  await expect(page.locator('.project-selector')).toHaveText('Language')
  await close(page)
  await library(page)
  await expect(page.locator('dialog')).toContainText('Offline')
  async function relink(file) {
    const event = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: /Relink/ }).click()
    await (await event).setFiles(file)
  }
  await relink(wav(48001))
  await expect(page.locator('dialog .failure')).toContainText(/match/i)
  await relink({ ...wav(), name: 'new-name.wav' })
  await expect(page.getByRole('button', { name: 'Preview voice.wav' })).toBeEnabled()
  await close(page)
  await saved(page)
  await page.reload()
  await restoreVersion()
  await expect(page.locator('.project-selector')).toHaveText('Language restored')
  await saved(page)
  await library(page)
  await expect(page.getByRole('button', { name: 'Preview voice.wav' })).toBeEnabled()
})

test('quota failure after staging original media allows a complete recovery download and retry', async ({ page }) => {
  await page.goto('/')
  await saved(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'revisions' && !window.retry) throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  const file = wav()
  await load(page, file)
  await page.getByText('Unsaved changes', { exact: true }).click()
  const entries = unzipSync((await backup(page, true)).buffer)
  const name = Object.keys(entries).find(key => key.endsWith('.wav'))
  expect(Buffer.from(entries[name]).equals(file.buffer)).toBe(true)
  await page.evaluate(() => { window.retry = true })
  await page.getByRole('button', { name: 'Retry save' }).click()
  await saved(page)
  await page.reload()
  await library(page)
  await expect(page.getByRole('button', { name: 'Preview voice.wav' })).toBeEnabled()
})

test('storage preflight and invalid audio reject a batch before changing the active project', async ({ page }) => {
  await page.goto('/')
  await saved(page)
  const bad = { ...wav(), buffer: wav().buffer.subarray(0, 500) }
  await load(page, [wav(), bad])
  await expect(page.locator('dialog .failure')).toContainText(/wav|length/i)
  await close(page)
  await page.evaluate(() => Object.defineProperty(navigator, 'storage', { value: { estimate: async () => ({ quota: 8, usage: 2 }) } }))
  await load(page, wav())
  await expect(page.locator('dialog .failure')).toContainText(/storage|space/i)
  await close(page)
  await library(page)
  await expect(page.getByText('voice.wav', { exact: true })).toHaveCount(0)
})

test('a stale media writer can keep both versions without attaching its WAV to the other tab', async ({ page, context }) => {
  await page.goto('/')
  await saved(page)
  const other = await context.newPage()
  await other.goto('/')
  await saved(other)
  await load(page, wav())
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await load(other, { ...wav(48001), name: 'other.wav' })
  await other.getByText('Unsaved changes', { exact: true }).click()
  await other.getByRole('button', { name: 'Save as copy' }).click()
  await saved(other)
  await other.reload()
  await library(other)
  await expect(other.getByRole('button', { name: 'Preview other.wav' })).toBeEnabled()
  await expect(other.getByText('voice.wav', { exact: true })).toHaveCount(0)
  await close(other)
  await other.locator('.project-selector').click()
  await other.locator('.popover button').filter({ hasText: /^Language$/ }).click()
  await library(other)
  await expect(other.getByRole('button', { name: 'Preview voice.wav' })).toBeEnabled()
  await expect(other.getByText('other.wav', { exact: true })).toHaveCount(0)
})

test('partial recovery identifies an offline WAV before downloading pending audio and the current draft', async ({ page }) => {
  await page.goto('/')
  await load(page, wav())
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await removeMedia(page)
  await page.reload()
  await saved(page)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError') }
  })
  const second = { ...wav(48001), name: 'pending.wav' }
  await load(page, second)
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('s("hh*2")')
  await page.getByText('Unsaved changes', { exact: true }).click()
  await page.getByRole('button', { name: 'Export backup', exact: true }).click()
  await expect(page.locator('dialog')).toContainText(/voice.wav.*offline/i)
  const prepare = page.getByRole('button', { name: 'Prepare recovery files' })
  await expect(prepare).toBeVisible()
  await prepare.click()
  await expect(page.locator('dialog')).toContainText(/omitted.*voice.wav/i)
  const event = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download recovery ZIP' }).click()
  const zip = await event
  expect(zip.suggestedFilename()).toMatch(/\.recovery\.zip$/)
  const entries = unzipSync(await readFile(await zip.path()))
  expect(new TextDecoder().decode(entries['README.txt'])).toContain('voice.wav')
  const project = JSON.parse(new TextDecoder().decode(entries['project.json'])).project
  expect(project.patterns.find(p => p.id === project.active).source).toBe('s("hh*2")')
  const pending = project.assets.find(a => a.name === 'pending.wav')
  expect(Buffer.from(entries['assets/' + pending.id + '.wav']).equals(second.buffer)).toBe(true)
})

async function startDelayedBackupAndSwitch(page) {
  await page.goto('/')
  await load(page, wav())
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await removeMedia(page)
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args)
      if (tx.mode === 'readonly' && tx.objectStoreNames.contains('assets')) {
        IDBDatabase.prototype.transaction = transaction
        Object.defineProperty(tx, 'oncomplete', {
          set(callback) {
            tx.addEventListener('complete', () => { window.finishRead = callback })
          },
        })
      }
      return tx
    }
  })
  await page.getByTitle('Export', { exact: true }).click()
  await page.getByText('Project backup').click()
  await page.waitForFunction(() => !!window.finishRead)
  await page.locator('.project-selector').click()
  await page.getByText('New project', { exact: true }).click()
  await page.locator('[data-initial]').fill('Other song')
  await page.locator('dialog button[type=submit]').click()
  await expect(page.locator('.project-selector')).toHaveText('Other song')
}

test('a delayed backup failure recovers the original song after switching projects', async ({ page }) => {
  await startDelayedBackupAndSwitch(page)
  await page.evaluate(() => window.finishRead())
  await expect(page.locator('dialog')).toContainText(/voice.wav.*offline/i)
  await page.getByRole('button', { name: 'Prepare recovery files' }).click()
  const event = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download recovery ZIP' }).click()
  const zip = await event
  const entries = unzipSync(await readFile(await zip.path()))
  const project = JSON.parse(new TextDecoder().decode(entries['project.json'])).project
  expect(project.name).toBe('Language')
  expect(project.assets[0].name).toBe('voice.wav')
  expect(zip.suggestedFilename()).toBe('Language.recovery.zip')
  await expect(page.locator('.project-selector')).toHaveText('Other song')
})

test('overlapping backup failures discard the other attempt’s prepared recovery ZIP', async ({ page }) => {
  await startDelayedBackupAndSwitch(page)
  await load(page, { ...wav(48001), name: 'other.wav' })
  await expect(page.locator('dialog')).toHaveCount(0)
  await saved(page)
  await removeMedia(page)
  await page.getByTitle('Export', { exact: true }).click()
  await page.getByText('Project backup').click()
  const prepare = page.getByRole('button', { name: 'Prepare recovery files' })
  const download = page.getByRole('button', { name: 'Download recovery ZIP' })
  await prepare.click()
  await expect(download).toBeVisible()
  await expect(page.locator('dialog')).toContainText(/omitted.*other.wav/i)

  await page.evaluate(() => window.finishRead())
  await expect(page.locator('dialog')).toContainText(/voice.wav.*offline/i)
  await expect(download).toHaveCount(0)
  await prepare.click()
  const event = page.waitForEvent('download')
  await download.click()
  const zip = await event
  const entries = unzipSync(await readFile(await zip.path()))
  const project = JSON.parse(new TextDecoder().decode(entries['project.json'])).project
  expect(project.name).toBe('Language')
  expect(project.assets.map(a => a.name)).toEqual(['voice.wav'])
  expect(zip.suggestedFilename()).toBe('Language.recovery.zip')
})
