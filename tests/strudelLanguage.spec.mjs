import { expect, test } from '@playwright/test'

test('a normal new project shares helpers with appended files and exposes live controls', async ({ page }) => {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New blank project' }).click()
  await page.locator('[data-initial]').fill('Shared helpers')
  await page.locator('dialog button[type=submit]').click()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText('const riff = note("a3 c4 e4 c4")')
  await page.getByTitle('Import', { exact: true }).click()
  await expect(page.getByLabel('Open code as a new project')).not.toBeChecked()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'melody.strudel', mimeType: 'text/plain',
    buffer: Buffer.from('lead: riff.s("sine").gain(slider(0.4, 0, 1, 0.1))'),
  })
  await expect(page.locator('.project-selector')).toContainText('Shared helpers')
  await expect(page.locator('.cm-content')).toContainText('lead: riff')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const slider = page.getByRole('slider', { name: /Strudel slider/ })
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('0.5')
  await page.locator('.stop').click()
  await page.getByText('Mixer', { exact: true }).click()
  await expect(page.locator('.channel')).toHaveCount(2)
})

test('open Strudel files as a new project without running them and play shared layers', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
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
  await expect(page.getByRole('dialog', { name: 'Run this project’s code?' })).toContainText('JavaScript')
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
      const runtime = createRuntime(pin)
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
    const runtime = createRuntime()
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
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'one.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(code),
  })
  await expect(page.locator('.project-selector')).toContainText('one')
}

test('project changes stop an awaiting generation and keep the starter project playable', async ({ page }) => {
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

test('the project menu has no runtime switch and reopening preserves source and editor position', async ({ page }) => {
  await openSet(page, '// test\r\nnote("a3")')
  await page.locator('.cm-content').click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  const position = await page.locator('.status span').filter({ hasText: 'Ln ' }).textContent()
  await page.locator('.project-selector').click()
  await expect(page.getByRole('button', { name: 'Language', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Runtime/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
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

test('all pinned drum patterns preserve ordered arcs, values and spans after reopening', async ({ browser }) => {
  test.setTimeout(90000)
  const { cases, oracles } = loadSuite()
  let first
  for (let pass = 0; pass < 2; pass++) {
    const page = await browser.newPage({ serviceWorkers:'block' })
    try {
      await page.goto('/')
      const result = await page.evaluate(async () => {
        const { compileScore } = await import('/src/studio/score.js')
        const { comparePatterns } = await import('/tests/compat/performance.mjs')
        const drums = await import('/src/strudel/drumPatterns.mjs')
        const hash = async text => {
          const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
          return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('')
        }
        return comparePatterns(drums,async source=>{
          const patterns = [{id:'drum',kind:'code',name:'drum.strudel',source}]
          const {language} = await compileScore({patterns,mode:'live',bpm:120})
          return (a,b)=>language.raw(a,b)
        },hash)
      })
      if (!pass) first=result
      else expect(result).toEqual(first)
    } finally { await page.close() }
  }
  const discrepancies = []
  for (const {id,binding} of cases.filter(c=>c.kind==='drum')) {
    const actual = first[binding]
    await record(test.info(), browser, id, actual)
    const expected = oracles.get(id)
    if (actual?.hits!==expected.hits || actual.sha256!==expected.sha256) discrepancies.push(id)
  }
  expect(discrepancies).toEqual([])
})
