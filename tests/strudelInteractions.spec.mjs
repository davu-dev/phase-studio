import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function load(page, code) {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'interactions.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(code),
  })
  await expect(page.locator('.readiness')).toHaveText('Ready')
}

async function play(page) {
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 14000 })
}

test('only an explicit device take captures gamepad gestures and replay works disconnected', async ({ page }) => {
  await page.addInitScript(() => {
    window.padReads = 0
    window.padValue = -0.5
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        window.padReads++
        return [{ id: 'Private device', axes: [window.padValue], buttons: [] }]
      },
    })
  })
  await load(page, 'setcpm(60)\nnote("c4*16").gain(gamepad().x1)')
  await play(page)
  expect(await page.evaluate(() => window.padReads)).toBe(0)
  await page.getByTitle('Projects').click()
  await page.locator('.popover').getByRole('button', { name: 'Connections', exact: true }).click()
  await button(page, 'Inputs').click()
  await button(page, 'Enable Gamepad').click()
  await button(page, 'Done').click()
  await button(page, 'Record gestures').click()
  await button(page, 'Include device controls').click()
  const gain = () => page.evaluate(async () => {
    const { getActiveEvents } = await import('/src/engine.js')
    return getActiveEvents().at(-1)?.value.gain
  })
  await expect.poll(gain).toBe(0.25)
  const reads = await page.evaluate(() => window.padReads)
  await expect.poll(() => page.evaluate(() => window.padReads)).toBeGreaterThan(reads + 3)
  await page.evaluate(() => { window.padValue = 0.5 })
  await expect.poll(gain).toBe(0.75)
  await button(page, 'Finish gestures').click()
  await button(page, 'Gesture library').click()
  await page.getByLabel('Take name').fill('Stick sweep')
  await button(page, 'Save take').click()
  await expect(button(page, 'Play Stick sweep')).toBeVisible()
  await button(page, 'Close').click()
  await page.locator('.stop').click()
  await page.reload()
  await play(page)
  await button(page, 'Gesture library').click()
  await button(page, 'Play Stick sweep').click()
  await expect.poll(gain, { intervals: [25, 50] }).toBe(0.25)
  await expect.poll(gain, { intervals: [25, 50] }).toBe(0.75)
  await expect.poll(gain).toBe(0)
  expect(await page.evaluate(() => window.padReads)).toBe(0)
  await page.locator('.stop').click()
  await expect(button(page, 'Gesture library')).toHaveCount(0)
})

test('nested repeated and computed steps survive a project reload and toggle back to the original', async ({ page }) => {
  const code = 'const span = 4 * 2\n$: s("bd").struct("[x ~]*2 x!2")\n$: s("sd").beat(stack(0,1+2),span)'
  await load(page, code)
  await play(page)
  for (const id of ['Beat 3 of 12', 'Beat 6 of 8']) await button(page, id).click()
  const editor = page.locator('.cm-content')
  await expect(editor).toContainText('reify("[x ~]*2 x!2")')
  await expect(editor).toContainText('reify(stack(0,1+2))')
  await page.locator('.stop').click()
  await page.reload()
  await play(page)
  await expect(button(page, 'Beat 3 of 12')).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, 'Beat 6 of 8')).toHaveAttribute('aria-pressed', 'true')
  for (const id of ['Beat 3 of 12', 'Beat 6 of 8']) await button(page, id).click()
  await expect(editor).not.toContainText('reify(')
  await expect(editor).toContainText('struct("[x ~]*2 x!2")')
  await expect(editor).toContainText('beat(stack(0,1+2),span)')
  await page.locator('.stop').click()
})

async function editorSettings(page) {
  await page.getByTitle('Settings', { exact: true }).click()
  await page.getByText('Strudel editor options', { exact: true }).click()
}

test('Vim evaluation and stop, Emacs movement, VS Code delete line and CodeMirror settings survive reload', async ({ page }) => {
  await load(page, 'note("a4")')
  const editor = page.locator('.cm-content')
  const mode = page.getByLabel('Editor keybindings')
  await editorSettings(page)
  await mode.selectOption('vim')
  await page.getByLabel('Editor colors').selectOption('githubLight')
  await page.getByLabel('Close brackets and quotes').uncheck()
  await button(page, 'Close').click()
  await page.reload()
  await expect(page.locator('.phase-editor')).toHaveAttribute('data-keymap', 'vim')
  await expect(page.locator('.phase-editor .cm-editor')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await editor.click()
  await page.keyboard.press('Escape')
  await page.keyboard.type(':w')
  await page.keyboard.press('Enter')
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await editor.click()
  await page.keyboard.press('Escape')
  await page.keyboard.type(':q')
  await page.keyboard.press('Enter')
  await expect(page.locator('.readiness')).not.toHaveText('Playing')
  await editorSettings(page)
  await mode.selectOption('emacs')
  await button(page, 'Close').click()
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('// ')
  await expect(editor).toContainText('// note("a4")')
  await editorSettings(page)
  await mode.selectOption('vscode')
  await button(page, 'Close').click()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await expect(editor).not.toContainText('note(')
  await editorSettings(page)
  await mode.selectOption('codemirror')
  await expect(page.getByLabel('Close brackets and quotes')).not.toBeChecked()
  await button(page, 'Close').click()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('(')
  await expect(editor.locator('.cm-line').last()).toHaveText('(')
})

test('offline REPL examples, imported patterns, session selection and opt-in prebake sharing', async ({ page }) => {
  await load(page, 'tone("a4")')
  const browse = () => button(page, 'Examples & patterns').first().click()
  await browse()
  const gallery = page.getByLabel('Example collection')
  await gallery.selectOption('Strudel reference')
  await expect(page.getByText('1–20 of 527')).toBeVisible()
  const search = page.getByLabel('Search patterns and collections')
  await search.fill('title:euclid')
  await expect(page.locator('.shelf-list').getByRole('button').first()).toContainText(/euclid/i)
  await gallery.selectOption('Drum patterns')
  await expect(page.locator('dialog pre')).toContainText('tidal-drum-patterns')
  await button(page, 'Close').click()
  await page.reload()
  await browse()
  await expect(gallery).toHaveValue('Drum patterns')
  await button(page, 'Collections').click()
  const script = '// "Piano" @by Test\nconst tone = (v) => note(v)'
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'saved.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ example: { code: script, id: 'example', collection: 'user' } })),
  })
  await expect(page.getByText('1 pattern imported')).toBeVisible()
  await search.fill('by:Test')
  await expect(page.locator('dialog pre')).toHaveText(script)
  await button(page, 'Current file').click()
  await button(page, 'Strudel link').click()
  const link = page.getByLabel('Pattern link')
  const decode = async () => Buffer.from(decodeURIComponent(new URL(await link.inputValue()).hash.slice(1)), 'base64').toString()
  expect(await decode()).toBe('tone("a4")')
  await page.getByLabel('Prebake script').selectOption({ label: 'Piano' })
  await expect(link).toHaveCount(0)
  await button(page, 'Strudel link').click()
  expect(await decode()).toBe(script + '\ntone("a4")')
  await button(page, 'Close').click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
})
