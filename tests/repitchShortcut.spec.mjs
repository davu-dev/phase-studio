import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unpackSong } from '../src/studio/bundle.js'
import { encodeStereo } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'

test.use({ storageState:{ cookies:[], origins:[] }, viewport:{ width:1440, height:900 } })
const button = (page, name) => page.getByRole('button', { name, exact:true })
const clips = page => page.locator('.clip')
const clip = (page, name) => clips(page).filter({ hasText:name }).first()
const selected = page => page.locator('.clip[aria-pressed=true]')
const speed = page => page.locator('.region-speed output')
const length = page => page.getByLabel('Length in beats', { exact:true })
const mode = (page, name) => expect(page.locator('.region-modes').getByText(name)).toHaveAttribute('aria-pressed','true')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await button(page,'Skip tour').click()
  await expect(clips(page)).toHaveCount(17)
})

// Simulate actual repeated keydown events, including releasing Shift first.
async function hold(page, key, shift = false) {
  if (shift) await page.keyboard.down('Shift')
  for (let i=0; i<5; i++) await page.keyboard.down(key)
  if (shift) {
    await page.keyboard.up('Shift')
    for (let i=0; i<4; i++) await page.keyboard.down(key)
  }
  await page.keyboard.up(key)
}

async function stretch(page, ratio, during = false) {
  const target = selected(page)
  await target.locator('.resize-edge').hover()
  const edge = await target.locator('.resize-edge').boundingBox()
  const dx = (await target.boundingBox()).width * (ratio - 1)
  const x = edge.x + edge.width/2, y = edge.y + edge.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, {steps:6})
  if (during) await hold(page,'r',true)
  await page.mouse.up()
}

test('Shift+R never repeats piano or drum placements and each plain R or D press creates only one copy', async ({page}) => {
  for (const name of ['Simple chords', 'Pulse groove']) {
    await clip(page,name).click()
    await hold(page,'r',true)
    const confirm = page.getByRole('dialog',{name:'Render and repitch'})
    await expect(confirm).toBeVisible()
    await button(confirm,'Cancel').click()
    await expect(clips(page)).toHaveCount(17)
    await expect(selected(page)).toContainText(name)
  }
  await expect(button(page,'Undo project edit')).toBeDisabled()
  await selected(page).click()
  await hold(page,'r')
  await expect(clips(page)).toHaveCount(18)
  await page.keyboard.press('r')
  await expect(clips(page)).toHaveCount(19)
  await hold(page,'d')
  await expect(clips(page)).toHaveCount(20)
  await page.keyboard.press('Control+z')
  await expect(clips(page)).toHaveCount(19)
})

test('holding Shift+R on a real take stretches one pass, keeps the next clip and survives reload', async ({page}) => {
  await clip(page,'Vox take 02').click()
  await mode(page,'Trim')
  await hold(page,'r',true)
  await mode(page,'Repitch')
  await expect(clips(page)).toHaveCount(17)
  await stretch(page,2)
  await expect(length(page)).toHaveValue('32')
  await expect(speed(page)).toHaveText('0.5× · -12 st')
  await expect(clip(page,'Vox phrases')).toHaveAttribute('aria-description',/^Bar 9, 4 bars/)
  await expect(page.locator('.save-status')).toHaveText('Saved in this browser')
  await page.reload()
  await clip(page,'Vox take 02').click()
  await mode(page,'Repitch')
  await expect(speed(page)).toHaveText('0.5× · -12 st')
  await expect(clips(page)).toHaveCount(17)
  await hold(page,'r',true)
  await mode(page,'Trim')
  await expect(clips(page)).toHaveCount(17)
})

test('Shift+R during an edge drag updates the preview and commits one undoable edit', async ({page}) => {
  await clip(page,'Vox take 02').click()
  await stretch(page,.5,true)
  await mode(page,'Repitch')
  await expect(speed(page)).toHaveText('2× · +12 st')
  await expect(length(page)).toHaveValue('8')
  await expect(clips(page)).toHaveCount(17)
  await button(page,'Undo project edit').click()
  await mode(page,'Trim')
  await expect(length(page)).toHaveValue('16')
  await expect(button(page,'Undo project edit')).toBeDisabled()
})

test('render and repitch replaces only one placement, produces real PCM, and undo restores its link', async ({page}) => {
  test.setTimeout(90000)
  const chords = clips(page).filter({hasText:'Simple chords'})
  await chords.nth(1).click()
  await page.keyboard.press('Shift+r')
  await button(page.getByRole('dialog'),'Render and repitch').click()
  await expect(page.getByRole('dialog')).toHaveCount(0,{timeout:60000})
  await mode(page,'Repitch')
  await expect(selected(page)).toHaveAttribute('aria-description',/^Bar 5, 4 bars/)
  await expect(selected(page).locator('.audio-peaks canvas')).toBeVisible()
  await expect(page.locator('.clip .clip-notes')).toHaveCount(12)
  await stretch(page,2)
  await expect(speed(page)).toHaveText('0.5× · -12 st')
  await expect(clips(page)).toHaveCount(17)
  await expect(page.locator('.save-status')).toHaveText('Saved in this browser')
  await page.getByTitle('Export',{exact:true}).click()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button',{name:/^Project backup/}).click()
  const {song,assets} = await unpackSong(new Blob([await readFile(await (await downloaded).path())]))
  const original = song.patterns.find(p => p.name === 'Simple chords.strudel')
  expect(song.clips.filter(c => c.patternId === original.id)).toHaveLength(3)
  const rendered = song.clips.find(c => c.region?.playbackRate)
  expect(rendered.region.loop).toBe(false)
  expect(rendered.region.playbackRate).toBeCloseTo(.5,4)
  const {bytes} = assets.find(a => a.asset.id === rendered.assetId)
  const pcm = decodeWav(bytes)
  expect(pcm.frames / pcm.sampleRate).toBeCloseTo(16 * 60 / 124, 4)
  expect(pcm.channelData[0].some(x => Math.abs(x) > .01)).toBe(true)
  await button(page,'Undo project edit').click()
  await expect(length(page)).toHaveValue('16')
  await button(page,'Undo project edit').click()
  await expect(selected(page).locator('.clip-notes')).toBeVisible()
  await expect(chords.locator('.clip-linked')).toHaveCount(4)
  await expect(clips(page)).toHaveCount(17)
})


test('clip tools and the render action fit a 320 px screen', async ({page}) => {
  await page.setViewportSize({width:320,height:710})
  const controls = page.getByRole('group',{name:'Clip settings'})
  await expect(button(controls,'Close clip settings')).toBeInViewport({ratio:.99})
  await expect(button(controls,'Render and repitch')).toBeInViewport({ratio:.99})
  expect(await controls.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await button(controls,'Render and repitch').click()
  await button(page.getByRole('dialog'),'Cancel').click()
  await expect(clips(page)).toHaveCount(17)
})


// Listen to the downloaded mix in quarter-second windows. The two different
// tones distinguish a repeated source from a stretched single traversal.
async function verifyWave(page, seconds, expected) {
  await expect(clips(page)).toHaveCount(1)
  await expect(length(page)).toHaveValue(String(seconds * 2))
  await page.locator('.export').click()
  await page.getByText('Export audio').click()
  const file = page.waitForEvent('download')
  await button(page,'Export WAV').click()
  const {channelData,sampleRate,frames} = decodeWav(await readFile(await (await file).path()))
  expect(frames).toBe(seconds * sampleRate)
  for (const samples of channelData) {
    // Sample the first and last windows of each tone too. A source can
    // stop early even when the exported file has the expected duration.
    for (let i=0; i<seconds*4; i++) {
      const tone = expected[Math.floor(i * expected.length / (seconds*4))]
      const start = i * sampleRate / 4
      const segment = samples.subarray(start, start + sampleRate / 4)
      if (tone === 0) {
        expect(segment.every(x => Math.abs(x) < .001)).toBe(true)
      } else {
        expect(segment.some(x => Math.abs(x) > .05)).toBe(true)
        let crossings = 0
        for (let n=1; n<segment.length; n++) if (segment[n-1] <= 0 && segment[n] > 0) crossings++
        expect(Math.abs(crossings * 4 - tone),'Hz deviation at '+(start/sampleRate)+' s').toBeLessThanOrEqual(4)
      }
    }
  }
}

test('dragging an imported WAV in Arrange trims, loops or repitches the exported audio as selected', async ({page}) => {
  test.setTimeout(90000)
  const rate = 48000
  const left = Float32Array.from({length:2*rate}, (_,i) => .4*Math.sin(2*Math.PI*(i<rate?220:440)*i/rate))
  const blob = encodeStereo({left,right:left,rate,format:'wav'},()=>{})
  const wav = {name:'Two tones.wav', mimeType:'audio/wav', buffer:Buffer.from(await blob.arrayBuffer())}
  await page.locator('.project-selector').click()
  await button(page,'New audio project').click()
  await page.locator('[data-initial]').fill('WAV drag')
  await page.locator('dialog button[type=submit]').click()
  await button(page,'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles(wav)
  await button(page,'Place at playhead').click()
  await button(page.locator('.timeline-tools'),'Zoom in').click()
  await mode(page,'Trim')
  await stretch(page,.5)
  await verifyWave(page,1,[220,220])
  await stretch(page,4)
  await verifyWave(page,4,[220,440,0,0])
  await stretch(page,.5)
  await page.locator('.region-modes').getByText('Loop').click()
  await stretch(page,2)
  await verifyWave(page,4,[220,440,220,440])
  await selected(page).click()
  await hold(page,'r',true)
  await mode(page,'Repitch')
  await verifyWave(page,4,[110,110,220,220])
  await stretch(page,.25)
  await verifyWave(page,1,[440,880])
  await button(page,'Undo project edit').click()
  await expect(speed(page)).toHaveText('0.5× · -12 st')
  await expect(page.locator('.save-status')).toHaveText('Saved in this browser')
  await page.reload()
  await clip(page,'Two tones').click()
  await mode(page,'Repitch')
  await verifyWave(page,4,[110,110,220,220])
  await page.locator('.export').click()
  const file = page.waitForEvent('download')
  await page.getByRole('button',{name:/^Project backup/}).click()
  const {assets} = await unpackSong(new Blob([await readFile(await (await file).path())]))
  expect(assets).toHaveLength(1)
  expect(wav.buffer.equals(assets[0].bytes)).toBe(true)
})
