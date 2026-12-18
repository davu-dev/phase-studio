import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

const build = process.env.PHASE_OFFLINE_BUILD
test.skip(!build, 'Set PHASE_OFFLINE_BUILD to a production build directory.')
const root = '/phase-studio/'
const content = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
}

test('second launch without network under /phase-studio/ renders after an incomplete update', async ({ page, context }) => {
  test.setTimeout(60000)
  let version = 'initial'
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname
    const file = path.slice(root.length) || 'index.html'
    if (!path.startsWith(root) || (version === 'incomplete' && file === 'phase.svg')) {
      response.writeHead(404).end()
      return
    }
    try {
      const data = await readFile(join(build, file))
      response.writeHead(200, { 'Content-Type': content[extname(file)] ?? 'application/octet-stream' })
      response.end(file === 'sw.js' ? data.toString() + '\n// ' + version : data)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise(resolve => server.listen(Number(process.env.PHASE_OFFLINE_PORT ?? 0), '127.0.0.1', resolve))
  try {
    const url = 'http://127.0.0.1:' + server.address().port + root
    await page.goto(url)
    await page.getByTitle('Settings', { exact: true }).click()
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible({ timeout: 10000 })
    const urls = await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys())[0])
      return (await cache.keys()).map(request => request.url)
    })
    expect(urls.every(path => path.startsWith(url) && !path.includes('?'))).toBe(true)
    expect(urls).toContain(url + 'icons/phase-512.png')
    async function installUpdate() {
      const registration = await navigator.serviceWorker.ready
      const done = new Promise(resolve => registration.addEventListener('updatefound', () => {
        const worker = registration.installing
        worker.addEventListener('statechange', () => {
          if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state)
        })
      }, { once: true }))
      await registration.update()
      return done
    }
    version = 'incomplete'
    expect(await page.evaluate(installUpdate)).toBe('redundant')
    await page.close()
    await context.setOffline(true)
    const reopened = await context.newPage()
    await reopened.goto(url)
    await reopened.getByTitle('Import', { exact: true }).click()
    await reopened.getByLabel('Open code as a new Strudel set').check()
    await reopened.locator('dialog input[type=file]').setInputFiles({
      name: 'offline.strudel', mimeType: 'text/plain', buffer: Buffer.from("note('a4').s('sine').lpf(1200)"),
    })
    await reopened.locator('.run').click()
    await reopened.getByRole('button', { name: 'Run trusted code' }).click()
    await expect(reopened.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
    await reopened.locator('.stop').click()
    await reopened.getByTitle('Export', { exact: true }).click()
    await reopened.getByText('Export audio').click()
    await reopened.getByLabel('Cycles', { exact: true }).fill('1')
    const download = reopened.waitForEvent('download')
    await reopened.getByRole('button', { name: 'Export WAV', exact: true }).click()
    const wav = await readFile(await (await download).path())
    expect(wav.readUInt32LE(40)).toEqual(44100 * 4 * 2)
    expect(wav.subarray(44).some(byte => byte)).toBe(true)

    // A successful update must wait while the existing controlled client
    // keeps playing. No forced activation or page reload is allowed.
    await reopened.locator('.run').click()
    await expect(reopened.locator('.readiness')).toHaveText('Playing')
    await context.setOffline(false)
    version = 'complete'
    expect(await reopened.evaluate(installUpdate)).toBe('installed')
    await expect(reopened.locator('.readiness')).toHaveText('Playing')
    await reopened.getByTitle('Settings', { exact: true }).click()
    await expect(reopened.getByText(/Update ready/)).toBeVisible()
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
