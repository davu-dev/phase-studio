import { test, expect } from '@playwright/test'
import { layeredBank } from './sf2Fixture.mjs'

test('SF2 offline render retains linked stereo, tuned attack, velocity, gains and loops after pinning', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async data => {
    const { renderSong } = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const { importSoundfont } = await import('/src/strudel/soundfonts.js')
    const bank = new File([Uint8Array.from(atob(data), x => x.charCodeAt(0))], 'Synthetic.sf2')
    const { folder, handles } = await importSoundfont(bank)
    const set = createStrudelSet('Stack', [newFile('keys.strudel',
      'setcpm(60)\nnote("a4 a4").s("gm_piano").velocity("0.3 0.75").cut(1)')])
    set.samplePacks = { version:1, defaults:false, sources:[], folders:[folder] }
    const host = createSampleHost()
    host.remember(handles)
    const stage = host.begin(set)
    await stage.setup()
    for (const velocity of [0.3,0.75]) await stage.resolveSample(folder.name,'',0,{note:69,velocity})
    const { sampleLocks, bytes } = stage.snapshot()
    set.sampleLocks = sampleLocks
    const rate = 44100
    const wav = await renderSong(set, {
      sampleHost:createSampleHost(), readAsset:id=>bytes.get(id),
      range:{start:0,end:3840}, rate, channels:2,
    })
    const pcm = new Int16Array(await wav.arrayBuffer(), 44)
    function energy(channel, hz, start, length = 0.1) {
      let x=0, y=0
      for (let i=0; i<Math.round(length*rate); i++) {
        const v=pcm[(Math.round(start*rate)+i)*2+channel]
        const phase=2*Math.PI*i*hz/rate
        x+=v*Math.sin(phase)
        y+=v*Math.cos(phase)
      }
      return Math.hypot(x,y)/(length*rate)
    }
    return {
      soft:energy(0,200,0.2), absent:energy(0,400,0.2),
      left:energy(0,400,0.8), right:energy(1,600,0.8),
      bleed:energy(0,600,0.8)+energy(1,400,0.8),
      accent:energy(0,1000,0.52,0.02), tail:energy(0,1000,0.8),
    }
  }, layeredBank().toString('base64'))
  expect(result.soft).toBeGreaterThan(100)
  expect(result.absent).toBeLessThan(result.soft * 0.01)
  expect(result.left).toBeGreaterThan(100)
  expect(result.right / result.left).toBeCloseTo(10**(-60/200), 1)
  expect(result.bleed).toBeLessThan(result.left * 0.01)
  expect(result.accent).toBeGreaterThan(100)
  expect(result.tail).toBeLessThan(result.accent * 0.01)
})
