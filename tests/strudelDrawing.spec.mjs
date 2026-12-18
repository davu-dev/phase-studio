import { test, expect } from '@playwright/test'

async function run(page, code) {
  await page.goto('/')
  await page.getByTitle('Import', { exact:true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name:'drawing.strudel', mimeType:'text/plain', buffer:Buffer.from(code)
  })
  await page.locator('.run').click()
  await page.getByRole('button', {name:'Run trusted code'}).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', {timeout:12000})
  return page.locator('.viz canvas[data-strudel-visual=draw]')
}

test('draw and onPaint share real pixels and the cycle clock, retaining lexical variables and Haps', async ({page}) => {
  const surface = await run(page, `
    const c = getDrawContext()
    const green = '#00ff00'
    note("c3 d3").s("sine")
      .draw((haps, now, end, pat) => {
        if (end > now && haps.some(h => h.hasOnset()) && pat.queryArc) {
          c.fillStyle = green
          c.fillRect(0,0,c.canvas.width/2,c.canvas.height)
        }
      }, {lookahead: 1})
      .onPaint((ctx, t, haps, range) => {
        if (haps.some(h => h.isActive(t)) && range[0] < 0 && getTime() === t) {
          ctx.fillStyle = t%1 < .5 ? '#ff0000' : '#0000ff'
          ctx.fillRect(ctx.canvas.width/2,0,ctx.canvas.width/2,ctx.canvas.height)
        }
      })
  `)
  await expect(surface).toBeVisible()
  const colors = new Set()
  await expect.poll(async () => {
    const [left,right] = await surface.evaluate(c => [0.25,0.75].map(x =>
      [...c.getContext('2d').getImageData(c.width*x,c.height/2,1,1).data].join(',')))
    if (left === '0,255,0,255') colors.add(right)
    return colors.has('255,0,0,255') && colors.has('0,0,255,255')
  }, {timeout:7000}).toBe(true)
  await page.locator('.stop').click()
  await expect(surface).toHaveCount(0)
})

test('draw counts a boundary onset once and refreshes onPaint predictions on live input', async ({ page }) => {
  await page.goto('/')
  const colors = await page.evaluate(async () => {
    const { startLanguage } = await import('/src/strudel/evaluate.js')
    const { runtimePin } = await import('/src/strudel/profile.js')
    const session = await startLanguage(new AbortController().signal)
    try {
      const source = `let count, behind
        note(60).gain(mousex)
          .draw(haps => count = haps.length)
          .draw(haps => behind = haps.length, {id:2, lookbehind:1})
          .onPaint((ctx, now, haps) => {
            const next = haps.find(h => +h.whole.begin === 1)
            ctx.fillStyle = count === 1 && behind === 1 ? (next.value.gain > .5 ? 'blue' : 'red') : 'black'
            ctx.fillRect(0,0,10,10)
          })`
      const song = { profile:'strudel', runtimePin, mode:'live', bpm:120, patterns:[{id:'f',kind:'code',source}] }
      await session.request({run: 4, song})
      const ctx = document.createElement('canvas').getContext('2d')
      const result = []
      for (const [cycle, mousex] of [[0,0],[.1,0],[.2,1]]) {
        const bitmap = await session.request({
          paint: {width:10,height:10,cycle,cps:.5,seconds:cycle*2,inputs:{mousex}}
        })
        ctx.drawImage(bitmap,0,0)
        bitmap.close()
        result.push([...ctx.getImageData(5,5,1,1).data])
      }
      return result
    } finally {
      session.close()
    }
  })
  expect(colors).toEqual([[255,0,0,255], [255,0,0,255], [0,0,255,255]])
})

test('Tideglass feeds a handwritten painter into a live custom Hydra transform', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Examples & patterns', exact: true }).click()
  await page.getByRole('button', {name:/Tideglass/}).click()
  await page.getByRole('button', {name:'Open as new project'}).click()
  await page.locator('.run').click()
  await page.getByRole('button', {name:'Run trusted code'}).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', {timeout:12000})
  const canvas = page.locator('.viz canvas[data-strudel-visual=draw]')
  await expect.poll(() => canvas.evaluate(c => {
    const data = c.getContext('2d').getImageData(0,0,c.width,c.height).data
    return data.some((v, i) => !(i%4) && v > 200)
  })).toBe(true)
  if (await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))) {
    const hydra = page.locator('iframe[data-hydra]')
    await expect(hydra).toHaveAttribute('data-feed','active')
    const first = await hydra.screenshot()
    await expect.poll(async () => !first.equals(await hydra.screenshot())).toBe(true)
  }
  await page.locator('.stop').click()
  await expect(canvas).toHaveCount(0)
})

test('animation callbacks receive a scaled value and can paint alongside a musical layer', async ({page}) => {
  const canvas = await run(page, `
    x(.5).y(.1).w(.5).h(.9).animate({callback: (ctx, v, hap) => {
      if (v.w > 1 && hap.value.w === .5) {
        ctx.fillStyle = '#00ffff'
        ctx.fillRect(v.x,v.y,v.w,v.h)
      }
    }})
    note("a4*2").gain(.1)
  `)
  await expect.poll(() => canvas.evaluate(c =>
    [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data])).toEqual([0,255,255,255])
  await page.locator('.stop').click()
})

test('a failed animation query reports the original problem and leaves the song playing', async ({ page }) => {
  const surface = await run(page, `x(.5).fmap(() => { throw Error('bad animation') }).animate()
    note("d4").gain(.1)`)
  await expect(surface).toHaveAttribute('aria-label', /bad animation/)
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
})

test('a broken painter reports the error once while the audio clock keeps running', async ({page}) => {
  const surface = await run(page, `note("e4*4").onPaint(() => {throw Error('bad brush')})`)
  await expect(surface).toHaveAttribute('aria-label', /bad brush/)
  await page.waitForTimeout(400)
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
})
