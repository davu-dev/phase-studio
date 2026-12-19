import { test, expect } from '@playwright/test'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const byLabel = (scope, name) => scope.getByLabel(name, { exact: true })

async function openLab(page) {
  await page.addInitScript(() => localStorage.setItem('phase.tour', 'done'))
  await page.goto('/')
  await button(page, 'Sound Lab').click()
  const lab = page.locator('.voice-lab')
  await expect(button(lab, 'Synth')).toHaveAttribute('aria-pressed', 'true')
  return lab
}

test('inline inserts keep their modulation when moved, remove it when deleted and restore it with Undo', async ({page}) => {
  const lab = await openLab(page)
  await button(lab,'FX').click()
  await byLabel(lab, 'Insert type').selectOption('saturation')
  await button(lab,'Add effect').click()
  await byLabel(lab, '1 · Saturation · Drive').press('End')
  await byLabel(lab, 'Insert type').selectOption('chorus')
  await button(lab,'Add effect').click()
  await button(lab,'Matrix').click()
  await byLabel(lab, 'New route target').selectOption('1.drive')
  await button(lab, 'Route').click()
  await byLabel(lab, 'Route 1 source').selectOption('m2')
  await byLabel(lab, 'Route 1 depth').press('Home')
  await button(lab,'FX').click()
  await button(lab,'Move effect 1 down').click()
  await expect(byLabel(lab, '2 · Saturation · Drive')).toHaveAttribute('aria-valuenow','24')
  await button(lab,'Remove effect 2').click()
  await button(lab,'Matrix').click()
  await expect(byLabel(lab,'Route 1 depth')).toHaveCount(0)
  await button(lab,'Undo project edit').click()
  await expect(byLabel(lab, 'Route 1 target')).toHaveValue('1.drive')
  await expect(byLabel(lab, 'Route 1 source')).toHaveValue('m2')
  await expect(byLabel(lab, 'Route 1 depth')).toHaveValue('-1')
})

test('quick oscillator controls feed the same FM and unison editors, and view changes keep the keyboard', async ({page}) => {
  const lab = await openLab(page)
  await byLabel(lab,'Shape control C').selectOption('fm')
  await byLabel(lab,'Oscillator C unison').selectOption('3')
  await byLabel(lab.locator('.oscC'),'FM index').press('End')
  await button(lab,'Edit oscillator C').click()
  await expect(byLabel(lab,'FM index')).toHaveValue('12')
  await button(lab, 'Solo C').click()
  await button(lab, 'Done').click()
  await expect(byLabel(lab,'Oscillator C unison')).toHaveValue('3')
  await byLabel(lab,'Preview scale').selectOption('Minor')
  await button(lab,'Tools').click()
  await expect(button(lab,'Playing tools')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(byLabel(lab,'Preview scale')).toHaveValue('Minor')
  for (const width of [320,390,820,1111,1280,1440]) {
    await page.setViewportSize({width,height:760})
    for (const view of ['Synth','Matrix','FX']) {
      await button(lab,view).click()
      await expect(lab.getByRole('group',{name:'Preview sound'})).toBeVisible()
      const overflow = await lab.locator('.lab-toolbar,.lab-page,.lab-connection,.lab-pages').evaluateAll(nodes =>
        nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className))
      expect(overflow, width + 'px ' + view).toEqual([])
    }
  }
})

test('the second filter and rack LFO edit real inserts and routes from the synth overview', async ({page}) => {
  const lab = await openLab(page)
  await button(lab,'Enable filter 2').click()
  await byLabel(lab,'Filter 2 type').selectOption('highpass')
  await byLabel(lab,'Filter 2 Cutoff').press('Home')
  await button(lab,'FX').click()
  await expect(byLabel(lab,'1 · High-pass · Frequency (Hz)')).toHaveAttribute('aria-valuenow','40')
  await button(lab,'Bypass filter 2').click()
  await expect(lab.getByTitle('Toggle High-pass')).toHaveAttribute('aria-pressed','false')
  await button(lab,'Remove effect 1').click()
  await button(lab,'Glass Room · 5 FX + 7 routes').click()
  await expect(lab.locator('.lab-insert')).toHaveCount(5)
  await expect(byLabel(lab,'Filter 2 Cutoff')).toHaveAttribute('aria-valuenow','1490')
  await button(lab,'↔ LFO 2').click()
  await byLabel(lab,'LFO 2 rate').press('End')
  await button(lab,'Matrix').click()
  await expect(byLabel(lab,'Rack LFO rate')).toHaveValue('16')
  await expect(byLabel(lab,'Route 7 target')).toHaveValue('4.mix')
})
