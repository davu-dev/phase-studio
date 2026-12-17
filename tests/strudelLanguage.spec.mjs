import { expect, test } from '@playwright/test'

test('open a raw Strudel set without running it and play shared layers', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles([
    { name: 'helper.js', mimeType: 'text/javascript', buffer: Buffer.from("const tone = x=>note(x).s('sine')") },
    {
      name: 'theme.strudel',
      mimeType: 'text/plain',
      buffer: Buffer.from('lead: tone("a3 [c4 e4]")\n_mute: tone("e5")'),
    },
  ])
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await expect(page.locator('.status')).toContainText('Strudel')
  await page.locator('.run').click()
  await expect(page.locator('dialog')).toContainText('JavaScript')
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await page.getByTitle('theme.strudel', { exact: true }).first().click()
  await expect(page.locator('.cm-sounding').first()).toBeVisible({ timeout: 6000 })
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('lead: note("c4")\n$: note(')
  await page.locator('.run').click()
  await expect(page.locator('.cm-lintRange-error').first()).toBeAttached()
  await expect(page.locator('.readiness')).toContainText('Playing')
  await page.locator('.stop').click()
})

import { lock } from './compat/sampleFixtures.mjs'
import { record } from './compat/probe.mjs'
import { loadSuite } from './compat/reference.mjs'
import examples from './compat/language-inputs.json' with { type: 'json' }

test('deployed language examples match over two whole cycles', async ({ page, browser }) => {
  test.setTimeout(90000)
  const { cases, oracles } = loadSuite()
  await page.goto('/')
  const traces = await page.evaluate(
    async ({ examples, pin }) => {
      const { createRuntime } = await import('/src/strudel/evaluate.js')
      const runtime = createRuntime('strudel', pin)
      const results = {}
      try {
        for (const [name, code] of Object.entries(examples)) {
          try {
            await runtime.evaluate(code)
            const { cps, events } = await runtime.query({ start: 0, end: 2 })
            results[name] = { cps, events }
          } catch (error) {
            results[name] = { error: error.diagnostic ?? error.message }
          }
        }
      } finally {
        runtime.dispose()
      }
      return JSON.parse(JSON.stringify(results))
    },
    { examples, pin: lock.commit },
  )
  for (const c of cases.filter((c) => c.kind === 'measured' && c.task === 17)) {
    const actual = traces[c.expected]
    await record(test.info(), browser, c.id, actual)
    expect.soft(actual, c.id).toEqual(oracles.get(c.id))
  }
})

test('code cannot use project storage or spoof a worker reply', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { createRuntime } = await import('/src/strudel/evaluate.js')
    const { runtimePin } = await import('/src/strudel/profile.js')
    const runtime = createRuntime('strudel', runtimePin)
    try {
      await runtime.evaluate(
        "postMessage({result:1}); let blocked = false; try { indexedDB.open('phase') } catch { blocked = true }; note(blocked ? 67:60)",
      )
      return (await runtime.query({ start: 0, end: 1 })).events[0][2]
    } finally {
      runtime.dispose()
    }
  })
  expect(result.note).toEqual(67)
})

async function openSet(page, code) {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'one.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(code),
  })
  await expect(page.locator('.project-selector')).toContainText('one')
}

test('project changes stop an awaiting generation and keep the legacy project playable', async ({ page }) => {
  await openSet(page, "await new Promise(resolve=>setTimeout(resolve,1800)); throw Error('late evaluation')")
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Loading')
  await page.locator('.project-selector').click()
  await page.getByRole('button', { name: 'Language', exact: true }).click()
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect(page.locator('.cm-sounding').first()).toBeVisible({ timeout: 7000 })
  await page.waitForTimeout(1900)
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
})

test('runtime switching and reopening preserve source and editor position', async ({ page }) => {
  await openSet(page, '// test\r\nnote("a3")')
  await page.locator('.cm-content').click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  const position = await page.locator('.status span').filter({ hasText: 'Ln ' }).textContent()
  for (const name of ['Phase', 'Strudel']) {
    await page.locator('.project-selector').click()
    await page.getByRole('button', { name: /Runtime ·/ }).click()
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.locator('.status')).toContainText(name)
  }
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('note("a3")')
  await expect(page.locator('.status')).toContainText(position)
  await page.locator('.run').click()
  await expect(page.locator('dialog')).toContainText('JavaScript')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
})

test('CRLF source highlights the exact note and remains verbatim', async ({ page }) => {
  const source = '// first\r\n// next\r\nnote("a3")'
  await openSet(page, source)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.cm-sounding').first()).toHaveText('a3', { timeout: 7000 })
  await page.locator('.stop').click()
  await page.getByTitle('Export', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Current file/ }).click()
  const { readFile } = await import('node:fs/promises')
  expect(await readFile(await (await download).path(), 'utf8')).toBe(source)
})

test('sound alias cannot silently substitute triangle for a missing voice', async ({ page }) => {
  await openSet(page, "pure({note:60, sound:'missing_voice'})")
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Pattern error')
  await expect(page.getByText(/Unavailable Strudel sound.*missing_voice/).first()).toBeVisible()
})
