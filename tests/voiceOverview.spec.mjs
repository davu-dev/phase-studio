import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const slider = (page, name) => page.getByRole('slider', { name, exact: true })

async function bank(page) {
  await page.addInitScript(() => localStorage.setItem('phase.tour', 'done'))
  await page.goto('/')
  await button(page, 'Sound Lab').click()
  await expect(page.locator('.voice-bank .oscillator')).toHaveCount(4)
}

async function exported(page) {
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Current sound').click()
  return JSON.parse(await readFile(await (await download).path(), 'utf8'))
}

test('viewing four sources preserves the two-oscillator format until the first edit', async ({ page }) => {
  await bank(page)
  await button(page, 'Edit oscillator C').click()
  await button(page, 'Overview').click()
  const original = await exported(page)
  expect(original.oscC).toBeUndefined()
  expect(original.oscD).toBeUndefined()
  expect(original.design).toBeUndefined()
  await button(page, 'Enable oscillator C').click()
  const tune = slider(page.locator('.voice-bank .oscC'), 'Tune')
  await tune.press('ArrowUp')
  const saved = await exported(page)
  expect(saved.oscC).toMatchObject({ enabled: true, semitone: 1, table: 'Prism' })
  expect(saved.oscD).toBeUndefined()
  await button(page, 'Undo project edit').click()
  await expect(tune).toHaveAttribute('aria-valuenow', '0')
  await button(page, 'Undo project edit').click()
  await expect(button(page, 'Enable oscillator C')).toBeVisible()
})

test('macro mappings are shared with the FX rack and can be edited and removed inline', async ({ page }) => {
  await bank(page)
  await button(page, 'Route macro space').click()
  await button(page, 'Add modulation route').click()
  const depth = slider(page, 'Depth space → Filter cutoff')
  await expect(depth).toHaveValue('-0.5')
  await depth.press('End')
  await slider(page, 'Macro 2 · space').press('End')
  await button(page, 'Matrix · 1').click()
  const dialog = page.locator('dialog')
  await expect(slider(dialog, 'space → Filter cutoff')).toHaveValue('1')
  await expect(slider(dialog, 'Macro 2')).toHaveValue('1')
  await button(dialog, 'Cancel').click()
  await button(page, 'Disconnect space → Filter cutoff').click()
  await expect(depth).toHaveCount(0)
  await button(page, 'Undo project edit').click()
  await expect(depth).toHaveValue('1')
})

test('the focused filter supports direct gestures and returns to the keyboard overview', async ({ page }) => {
  await bank(page)
  await button(page, 'Focus filter').click()
  const cutoff = slider(page, 'Cutoff')
  const start = await cutoff.getAttribute('aria-valuenow')
  const { x, y, width, height } = await page.locator('.voice-bank .filter .plot').boundingBox()
  await page.mouse.move(x + width * 0.25, y + height * 0.7)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.54, y + height * 0.32, { steps: 5 })
  await page.mouse.up()
  await expect(cutoff).not.toHaveAttribute('aria-valuenow', start)
  await button(page, 'Undo project edit').click()
  await expect(cutoff).toHaveAttribute('aria-valuenow', start)
  await page.keyboard.press('Escape')
  await expect(button(page, 'Edit oscillator D')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Preview sound' })).toBeVisible()
  for (const width of [320, 390, 820, 1111, 1280, 1440]) {
    await page.setViewportSize({ width, height: 760 })
    const overflow = await page.locator('.lab, .lab-toolbar, .voice-bank > section, .voice-bank header').evaluateAll(
      nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className),
    )
    expect(overflow, width + 'px').toEqual([])
  }
})
