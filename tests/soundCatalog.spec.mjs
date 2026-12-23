import { expect, test } from '@playwright/test'
import { encodeStereo } from '../src/engine-encoding.js'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const search = page => page.getByLabel('Search Strudel sounds')
const code = page => page.locator('.sound-code code')
const headers = { 'Access-Control-Allow-Origin':'*' }
const tone = Float32Array.from({ length:24000 }, (_,i) => Math.sin(i*.14)*.3)
const wav = Buffer.from(await encodeStereo({left:tone,right:tone,rate:8000,format:'wav'},()=>{}).arrayBuffer())

async function open(page) {
  // Measure the actual signal reaching the live destination, including fades.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect
    let tap
    AudioNode.prototype.connect = function(target, ...args) {
      if (target !== this.context.destination || !(this.context instanceof AudioContext))
        return connect.call(this, target, ...args)
      // Worklet timers also connect a muted node. Meter the sum.
      if (!tap) {
        tap = this.context.createAnalyser()
        connect.call(tap, target)
      }
      connect.call(this, tap)
      const data = new Float32Array(tap.fftSize)
      window.previewPeak = () => {
        tap.getFloatTimeDomainData(data)
        return Math.max(...data.map(Math.abs))
      }
      return target
    }
  })
  await page.goto('/')
  await button(page,'Sample library').click()
  await button(page,'Strudel').click()
  await expect(button(page,'Preview sine')).toBeVisible()
}
const peak = page => page.evaluate(() => window.previewPeak?.() ?? 0)

test('browse offline, audition synth audio, search a bank alias and keep the project unchanged', async ({page}) => {
  const requests = []
  await page.route('https://**/*', route => { requests.push(route.request().url()); return route.abort() })
  await open(page)
  await button(page,'Preview sine').click()
  await expect.poll(() => peak(page), { intervals:[20,50,100] }).toBeGreaterThan(.005)
  await button(page,'Stop sine').click()
  await expect.poll(() => peak(page)).toBeLessThan(.0001)
  await search(page).fill('808 kick')
  await expect(page.locator('.strudel-play')).toHaveCount(1)
  await expect(code(page)).toHaveText('s("bd").bank("RolandTR808")')
  await page.getByLabel('Sound category').selectOption('Drum machines')
  await page.getByLabel('Drum bank').selectOption('RolandTR909')
  await expect(page.getByText('No matching sounds')).toBeVisible()
  await button(page,'Clear filters').click()
  await search(page).fill('bytebeat')
  await button(page,'Next variant for bytebeat').click()
  await expect.poll(() => peak(page), { intervals:[20,50,100] }).toBeGreaterThan(.001)
  await expect(code(page)).toHaveText('note("c4").s("bytebeat:1")')
  await button(page,'Packs').click()
  await expect.poll(() => peak(page)).toBeLessThan(.0001)
  await expect(page.getByLabel(/Use Strudel samples/)).not.toBeChecked()
  expect(requests).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.locator('.readiness')).toHaveText('Ready')
})

test('a denied request sends nothing, then the selected variant and pitch play and can be interrupted', async ({page}) => {
  const requests = []
  await page.route('https://strudel.b-cdn.net/**', route => {
    requests.push(new URL(route.request().url()).pathname)
    return route.fulfill({headers, contentType:'audio/wav', body:wav})
  })
  await open(page)
  await button(page,'Preview bd').click()
  await button(page,'Deny').click()
  await expect(page.getByRole('alert')).toContainText('permission denied')
  expect(requests).toEqual([])
  await button(page,'Next variant for bd').click()
  await button(page,'Allow origin').click()
  await expect.poll(() => peak(page)).toBeGreaterThan(.01)
  await expect(code(page)).toHaveText('s("bd:1")')
  expect(requests).toEqual(['/uzu-drumkit/bd/11_bd_mot4i.wav'])
  await button(page,'Stop bd').press('ArrowRight')
  await expect(code(page)).toHaveText('s("bd:2")')
  await expect.poll(() => requests.at(-1)).toBe('/uzu-drumkit/bd/12_bd_mot4i.wav')
  await button(page,'Previous variant for bd').click()
  await expect(code(page)).toHaveText('s("bd:1")')
  await expect(page.locator('.sound-loading')).toHaveCount(0)
  expect(requests).toHaveLength(2)
  await page.getByLabel('Note for piano', {exact:true}).selectOption({label:'C3'})
  await expect(code(page)).toHaveText('note("c3").s("piano")')
  await expect.poll(() => requests.at(-1)).toBe('/piano/C3v8.mp3')
  await expect.poll(() => peak(page)).toBeGreaterThan(.01)
  await button(page,'enable Strudel samples in Packs').click()
  await expect.poll(() => peak(page)).toBeLessThan(.0001)
  await expect(page.getByLabel(/Use Strudel samples/)).not.toBeChecked()
  await expect(page.locator('.packs .sample-list')).toHaveCount(0)
})

test('copying a preview from Quick actions leaves the running pattern and transport alone', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text => { window.copied = text }}})
  })
  await page.goto('/')
  const original = await page.locator('.cm-content').innerText()
  await button(page, 'Play').click()
  await expect(page.locator('.readiness')).toHaveText('Playing',{timeout:15000})
  await button(page,'Quick actions').click()
  const command = page.getByRole('combobox', {name:'Find an action, pattern or sound'})
  await command.fill('Strudel sounds')
  await command.press('Enter')
  await button(page,'Preview sine').click()
  await button(page,'Copy Strudel code').click()
  await expect.poll(() => page.evaluate(() => window.copied)).toBe('note("c4").s("sine")')
  await page.keyboard.press('Escape')
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect(page.locator('.cm-content')).toHaveText(original, {useInnerText:true})
  await page.locator('.stop').click()
})

test('a slow audition cannot start over its replacement or keep playing after close', async ({page}) => {
  let release
  const waiting = new Promise(resolve => { release = resolve })
  let requested = false
  await page.route('https://strudel.b-cdn.net/**', async route => {
    requested = true
    await waiting
    await route.fulfill({headers, contentType:'audio/wav', body:wav}).catch(()=>{})
  })
  await open(page)
  await button(page,'Preview bd').click()
  await button(page,'Allow origin').click()
  await expect.poll(() => requested).toBe(true)
  await button(page,'Preview sine').click()
  release()
  await expect.poll(() => peak(page), {intervals:[20,50,100]}).toBeGreaterThan(.005)
  await page.keyboard.press('Escape')
  await expect(page.locator('.strudel-sounds')).toHaveCount(0)
  await expect.poll(() => peak(page)).toBeLessThan(.0001)
})

test('browser filter carries over and an auditioned GM preset stays separate until added through Packs', async ({page}) => {
  await page.route('https://felixroos.github.io/**', route => route.fulfill({
    headers, contentType:'application/javascript',
    body:JSON.stringify({ zones:[{ midi:40, keyRangeLow:0, keyRangeHigh:127, originalPitch:6000,
      sampleRate:8000, file:wav.toString('base64') }] }),
  }))
  await open(page)
  await page.keyboard.press('Escape')
  await page.getByRole('tab',{name:'Sounds'}).click()
  await page.getByLabel('Filter project').fill('gm_violin')
  await button(page,'Browse Strudel sounds').click()
  await expect(search(page)).toHaveValue('gm_violin')
  await expect(button(page,'Preview gm_violin program 40')).toBeVisible()
  await search(page).press('Enter')
  await button(page,'Allow origin').click()
  await expect.poll(() => peak(page)).toBeGreaterThan(.005)
  await expect(code(page)).toHaveText('note("c4").s("gm_violin")')
  await button(page,'download program 40 in Packs').click()
  await expect(page.getByLabel('General MIDI instrument')).toHaveValue('40')
  await expect(page.locator('.packs .sample-list')).toHaveCount(0)
})

test('the library fits a narrow phone and the keyboard can step through synths', async ({page}) => {
  await open(page)
  await page.setViewportSize({width:360,height:740})
  await page.getByLabel('Sound category').selectOption('Synths')
  await search(page).press('ArrowDown')
  await expect(page.locator('.strudel-play').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.strudel-play').nth(1)).toBeFocused()
  await expect(code(page)).toContainText('supersaw')
  await page.getByLabel('Sound category').selectOption('Drum machines')
  await page.getByLabel('Drum bank').selectOption('SequentialCircuitsDrumtracks')
  for (const target of [page.locator('dialog[open]'), page.locator('.sound-results')])
    expect(await target.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})
