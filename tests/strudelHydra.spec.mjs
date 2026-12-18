import { test, expect } from '@playwright/test'

test('a committed Hydra scene follows pattern time and leaves with the performance', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).click()
  await page.getByRole('button', { name: /Prism/ }).click()
  await page.getByRole('button', { name: 'Open as new project' }).click()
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

test('feedStrudel shows the transformed punchcard without a second dry canvas', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'feed.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'await initHydra({feedStrudel:true})\nsrc(s0).rotate(0.3).out()\nnote("c3 g3").punchcard()',
    ),
  })
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const source = page.locator('.viz [data-strudel-visual=punchcard]')
  if (
    await page.evaluate(
      () => !!document.createElement('canvas').getContext('webgl') && !!window.createImageBitmap,
    )
  ) {
    await expect(source).toHaveCSS('opacity', '0')
    await expect(page.frameLocator('iframe[data-hydra]').locator('canvas')).toBeVisible()
  } else {
    await expect(source).toBeVisible()
  }
  await page.locator('.stop').click()
  await expect(page.locator('iframe[data-hydra]')).toHaveCount(0)
})

async function perform(page, source) {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'shader.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from(source + '\nnote("a3*4")'),
  })
  await expect(page.locator('iframe[data-hydra]')).toHaveCount(0)
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  if (!webgl) await expect(page.locator('.viz')).toContainText('Hydra could not start')
  return webgl
}

async function centerPixel(page) {
  const png = await page.locator('iframe[data-hydra]').screenshot()
  return page.evaluate(
    async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(image, Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1, 0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data)
    },
    'data:image/png;base64,' + png.toString('base64'),
  )
}

test('scoped custom source and color shaders use live worker callbacks in the isolated WebGL frame', async ({
  page,
}) => {
  if (
    !(await perform(
      page,
      `const {synth} = await initHydra({makeGlobal:false})
    synth.setFunction({name:"paint_2",type:"src",inputs:[{name:"amount",type:"float",default:0}],
      glsl:\`return vec4(amount,0.,0.,1.);\`})
    synth.setFunction({name:"flipRGB",type:"color",glsl:'return _c0.bgra;'})
    const strength = .95
    synth.paint_2(({time, bpm}) => time % 1 < 0.5 && bpm > 0 ? strength : 0).flipRGB().out()`,
    ))
  )
    return
  await expect(page.locator('iframe[data-hydra]')).toHaveAttribute('sandbox', 'allow-scripts')
  const blue = () => expect.poll(async () => (await centerPixel(page))[2], { intervals: [50, 80, 100] })
  await blue().toBeGreaterThan(215)
  await blue().toBeLessThan(40)
  await blue().toBeGreaterThan(215)
  await page.locator('.stop').click()
  await expect(page.locator('iframe[data-hydra]')).toHaveCount(0)
})

test('a broken global shader produces a visible diagnostic while the music keeps playing', async ({
  page,
}) => {
  if (
    !(await perform(
      page,
      `await initHydra()
    setFunction({name:'badPaint',type:'src',glsl:'return undefinedVector;'})
    badPaint().out()`,
    ))
  )
    return
  await expect(page.locator('.viz')).toContainText(/shader/i)
  await expect(page.locator('.readiness')).toHaveText('Playing')
})

test('remote image needs a click on each run and can be removed without stopping the music', async ({
  page,
}) => {
  let requests = 0
  const url = 'https://media.example/green.png'
  await page.route(url, async (route) => {
    requests++
    const body = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, 300, 150)
      return ctx.canvas.toDataURL().split(',')[1]
    })
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'image/png',
      body: Buffer.from(body, 'base64'),
    })
  })
  if (
    !(await perform(
      page,
      `await initHydra()
    setFunction({name:'stillImage', type:'coord', glsl:'return _st;'})
    s0.initImage("${url}")
    src(s0).stillImage().out()`,
    ))
  )
    return
  const allow = page.getByRole('button', { name: 'Load image' })
  await expect(allow).toBeVisible()
  await expect(page.locator('.hydra-media')).toContainText('https://media.example')
  expect(requests).toBe(0)
  await allow.click()
  await expect.poll(async () => (await centerPixel(page))[1]).toBeGreaterThan(220)
  await page.getByRole('button', { name: 'Remove image' }).click()
  await expect.poll(async () => (await centerPixel(page))[1]).toBeLessThan(40)
  await page.locator('.stop').click()
  await page.locator('.run').click()
  await expect(allow).toBeVisible({ timeout: 10000 })
  expect(requests).toBe(1)
})

test('a consented remote video reaches WebGL as muted pixels and Stop releases its decoder', async ({
  page,
}) => {
  const url = 'https://media.example/clip.webm'
  let requests = 0
  await page.route(url, async (route) => {
    requests++
    const bytes = await page.evaluate(async () => {
      const ctx = document.createElement('canvas').getContext('2d')
      const stream = ctx.canvas.captureStream(20)
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
      const done = new Promise((resolve) => {
        recorder.ondataavailable = async (event) =>
          resolve(Array.from(new Uint8Array(await event.data.arrayBuffer())))
      })
      recorder.start()
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = '#ff00ff'
        ctx.fillRect(0, 0, 300, 150)
        await new Promise((r) => setTimeout(r, 60))
      }
      recorder.stop()
      stream.getTracks().forEach((track) => track.stop())
      return done
    })
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'video/webm',
      body: Buffer.from(bytes),
    })
  })
  if (
    !(await perform(
      page,
      `const {synth} = await initHydra({makeGlobal:false})
    synth.s0.initVideo('${url}')
    synth.src(synth.s0).out()`,
    ))
  )
    return
  test.skip(
    !(await page.evaluate(
      () =>
        window.MediaRecorder?.isTypeSupported('video/webm') && !!HTMLCanvasElement.prototype.captureStream,
    )),
    'Requires WebM MediaRecorder for the video fixture.',
  )
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:')) window.decoder = this
      return play.call(this)
    }
    const revoke = URL.revokeObjectURL
    URL.revokeObjectURL = (url) => {
      window.revokedURL = url
      return revoke(url)
    }
  })
  expect(requests).toBe(0)
  await page.getByRole('button', { name: 'Load video' }).click()
  await expect(page.locator('iframe[data-hydra]')).toHaveAttribute('data-media', 'video', { timeout: 10000 })
  await expect
    .poll(async () => {
      const [red, green, blue] = await centerPixel(page)
      return Math.min(red, blue) - green
    })
    .toBeGreaterThan(180)
  expect(requests).toBe(1)
  expect(await page.evaluate(() => window.decoder.muted)).toBe(true)
  const blobURL = await page.evaluate(() => window.decoder.src)
  await page.locator('.stop').click()
  await expect
    .poll(() => page.evaluate(() => [window.decoder.paused, window.decoder.src, window.revokedURL]))
    .toEqual([true, '', blobURL])
})

test('Hydra reports a refused media response and aborts an unfinished retry on Stop', async ({ page }) => {
  const url = 'https://media.example/denied.png'
  if (
    !(await perform(
      page,
      `await initHydra()
    s0.initImage('${url}')
    src(s0).out()`,
    ))
  )
    return
  await page.evaluate((address) => {
    const fetch = window.fetch
    let attempt = 0
    window.fetch = (url, options) => {
      if (url !== address) return fetch(url, options)
      if (!attempt++) return Promise.resolve(new Response(null, { status: 403 }))
      return new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => {
          window.aborted = true
          reject(options.signal.reason)
        })
      })
    }
  }, url)
  const allow = page.getByRole('button', { name: 'Load image' })
  await allow.click()
  await expect(page.locator('.hydra-media [role=status]')).toContainText('Media unavailable')
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await allow.click()
  await expect(page.locator('.hydra-media button')).toHaveText('Cancel')
  await page.locator('.stop').click()
  await expect.poll(() => page.evaluate(() => window.aborted)).toBe(true)
})

test('explicit vec2, vec3 and vec4 overrides color the expected WebGL channels', async ({ page }) => {
  if (
    !(await perform(
      page,
      `await initHydra()
    setFunction({ name:'vectorPaint', type:'src', inputs:[
      {name:'pair',type:'vec2',default:[0,0]},
      {name:'triple',type:'vec3',default:[0,0,0]},
      {name:'rgba',type:'vec4',default:[0,0,0,0]}
    ], glsl:'return vec4(pair.y, triple.z, rgba.b, rgba.a);'})
    vectorPaint([0,.25], [0,0,.5], [0,0,.75,1]).out()`,
    ))
  )
    return
  await expect
    .poll(async () => {
      const pixel = await centerPixel(page)
      return pixel.map((channel) => Math.round(channel / 64))
    })
    .toEqual([1, 2, 3, 4])
})
