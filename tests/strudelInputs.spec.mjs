import { test, expect } from '@playwright/test'

test('live widgets write the right source values and sample pointer axes without updating', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'controls.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'lead: note("c3 eb3 g3 bb3").fast(4).s("sawtooth")\n  .gain(slider(0.3, 0, 1, 0.1)).lpf(mousex.range(200,2000)).pan(mouseY)\n$: s("bd").beat("0,2",4)',
    ),
  })
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const slider = page.getByRole('slider', { name: /Strudel slider/ })
  await expect(slider).toHaveValue('0.3')
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('0.4')
  await expect(page.locator('.cm-content')).toContainText('slider(0.4,')
  const pad = page.getByRole('button', { name: 'Beat 2 of 4' })
  await pad.click()
  await expect(pad).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.cm-content')).toContainText('beat("0,1,2",4)')
  await page.mouse.move(320, 360)
  const notes = () =>
    page.evaluate(async () => {
      const { getActiveEvents } = await import('/src/engine.js')
      return getActiveEvents().find((e) => e.value.note)?.value
    })
  await expect.poll(notes).toMatchObject({ gain: 0.4, cutoff: 650, pan: 0.5 })
  await expect(page.locator('.cm-sounding').first()).toBeVisible()
  const box = await slider.boundingBox()
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(slider).toHaveValue('1')
  await expect.poll(notes).toMatchObject({ gain: 1 })
  await page.locator('.run').click()
  await expect(slider).toHaveValue('1')
  await page.locator('.stop').click()
  await expect(slider).toHaveCount(0)
})

import { interactions } from './compat/interaction-inputs.mjs'
import observed from './compat/interactions.json' with { type: 'json' }
import { record } from './compat/probe.mjs'

test('pointer aliases and slider updates match the pinned website source', async ({ page, browser }) => {
  await page.goto('/')
  for (const [name, id] of [['mouse', 'global:mousex'], ['slider', 'global:slider']]) {
    const actual = await page.evaluate(async ({ code, sweep }) => {
      const { startLanguage } = await import('/src/strudel/evaluate.js')
      const { runtimePin } = await import('/src/strudel/profile.js')
      const session = await startLanguage(new AbortController().signal)
      try {
        const patterns = [{ id:'file', kind:'code', source:code }]
        const { interactive } = await session.request({
          run: 25, song: { profile:'strudel', runtimePin, bpm:120, mode:'live', patterns },
        })
        const trace = []
        for (const value of sweep) {
          const inputs = Array.isArray(value) ? { mousex:value[0], mousey:value[1] }
            : value === null ? {} : { [interactive.widgets[0].id]:value }
          const { events } = await session.request({
            timing: { reset:{cycle:0, seconds:0, cps:.5}, seconds:.05, live:true, inputs },
          })
          trace.push(events.map(e=>e.value))
        }
        return trace
      } finally { session.close() }
    }, interactions[name])
    await record(test.info(),browser,id,actual)
    expect.soft(actual,id).toEqual(observed[name])
  }
})
