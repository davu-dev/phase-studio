import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

const button = (parent, name) => parent.getByRole('button', { name, exact: true })

async function demo(page) {
  await page.goto('/')
  await expect(page.locator('.project-selector')).toContainText('Night Transit')
  await button(page, 'Skip tour').click()
}

test('Takes auditions a real alternate WAV and replaces only the selected bar in one undo step', async ({ page }) => {
  await demo(page)
  const timeline = page.locator('.timeline')
  const vocal = timeline.locator('.track-row').filter({ hasText: 'Vocal Texture' })
  const names = vocal.locator('.clip-name')
  const original = ['Vox take 02', 'Vox phrases']
  await expect(names).toHaveText(original)
  await vocal.locator('.clip').first().click()
  await button(page.locator('.bottom'), 'Takes').click()
  const dock = page.getByRole('region', { name: 'Takes editor' })
  await expect(dock.getByLabel('Dock track').locator('option:checked')).toContainText('Vocal Texture')
  await expect(dock.locator('.take-line')).toHaveCount(3)
  await expect(dock.locator('.take-line[data-active=true]')).toContainText('Vox take 02')
  await expect(dock.getByLabel('Take range')).toHaveValue('range')

  // Verify actual scheduling after the async asset read, not just the
  // optimistic state of the audition button.
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const result = start.apply(this, args)
      if (this.buffer) window.auditioned = this.buffer.duration
      return result
    }
  })
  await button(dock, 'Audition Vox take 01.wav').click()
  await expect.poll(() => page.evaluate(() => window.auditioned ?? 0)).toBeCloseTo(960 / 124, 3)
  await button(dock, 'Stop audition of Vox take 01.wav').click()
  await expect(names).toHaveText(original)

  await button(timeline, 'Bar 6').click()
  await button(timeline, 'Range').click()
  await expect(dock.getByLabel('Take range').locator('option:checked')).toHaveText('Timeline selection')
  const alternate = dock.locator('.take-line').filter({ hasText: 'Vox take 03' })
  await button(alternate, 'Use range').click()
  await expect(names).toHaveText(['Vox take 02', 'Vox take 03', 'Vox take 02', 'Vox phrases'])
  await expect(vocal.locator('.clip[aria-pressed=true]')).toHaveAttribute('aria-description', 'Bar 6, 1 bar')
  await button(timeline, 'Undo project edit').click()
  await expect(names).toHaveText(original)
  await expect(timeline.locator('.clip')).toHaveCount(17)
})

test('The launch grid previews sections, queues a transition and saves an edited slot only on request', async ({ page }) => {
  await demo(page)
  await button(page, 'Live and scenes').click()
  const dialog = page.getByRole('dialog', { name: 'Scene launcher' })
  const grid = dialog.getByRole('table', { name: 'Launch grid' })
  await expect(grid.locator('.scene-launch span')).toHaveText(['Intro', 'Verse', 'Lift', 'Outro'])
  await expect(grid.locator('.scene-cell')).toHaveCount(24)
  await expect(grid.locator('.scene-cell[data-empty=false]')).toHaveCount(19)
  await expect(dialog.getByLabel('Launch and loop')).toHaveValue('4 bars')
  await dialog.getByLabel('Launch and loop').selectOption('beat')
  for (const name of ['Intro', 'Verse']) {
    const launch = button(grid, 'Launch ' + name)
    await launch.click()
    await expect(launch).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  }
  await button(dialog, 'Stop scenes').click()
  await expect(page.locator('.clip')).toHaveCount(17)
  const slot = button(grid, 'Edit Vocal Texture in Verse · Vox take 02')
  await slot.click()
  const source = dialog.getByLabel('Source for Vocal Texture')
  await expect(source.locator('option:checked')).toContainText('Vox take 02.wav')
  await source.selectOption('')
  await button(dialog, 'Cancel').click()
  await expect(slot).toBeVisible()
  await expect(button(grid, 'Edit Verse')).toHaveCount(0)
  await slot.click()
  await dialog.getByLabel('Scene name').fill('Quiet verse')
  await source.selectOption('')
  await button(dialog, 'Save scene').click()
  await expect(button(grid, 'Edit Vocal Texture in Quiet verse · Silence')).toBeVisible()
  await expect(slot).toBeVisible()
  await button(grid, 'Delete Quiet verse').click()
  await expect(button(grid, 'Launch Quiet verse')).toHaveCount(0)
  await button(dialog, 'Close').click()
  await expect(page.locator('.clip')).toHaveCount(17)
})
