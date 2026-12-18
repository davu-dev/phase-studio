import { test, expect } from '@playwright/test'

test('a committed Hydra scene follows pattern time and leaves with the performance', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Strudel workspace').click()
  await page.getByRole('button', { name: /Prism/ }).click()
  await page.getByRole('button', { name: 'Open as new set' }).click()
  await expect(page.locator('iframe[data-hydra]')).toHaveCount(0)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const scene = await page.evaluate(async () => {
    const e = await import('/src/engine.js')
    const values = new Set()
    const until = performance.now() + 5000
    while (performance.now() < until && values.size < 2) {
      const [v] = e.getHydraValues()
      if (Number.isFinite(v)) values.add(v)
      await new Promise((r) => setTimeout(r, 50))
    }
    return { gl: !!document.createElement('canvas').getContext('webgl'), count: values.size }
  })
  expect(scene.count).toBe(2)
  if (scene.gl) {
    const canvas = page.frameLocator('iframe[data-hydra]').locator('canvas')
    await expect(canvas).toBeVisible()
    const first = await canvas.screenshot()
    await expect.poll(async () => !(await canvas.screenshot()).equals(first)).toBe(true)
  } else {
    await expect(page.locator('.viz')).toContainText('Hydra could not start')
  }
  await page.locator('.stop').click()
  await expect(page.locator('iframe[data-hydra]')).toHaveCount(0)
})
