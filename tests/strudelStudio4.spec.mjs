import { test, expect } from '@playwright/test'
import { waveHeader } from '../src/engine-encoding.js'

test('a user impulse delays a wet-only note and a loaded wavetable holds concert A in a WAV', async ({
  page,
}) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const { importWave } = await import('/src/strudel/soundfonts.js')
    const { waveHeader } = await import('/src/engine-encoding.js')
    async function play(kind, code, samples) {
      const host = createSampleHost()
      const set = createStrudelSet('Test', [newFile('tone.strudel', 'setcpm(60)\n' + code)])
      const file = new File([waveHeader(samples.length, 44100, 1), samples], 'test.wav')
      const { folder, handles } = await importWave(file, kind, 0)
      host.remember(handles)
      set.samplePacks = { version: 1, defaults: false, sources: [], folders: [folder] }
      const wav = await renderSong(set, {
        sampleHost: host,
        range: { start: 0, end: 3840 },
        rate: 44100,
        channels: 2,
      })
      const pcm = new Int16Array(await wav.arrayBuffer(), 44).filter((_, i) => i % 2 === 0)
      return [
        pcm.findIndex((x) => Math.abs(x) > 100),
        pcm.slice(4410, 26460).reduce((n, x, i, a) => n + (x > 0 && a[i - 1] <= 0), 0),
      ]
    }
    const impulse = new Int16Array(22050)
    impulse[8820] = 32767
    const tone = Int16Array.from({ length: 2048 }, (_, i) =>
      Math.round(Math.sin((2 * Math.PI * i) / 2048) * 20000),
    )
    return [
      await play('ir', 'note("a4").s("sin").room(1).dry(0).ir("ir_test")', impulse),
      await play('table', 'note("a4").s("wt_test").wt(0)', tone),
    ]
  })
  expect(result[0][0]).toBeGreaterThanOrEqual(8819)
  expect(result[0][0]).toBeLessThan(9900)
  expect(Math.abs(result[1][1] - 220)).toBeLessThan(3)
})

test('pack import exposes the selector and recovers the same wavetable after reload', async ({ page }) => {
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  const file = {
    name: 'Light.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.concat([Buffer.from(waveHeader(4096, 44100, 1).buffer), Buffer.alloc(8192, 3)]),
  }
  for (const action of ['Import wavetable', 'Reconnect']) {
    await button('Sample library').click()
    await button('Packs').click()
    if (action !== 'Reconnect') await page.getByText('More sound sources', { exact: true }).click()
    const picker = page.waitForEvent('filechooser')
    await button(action).click()
    await (await picker).setFiles(file)
    await expect(page.locator('.packs')).toContainText(
      action === 'Reconnect' ? 'wt_light reconnected' : '.s("wt_light").wt',
    )
    if (action === 'Reconnect') {
      await button('Reload maps').click()
      await page.getByText(/wt_light · 2 variants/).click()
      const preview = page.getByRole('button', { name: /Preview wt_light .*:0/ })
      await preview.click()
      await expect(page.locator('.packs')).toContainText('Previewing wt_light')
      await expect(preview).toBeEnabled({ timeout: 4000 })
    }
    if (action !== 'Reconnect') {
      await expect(page.getByText('Saved in this browser')).toBeAttached()
      await page.reload()
    }
  }
})

test('paste a Strudel URL, inspect credits, save it, search by author and switch editor presets', async ({
  page,
}) => {
  await page.goto('/')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).first().click()
  await button('From link').click()
  const code = '// @title In orbit\n// @by Estelle\n// @tags space\n$: note("c4 a4")\n$: s("bd")'
  await page.getByLabel('Strudel URL').fill('https://strudel.cc/#' + Buffer.from(code).toString('base64'))
  await button('Read link').click()
  await expect(page.locator('dialog h3')).toHaveText('In orbit')
  await button('Open as new project').click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).first().click()
  await button('Current file').click()
  await page.getByLabel('Author', { exact: true }).fill('Estelle and Lee')
  await button('Save to collection').click()
  await button('Collections').click()
  await page.getByLabel('Search patterns and collections').fill('Lee')
  await expect(page.locator('dialog h3')).toHaveText('In orbit')
  await button('Close').click()
  await page.getByTitle('Settings', { exact: true }).click()
  await page.getByLabel('Editor preset').selectOption('performance')
  await button('Close').click()
  await expect(page.locator('.cm-gutters').first()).toBeHidden()
  await page.reload()
  await expect(page.locator('.cm-gutters').first()).toBeHidden()
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Alt+w')
  await expect(page.getByText(/Ln \d+, Col \d+/)).toContainText('Ln 4')
})

test('Afterglow opens three reviewable files with an audible sidechain source and Csound bus', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).first().click()
  const example = page.getByRole('button', { name: /Afterglow/ })
  await expect(example).toBeVisible()
  await example.click()
  await expect(page.locator('dialog pre')).toHaveCount(3)
  const workspace = page.locator('dialog')
  await expect(workspace.getByRole('button', { name: 'Open as new project' })).toBeInViewport()
  await workspace.getByRole('button', { name: 'Chords.strudel' }).click()
  await expect(workspace.locator('pre:visible')).toContainText('.csound("organ")')
  await page.getByRole('button', { name: 'Open as new project' }).click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 14000 })
  await expect(page.locator('.cm-strudel-steps')).toHaveCount(2)
  await page.getByRole('button', { name: 'Mixer', exact: true }).click()
  await page.getByRole('button', { name: /Sends and routing for Chords/i }).click()
  const duck = page.getByRole('combobox', { name: /chords.*duck from/i })
  await expect(duck.locator('option:checked')).toContainText('Rhythm')
  await page.locator('.stop').click()
})

test('two impulses on one orbit keep the scheduled onset of each note', async ({ page }) => {
  await page.goto('/')
  const markers = await page.evaluate(async () => {
    const { createAudioHost } = await import('/src/strudel/audio.js')
    const ctx = new OfflineAudioContext(2, 44100, 44100)
    const make = (frames) => {
      const buf = ctx.createBuffer(1, 20000, 44100)
      buf.getChannelData(0)[frames] = 1
      return buf
    }
    const samples = { early: make(4410), late: make(8820) }
    const host = createAudioHost(ctx, ctx.destination, {
      instruments: new Map(),
      impulses: { get: (fx) => samples[fx.ir] },
    })
    for (const [at, ir] of [
      [0, 'early'],
      [0.5, 'late'],
    ])
      host.trigger({ value: { s: 'sin', note: 'a4', room: 1, dry: 0, ir }, duration: 0.1 }, at, 0.5)
    const pcm = (await ctx.startRendering()).getChannelData(0)
    return [0, 22050].map((i) => pcm.slice(i).findIndex((x) => Math.abs(x) > 0.00001))
  })
  expect(Math.abs(markers[0] - 4410)).toBeLessThan(100)
  expect(Math.abs(markers[1] - 8820)).toBeLessThan(100)
})
