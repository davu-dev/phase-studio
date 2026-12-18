import { test, expect } from '@playwright/test'

async function openSet(page, source) {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'performance.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(source),
  })
  await play(page)
}
async function play(page) {
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
}

test('save gestures to this project, reload and replay a step edit without rewriting the code', async ({
  page,
}) => {
  await openSet(page, '$: s("bd").beat("0",64)\n$: s("sd").struct("x ~ x ~")')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Record gestures').click()
  await button('Beat 64 of 64').click()
  await expect(page.locator('.cm-content')).toContainText('beat("0,63",64)')
  await button('Beat 2 of 4').click()
  await expect(page.locator('.cm-content')).toContainText('struct("x x x ~")')
  await button('Finish gestures').click()
  await button('Gesture library').click()
  await page.getByLabel('Take name').fill('Syncopation')
  await button('Save take').click()
  await expect(page.getByText('Syncopation', { exact: true })).toBeVisible()
  const downloading = page.waitForEvent('download')
  await button('Export Syncopation').click()
  const saved = await downloading
  expect(saved.suggestedFilename()).toBe('Syncopation.gestures.json')
  page.once('dialog', (dialog) => dialog.accept())
  await button('Delete Syncopation').click()
  await expect(button('Play Syncopation')).toHaveCount(0)
  await page.getByLabel('Gesture file', { exact: true }).setInputFiles(await saved.path())
  await expect(button('Play Syncopation')).toBeVisible()
  await button('Close').click()
  await page.locator('.stop').click()
  await page.reload()
  await play(page)
  await button('Gesture library').click()
  await button('Play Syncopation').click()
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { getInteractive } = await import('/src/engine.js')
        const { spec, inputs } = getInteractive()
        return inputs[spec.widgets.find((w) => w.type === 'struct').id]
      }),
    )
    .toBe(7)
  await expect(button('Beat 64 of 64')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.cm-content')).toContainText('struct("x x x ~")')
})

test('computed sliders preserve expressions and audio displays draw live pixels', async ({ page }) => {
  await openSet(page, 'let level = 0.2; note("a3*4").gain(slider(level*2))._meter()._spectrogram()')
  const slider = page.getByRole('slider', { name: /Strudel slider/ })
  await slider.press('ArrowRight')
  await expect(page.locator('.cm-content')).toContainText('slider(level*2)')
  for (const type of ['meter', 'spectrogram']) {
    const canvas = page.locator('canvas[data-strudel-visual=' + type + ']')
    await expect
      .poll(() =>
        canvas.evaluate((el) =>
          el
            .getContext('2d')
            .getImageData(0, 0, el.width, el.height)
            .data.some((x) => x > 0),
        ),
      )
      .toBe(true)
  }
})

test('Hydra receives local camera frames only after a click, then releases the track on Stop', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.grants = []
    if (!navigator.mediaDevices || !HTMLCanvasElement.prototype.captureStream) return
    window.fakeCamera = async (constraints) => {
      window.grants.push(constraints)
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'red'
      window.trackSource = canvas
      window.capture = canvas.captureStream(10)
      const render = setInterval(() => {
        if (window.capture.active) ctx.fillRect(0, 0, canvas.width, canvas.height)
        else clearInterval(render)
      }, 50)
      return window.capture
    }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: window.fakeCamera },
    })
  })
  await openSet(
    page,
    'await initHydra({ detectAudio: true })\ns0.initCam()\nsrc(s0).rotate(a.fft[0]).out()\nnote("a3*4")',
  )
  expect(await page.evaluate(() => window.grants)).toEqual([])
  if (
    !(await page.evaluate(
      () =>
        !!document.createElement('canvas').getContext('webgl') && !!HTMLCanvasElement.prototype.captureStream,
    ))
  )
    return
  expect(
    await page.evaluate(
      () =>
        typeof window.fakeCamera === 'function' && navigator.mediaDevices.getUserMedia === window.fakeCamera,
    ),
  ).toBe(true)
  await page.getByRole('button', { name: 'Enable camera' }).click()
  await expect(page.locator('iframe[data-hydra]')).toHaveAttribute('data-media', 'camera', { timeout: 10000 })
  expect(await page.evaluate(() => window.grants)).toEqual([{ video: true, audio: false }])
  await page.locator('.stop').click()
  await expect.poll(() => page.evaluate(() => window.capture.getVideoTracks()[0].readyState)).toBe('ended')
})

test('Hydra FFT uniforms follow the monitor level without opening a microphone', async ({ page }) => {
  await openSet(
    page,
    'await initHydra({ detectAudio: true })\nsolid(a.fft[1],0,0,1).out()\nfreq(260).s("sine").sustain(1).decay(1).gain(.5)',
  )
  if (!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl')))) {
    await expect(page.locator('.viz')).toContainText('Hydra could not start')
    return
  }
  const canvas = page.frameLocator('iframe[data-hydra]').locator('canvas')
  await expect.poll(() => canvas.evaluate(el => Math.abs(el.clientHeight - innerHeight))).toBeLessThan(2)
  const red = async () => {
    const png = await page.locator('iframe[data-hydra]').screenshot()
    return page.evaluate(
      async (url) => {
        const image = new Image()
        image.src = url
        await image.decode()
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.drawImage(image, Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1, 0, 0, 1, 1)
        return ctx.getImageData(0, 0, 1, 1).data[0]
      },
      'data:image/png;base64,' + png.toString('base64'),
    )
  }
  await expect.poll(red, { timeout: 9000 }).toBeGreaterThan(50)
  await page.getByTitle('Mute output', { exact: true }).click()
  await expect.poll(red, { timeout: 9000 }).toBeLessThan(25)
  await page.locator('.stop').click()
})
