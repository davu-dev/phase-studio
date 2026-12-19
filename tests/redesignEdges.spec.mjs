import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createStrudelSet, exportProjectV2, newFile, uid } from '../src/project.js'
import { newClip } from '../src/arrange/placements.js'
import { decodeWav } from '../src/platform/media.js'

const button = (root,name) => root.getByRole('button',{name,exact:true})

test('rendering the last code clip keeps its resolved tempo and full waveform until undo',async ({page})=>{
  test.setTimeout(60000)
  const song=createStrudelSet('Code clock',[newFile('Tone','setcpm(15)\nnote("a3 a3 a4 a4").s("sine")')])
  song.bpm=120
  song.mode='arrange'
  song.clips=[newClip(uid(),song.patterns[0].id,song.tracks[0].id,0,3840)]
  await page.goto('/')
  await button(page,'Skip tour').click()
  await button(page,'Import').click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name:'Clock.phase.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(exportProjectV2(song))),
  })
  const part=page.locator('.clip')
  await part.click()
  await page.keyboard.press('Shift+r')
  await button(page,'Run trusted code').click()
  await button(page.getByRole('dialog'),'Render and repitch').click()
  await expect(part.locator('canvas')).toBeVisible({timeout:25000})
  const tempo=page.getByLabel('Tempo',{exact:true})
  await expect(tempo).toHaveValue('60')
  await expect(page.locator('.region-speed output')).toHaveText('1× · 0 st')
  const length=page.getByLabel('Length in beats',{exact:true})
  await length.fill('8')
  await length.press('Enter')
  await expect(page.locator('.region-speed output')).toHaveText('0.5× · -12 st')
  await button(page,'Export').click()
  await page.getByText('Export audio').click()
  const download=page.waitForEvent('download')
  await button(page,'Export WAV').click()
  const {channelData:[audio],sampleRate}=decodeWav(await readFile(await (await download).path()))
  expect(audio.length).toBe(sampleRate*8)
  expect(audio.slice(6*sampleRate).some(x=>Math.abs(x)>.01)).toBe(true)
  await button(page,'Undo project edit').click()
  await button(page,'Undo project edit').click()
  await expect(tempo).toHaveValue('120')
  await expect(part.locator('canvas')).toHaveCount(0)
  await expect(part).toContainText('Tone')
})

test('losing focus during the first arpeggiator rest cancels scheduled notes before the first voice',async ({page})=>{
  await page.goto('/')
  await button(page,'Skip tour').click()
  await button(page,'Sound Lab').click()
  const synth=page.locator('.voice-lab')
  await button(synth,'Playing tools').click()
  const dialog=page.locator('dialog')
  await dialog.getByLabel('Order',{exact:true}).selectOption('Up')
  await dialog.getByLabel('Steps / beat',{exact:true}).selectOption('2')
  await dialog.getByLabel('Rhythm',{exact:true}).fill('-x')
  await button(dialog,'Save sound').click()
  await expect(dialog).toHaveCount(0)
  await page.evaluate(()=>{
    const start=OscillatorNode.prototype.start
    window.starts=0
    OscillatorNode.prototype.start=function(...args){window.starts++;return start.apply(this,args)}
  })
  await page.keyboard.down('a')
  await expect(button(synth,'C3')).toHaveAttribute('aria-pressed','true')
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  await page.waitForTimeout(450)
  expect(await page.evaluate(()=>window.starts)).toBe(0)
  await expect(button(synth,'C3')).toHaveAttribute('aria-pressed','false')
  await page.keyboard.up('a')
})
