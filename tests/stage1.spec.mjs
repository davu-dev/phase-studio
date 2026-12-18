import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { finishSong } from './fixtures/stage1.mjs'
import { unpackSong } from '../src/studio/bundle.js'

const build = process.env.PHASE_OFFLINE_BUILD
test.skip(!build, 'Set PHASE_OFFLINE_BUILD to a production build directory.')
const root = '/phase-studio/'
const content = {
  '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript',
  '.woff2':'font/woff2', '.png':'image/png', '.svg':'image/svg+xml', '.wasm':'application/wasm',
  '.webmanifest':'application/manifest+json',
}

async function openStudio(browser,url,offline) {
  const context = await browser.newContext()
  const external = []
  context.on('request', request => {
    const target = new URL(request.url())
    if (target.protocol.startsWith('http') && target.origin !== new URL(url).origin) external.push(target.origin)
  })
  let page = await context.newPage()
  await page.goto(url)
  if (offline) {
    await page.getByTitle('Settings',{exact:true}).click()
    await expect(page.getByText('Ready offline',{exact:true})).toBeVisible({timeout:15000})
    await page.close()
    await context.setOffline(true)
    page = await context.newPage()
    await page.goto(url)
  }
  async function load(buffer) {
    await page.getByTitle('Import',{exact:true}).click()
    await page.locator('dialog input[type=file]').setInputFiles({
      name:'Sixteen bars.phase.zip',mimeType:'application/zip',buffer,
    })
    await expect(page.locator('.project-selector')).toContainText('Sixteen bars',{timeout:10000})
    await expect(page.locator('.clip')).toHaveCount(4)
  }
  async function download(wav) {
    await page.getByTitle('Export',{exact:true}).click()
    const event = page.waitForEvent('download',{timeout:45000})
    if (wav) {
      await page.getByText('Export audio').click()
      await page.getByRole('button',{name:'Export WAV',exact:true}).click()
    } else await page.getByText('Project backup').click()
    const data = await readFile(await (await event).path())
    if (wav) await page.keyboard.press('Escape')
    return data
  }
  return { load,download,external,close:()=>context.close() }
}

// Browser oscillators and filters can differ in phase. Compare both channels
// in each half-beat and reject silence or a shifted breakdown in either render.
function levels(wav) {
  expect(wav.readUInt16LE(22)).toBe(2)
  expect(wav.readUInt32LE(24)).toBe(44100)
  expect(wav.readUInt32LE(40)).toBe(1411200*4)
  const amplitudes = []
  for (let beat=0; beat<128; beat++) {
    for (const channel of [0,1]) {
      let energy = 0
      for (let i=0;i<11025;i++) energy += wav.readInt16LE(44+4*(beat*11025+i)+2*channel)**2
      amplitudes.push(Math.sqrt(energy/11025))
    }
  }
  expect(Math.min(...amplitudes)).toBeGreaterThan(10)
  return amplitudes
}

test('finish a song then restore it offline in a second browser at the Pages path', async ({browser,browserName,playwright}) => {
  test.setTimeout(120000)
  const server = createServer(async (req,res)=>{
    const path = new URL(req.url,'http://localhost').pathname
    if (!path.startsWith(root)) return res.writeHead(404).end()
    const file = path.slice(root.length) || 'index.html'
    try {
      const bytes = await readFile(join(build,file))
      res.writeHead(200,{'Content-Type':content[extname(file)] ?? 'application/octet-stream'}).end(bytes)
    } catch { res.writeHead(404).end() }
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url = 'http://127.0.0.1:'+server.address().port+root
  let first, other, second
  try {
    const {bundle,audio} = await finishSong()
    first = await openStudio(browser,url,false)
    await first.load(Buffer.from(await bundle.arrayBuffer()))
    const portable = await first.download(false)
    const project = await unpackSong(new Blob([portable]))
    expect(project.assets.length).toBe(1)
    expect(Buffer.compare(project.assets[0].bytes,audio)).toBe(0)
    const original = levels(await first.download(true))
    expect(first.external).toEqual([])
    other = await playwright[browserName==='chromium'?'firefox':'chromium'].launch()
    second = await openStudio(other,url,true)
    await second.load(portable)
    const restored = levels(await second.download(true))
    expect(second.external).toEqual([])
    const ratio = restored.map((n,i)=>n/original[i])
    const overall = ratio.reduce((sum,n)=>sum+n,0)/ratio.length
    expect(Math.max(...ratio.map(n=>Math.abs(n/overall-1)))).toBeLessThan(.10)
  } finally {
    await first?.close()
    await second?.close()
    await other?.close()
    server.close()
    server.closeAllConnections()
  }
})
