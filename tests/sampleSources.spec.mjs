import { test, expect } from '@playwright/test'
import { encodeStereo } from '../src/engine-encoding.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function edit(page, code) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText(code)
}
async function open(page) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await page.locator('.popover button').filter({ hasText: 'New project' }).click()
  await page.locator('[data-initial]').fill('Sampler')
  await page.locator('dialog button[type=submit]').click()
}
test('samples waits for consent on Play, loads just the selected hit and exposes its map', async ({page}) => {
  const requests = []
  const left = Float32Array.from({length: 8000}, (_, i) => Math.sin(2 * Math.PI * 240 * i / 8000))
  const wav = Buffer.from(await encodeStereo({ left, right: left, rate: 8000, format: 'wav' }, () => {}).arrayBuffer())
  await page.route('https://samples.test/**', route => {
    const path = new URL(route.request().url()).pathname
    requests.push(path)
    const headers = { 'Access-Control-Allow-Origin': '*' }
    return path.endsWith('.json')
      ? route.fulfill({ headers, json: { MyKit_bd: ['one.wav', 'two.wav'] } })
      : route.fulfill({ headers, body: wav, contentType: 'application/octet-stream' })
  })
  await open(page)
  await edit(page, "samples('https://samples.test/strudel.json')\ns('bd:3').bank('MyKit')")
  await expect(page.getByText("Draft saved")).toBeAttached()
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('samples.test')
  expect(requests).toEqual([])
  await page.locator('.run').click()
  await expect(button(page, 'Allow origin')).toBeVisible({ timeout: 3500 })
  expect(requests).toEqual([])
  await button(page, 'Allow origin').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  expect(requests).toEqual(['/strudel.json', '/two.wav'])
  await page.locator('.stop').click()
  await button(page, 'Sample library').click()
  await button(page, 'Packs').click()
  await expect(page.locator('dialog')).toContainText(/mykit_bd/i)
  await expect(page.locator('dialog')).toContainText(/2 variants/)
})

test('denied origin never fetches, Stop cancels slow preload, failed update leaves the graph running', async ({page}) => {
  const requests = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('https://slow.test/**', async route => {
    requests.push(route.request().url())
    await pending
    await route.abort().catch(() => {})
  })
  await open(page)
  await edit(page, "samples({drone:'https://slow.test/slow.wav'})\ns('drone')")
  await page.locator('.run').click()
  await button(page,'Deny').click()
  await expect(page.locator('.workspace')).toContainText(/denied/i)
  expect(requests).toEqual([])
  await page.locator('.run').click()
  await button(page,'Allow origin').click()
  await expect.poll(() => requests.length).toBe(1)
  await page.locator('.stop').click()
  release()
  await edit(page, "s('bd')")
  await expect(page.locator('.cm-content')).toHaveText("s('bd')")
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await edit(page, "samples({other:'https://slow.test/unused.wav'})\ns('missing')")
  await page.locator('.run').click()
  await expect(page.locator('.workspace')).toContainText('Sample is missing')
  await expect(page.locator('.stop')).toBeEnabled()
  expect(requests).toHaveLength(1)
})

test('export uses an explicitly approved local server and a decoded pack waveform', async ({page}) => {
  const { readFile } = await import('node:fs/promises')
  const { decodeWav } = await import('../src/platform/media.js')
  const { estimateRoot } = await import('../src/sampler/pitch.js')
  const left = Float32Array.from({length: 16000}, (_, i) => .5*Math.sin(2*Math.PI*330*i/16000))
  const wav = Buffer.from(await encodeStereo({ left, right:left, rate:16000, format:'wav' }, () => {}).arrayBuffer())
  await page.route('http://localhost:5432/**', route => {
    const headers = { 'Access-Control-Allow-Origin':'*' }
    return route.request().url().endsWith('/') ? route.fulfill({ json:{bd:['/tone.wav']},headers })
      : route.fulfill({ body:wav,headers })
  })
  await open(page)
  await edit(page, "samples('local:')\ns('bd')")
  await page.locator('.export').click()
  await page.getByRole('button',{ name:/Export audio/ }).click()
  await page.getByLabel('Cycles').fill('1')
  const download = page.waitForEvent('download')
  await button(page,'Export WAV').click()
  await expect(page.getByRole('dialog',{ name:'Sample permission' })).toContainText('http://localhost:5432')
  await button(page,'Allow origin').click()
  const { channelData:[mix],sampleRate } = decodeWav(await readFile(await (await download).path()))
  expect(estimateRoot(mix.slice(0,sampleRate*.8),sampleRate).hz).toBeCloseTo(330,0)
})

test('reopened pack never contacts an approved origin until a fresh approval', async ({page}) => {
  const requests = []
  await page.route('https://packs.test/**', route => {
    requests.push(route.request().url())
    return route.fulfill({json:{MyKit_bd:['bd.wav'],keys:{a4:'tone.wav',a3:'low.wav'}},headers:{'Access-Control-Allow-Origin':'*'}})
  })
  await open(page)
  await edit(page,"s('bd').bank('MyKit')")
  await button(page,'Sample library').click()
  await button(page,'Packs').click()
  await page.getByLabel('Sample source').fill('https://packs.test/strudel.json')
  await button(page,'Load').click()
  await button(page,'Allow origin').click()
  await expect(page.getByText('keys · 2 roots')).toBeVisible()
  await page.getByText('keys · 2 roots').click()
  await expect(page.locator('.packs')).toContainText('a4')
  await expect(page.getByText('Saved in this browser')).toBeAttached()
  expect(requests).toHaveLength(1)
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('MyKit')
  expect(requests).toHaveLength(1)
  await page.locator('.run').click()
  await button(page,'Deny').click()
  await expect(page.locator('.workspace')).toContainText('denied')
  expect(requests).toHaveLength(1)
})
