import { test, expect } from '@playwright/test'

test('search, open an inert example, save it, and reload its link for review', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).first().click()
  await page.getByLabel('Search patterns and collections').fill('Glass')
  await page.getByRole('button', { name: /Glass steps/ }).click()
  await page.getByRole('button', { name: 'Open as new project' }).click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).first().click()
  await page.getByRole('button', { name: 'Current file', exact: true }).click()
  await page.getByRole('button', { name: 'Save to collection' }).click()
  await expect(page.getByText('Pattern saved in this browser')).toBeVisible()
  await page.getByRole('button', { name: 'Phase link' }).click()
  const url = await page.getByLabel('Pattern link').inputValue()
  expect(url).toContain('#phase=')
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.getByRole('dialog')).toContainText('Shared pattern')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.getByRole('button', { name: 'Open as new project' }).click()
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await page.locator('.stop').click()
})

test('a nonzero render range prints at the selected rate and number of channels', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const song = createStrudelSet('Stereo pairs', [
      newFile('tone.strudel', 'setcpm(60)\n$:note("a4*2").s("sine").orbit(0)\n$:note("a3*2").s("saw").orbit(1)'),
    ])
    const wav = await renderSong(song, { range: { start: 3840, end: 7680 }, rate: 48000, channels: 4 })
    const bytes = new DataView(await wav.arrayBuffer())
    const peaks = [0, 0, 0, 0]
    for (let i = 44; i < bytes.byteLength; i += 8)
      for (let ch = 0; ch < 4; ch++) peaks[ch] = Math.max(peaks[ch], Math.abs(bytes.getInt16(i + 2 * ch, true)))
    return {
      frames: (wav.size - 44) / 8,
      rate: bytes.getUint32(24, true),
      channels: bytes.getUint16(22, true),
      peaks,
    }
  })
  expect(result).toMatchObject({ frames: 48000, rate: 48000, channels: 4 })
  expect(result.peaks.every((x) => x > 100)).toBe(true)
})

test('saving an explicit prebake opens it as reviewable source in a new blank project', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).click()
  await page.getByRole('button', { name: 'Collections', exact: true }).click()
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({
      name: 'setup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify([{ title: 'Tones', group: 'Setup', code: 'const tone = x=>note(x).s("sine")' }]),
      ),
    })
  await expect(page.getByText('1 pattern imported')).toBeVisible()
  await page.getByRole('button', { name: 'Examples', exact: true }).click()
  await page.getByLabel('Prebake script').selectOption({ label: 'Tones' })
  await page.getByRole('button', { name: 'New blank project', exact: true }).click()
  await expect(page.getByTitle('prebake.strudel', { exact: true }).first()).toBeVisible()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.locator('.cm-content').click()
  await page.keyboard.insertText('tone("c4")')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await page.locator('.stop').click()
})
