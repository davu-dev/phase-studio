import { test, expect } from '@playwright/test'

test('inline and global visuals follow playback and retire when stopped', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'visual.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'note("c3 eb3 g3 bb3").s("sine").color("red")\n  ._pianoroll({fill:1})._scope().punchcard({fill:1}).color("cyan")',
    ),
  })
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const pixels = (selector, color) =>
    page.locator(selector).evaluate((canvas, color) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 100 && (!color || color.every((v, j) => pixels[i + j] === v))) count++
      }
      return count
    }, color)
  await expect
    .poll(() => pixels('.phase-editor [data-strudel-visual=pianoroll]', [255, 0, 0]))
    .toBeGreaterThan(20)
  await expect.poll(() => pixels('.viz [data-strudel-visual=punchcard]', [0, 255, 255])).toBeGreaterThan(20)
  await expect.poll(() => pixels('.phase-editor [data-strudel-visual=scope]')).toBeGreaterThan(50)
  await page.locator('.stop').click()
  await expect(page.locator('[data-strudel-visual]')).toHaveCount(0)
})
