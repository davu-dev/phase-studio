import { expect, test } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function enter(page, code) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New project' }).click()
  await page.locator('[data-initial]').fill('Session')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText(code)
}

test('copy, cancel, edit and detach without rewriting a source or doubling Live', async ({ page }) => {
  const raw = '// preserve\nnote("c3 e3").s("keys")'
  await enter(page, raw)
  await button(page, 'Make visual copy').click({ timeout: 3000 })
  await button(page, 'View Code').click()
  const preview = page.getByLabel('Phrase code', { exact: true })
  const before = await preview.inputValue()
  const unsupported = 'note("c3").sometimes(x => x.rev())'
  await preview.fill(unsupported)
  await expect(page.getByRole('dialog')).toContainText('sometimes')
  await button(page, 'Cancel').click()
  await button(page, 'View Code').click()
  await expect(preview).toHaveValue(before)
  await preview.fill('note("c4 ~ g4 c5")')
  await button(page, 'Apply changes').click()
  await button(page, 'View Code').click()
  await preview.fill(unsupported)
  await button(page, 'Keep as code').click()
  await expect(page.locator('.cm-content')).toHaveText(unsupported)
  await page.locator('.file-tab button').first().click()
  await expect(page.locator('.cm-content')).toContainText('preserve')
  await expect(page.locator('.tree-item .muted')).toHaveCount(2)
})

test('capture uses only played onsets after a failed update and stops at the selection boundary', async ({ page }) => {
  await enter(page, 'note("c4 e4 g4 b4").sometimes(x => x.rev())')
  await button(page, 'Make visual copy').click()
  await expect(page.getByRole('dialog')).toContainText('sometimes')
  await button(page, 'Cancel').click()
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect(page.locator('.readout')).toContainText(/00:0[1-9]/)
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note(')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toContainText('Playing')
  await expect(page.locator('.bottom')).toContainText('main.strudel:')
  await button(page, 'Stop (⌘ .)').click()
  await button(page, 'Capture selection').click()
  await page.getByLabel('Start tick').fill('0')
  await page.getByLabel('End tick').fill('960')
  await button(page, 'Create muted copy').click()
  await expect(page.locator('.phrase-heading')).toContainText('1 event · 960 ticks')
  await expect(page.locator('.phrase-muted')).toBeVisible()
})

test('touch-sized visual Arrange placement, undo, independent copy, reload and export', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await enter(page, 's("bd ~ [sd hh] hh")')
  await button(page, 'Arrange').click()
  await button(page, 'Arrange current parts').click()
  await page.locator('.clip').first().click()
  await button(page, 'Edit source').click()
  await button(page, 'Make visual copy').click()
  await button(page, 'View Code').click()
  await page.getByLabel('Phrase code', { exact: true }).fill('s("bd hh")')
  await button(page, 'Apply changes').click()
  await expect(page.locator('.phrase-heading')).toContainText('2 events')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.phrase-heading')).toContainText('4 events')
  await page.locator('.phrase-muted').click()
  await button(page, 'Arrange').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await page.locator('.clip').last().click()
  await button(page, 'Make independent').click()
  await button(page, 'Edit source').click()
  await expect(page.locator('.file-tab.active')).toContainText('copy')
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await page.locator('.clip').last().click()
  await button(page, 'Edit source').click()
  await expect(page.locator('.phrase-heading')).toContainText('4 events')
  await page.getByTitle('Export', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByText('Current file').click()
  expect((await download).suggestedFilename()).toContain('copy.strudel')
})

test('trace separates loop passes, ignores muted tracks, queued starts and abandoned seeks', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = {
      mode: 'arrange', id: 'take', bpm: 120, revision: 7,
      tracks: [{ id: 'channel', volume: 1 }, { id: 'muted', volume: 1, muted: true }],
      patterns: [{ id: 'src', kind: 'code', name: 'part', source: 'note("c4 e4 g4 a4").sometimes(x => x.rev())' }],
      clips: ['channel', 'muted'].map(trackId => ({
        id: trackId + '-clip', patternId: 'src', trackId, start: 3840, length: 3840, offset: 0,
      })),
      loop: { start: 3840, end: 4800 },
    }
    const read = () => engine.getPerformanceTrace(song.id)
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    await engine.playSong(song)
    await sleep(710)
    const before = read()
    const other = engine.getPerformanceTrace('other')
    await engine.seek(4400)
    await sleep(90)
    engine.stop()
    const after = read()
    const pending = engine.playSong(song)
    engine.stop()
    await pending.catch(() => {})
    await sleep(90)
    return {
      passes: before.events.map(e => e.pass), channels: [...new Set(before.events.map(e => e.trackId))],
      after: after.events.map(e => [e.pass, e.tick]), noLeak: other === undefined,
      unchanged: JSON.stringify(after) === JSON.stringify(read()),
    }
  })
  expect(result).toEqual({ passes: [0, 1], channels: ['channel'], after: [[0, 4400]], noLeak: true, unchanged: true })
})

test('reopen an incomplete preview draft or cancel it, then render the visual pattern alone', async ({ page }) => {
  await enter(page, 'note("c3 g3").s("keys")')
  await button(page, 'Make visual copy').click()
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await button(page, 'View Code').click()
  await page.getByLabel('Phrase code', { exact: true }).fill('// unfinished\nnote(')
  await page.reload()
  await button(page, 'View Code').click()
  await expect(page.getByLabel('Phrase code', { exact: true })).toHaveValue('// unfinished\nnote(')
  await button(page, 'Cancel').click()
  await page.locator('.phrase-muted').click()
  await button(page, 'Options for main.strudel').click()
  await button(page, 'Delete').click()
  await page.locator('dialog button[type=submit]').click()
  await expect(page.locator('.file-tab')).toHaveCount(1)
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  await page.locator('.export').click()
  await page.getByRole('button', { name: /Export audio/ }).click()
  await page.getByLabel('Cycles').fill('1')
  const downloading = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const { readFile } = await import('node:fs/promises')
  const data = await readFile(await (await downloading).path())
  expect(data.readUInt32LE(40)).toBe(2 * 44100 * 4)
  expect(data.subarray(44).some(n => n)).toBe(true)
})
