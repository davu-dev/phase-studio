import { expect, test } from '@playwright/test'

const custom = `registerSound('mytone', (time, value, onended) => {
  const ctx = getAudioContext()
  const source = new OscillatorNode(ctx, {type:'sine', frequency:Number(value.freq)})
  source.start(time)
  const node = source.connect(new GainNode(ctx, {gain:.3}))
  source.addEventListener('ended', () => { source.disconnect(); node.disconnect(); onended() })
  return {node, stop: end => source.stop(end)}
})
freq(220).s('mytone')`

test('custom nodes, ByteBeat, Dough, Kabelsalat and numeric worklets play live and render distinct WAVs', async ({page}) => {
  test.setTimeout(90000)
  await page.goto('/')
  const results = await page.evaluate(async sources => {
    const engine = await import('/src/engine.js')
    const {createStrudelSet,newFile} = await import('/src/project.js')
    const rows = []
    for (const source of sources) {
      const song = createStrudelSet('Extension',[newFile('main.strudel',source+'.analyze(7)')])
      try {
        await engine.playSong(song)
        let live = false
        const deadline = performance.now() + 2200
        while (performance.now() < deadline) {
          const tap = engine.getAnalyser(7)
          if (tap) {
            const data = new Float32Array(tap.fftSize)
            tap.getFloatTimeDomainData(data)
            if (data.some(x => Math.abs(x) > .001)) { live = true; break }
          }
          await new Promise(resolve=>setTimeout(resolve,20))
        }
        engine.stop()
        const wav = await engine.renderSong(song,{rate:44100,normalize:false,range:{start:0,end:3840}})
        const data = new Int16Array(await wav.arrayBuffer(),44)
        let energy = 0, crossings = 0
        for (let i=4410; i<44100; i+=2) {
          energy += (data[i]/32768)**2
          if (data[i] > 0 && data[i-2] <= 0) crossings++
        }
        rows.push({live,energy,crossings})
      } catch (error) { rows.push({error:error.message}) }
      finally { engine.stop() }
    }
    return rows
  },[
    custom,
    "freq(330).s('bytebeat').bbexpr('t').bbst(0)",
    "await initDough(); freq(440).s('sine').dough()",
    "freq(550).K(sine(sFreq).mul(0.25).out())",
    "registerWorklet('tone',(x,t,f)=>Math.sin(2*Math.PI*f*t)*.2); freq(660).worklet('tone')",
    "freq(220).s('sine')",
    "freq(220).s('sine').K(audioin().mul(0.25).out())",
    "registerChainEffect('postgain',({audioContext})=>new GainNode(audioContext,{gain:.25})); freq(220).s('sine').postgain(1)",
    "registerWorklet('quarter',x=>x*.25); freq(220).s('sine').worklet('quarter')",
    `registerProcessor('quarter', class extends AudioWorkletProcessor {
      process(inputs,outputs) {
        const input = inputs[0][0], output = outputs[0][0]
        for (let i=0; i<output.length; i++) output[i] = input[i] * 0.25
        return true
      }
    }); freq(220).s('sine').worklet('quarter')`,
  ])
  expect(results.map(r=>r.error).filter(Boolean)).toEqual([])
  for (const [i,frequency] of [220,330,440,550,660,220,220,220,220,220].entries()) {
    const row = results[i]
    expect(row.live,'live source ' + i).toBe(true)
    expect(row.energy,'PCM source ' + i).toBeGreaterThan(.05)
    expect(Math.abs(row.crossings-frequency*.45),'pitch source ' + i).toBeLessThan(4)
  }
  for (const wet of results.slice(6)) expect(wet.energy / results[5].energy).toBeCloseTo(.25**2,2)
})

test('extension source is visible before first use and a changed library requires review again', async ({page}) => {
  await page.goto('/')
  await page.getByTitle('Import',{exact:true}).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles([
    {name:'helper.mjs',mimeType:'text/plain',buffer:Buffer.from('// @phase-library tone\nexport const pitch = 220')},
    {name:'lead.strudel',mimeType:'text/plain',buffer:Buffer.from("const {pitch} = await import('local:tone'); freq(pitch).s('bytebeat')")},
  ])
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.locator('.run').click()
  const dialog = page.getByRole('dialog',{name:'Run this project’s code?'})
  await expect(dialog).toContainText('ByteBeat')
  await dialog.getByText('Review project source').click()
  await dialog.getByText('helper.mjs',{exact:true}).click()
  await expect(dialog.locator('pre').first()).toContainText('export const pitch = 220')
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.locator('.run').click()
  await page.getByRole('button',{name:'Run trusted code'}).click()
  await expect(page.locator('.readiness')).toHaveText('Playing',{timeout:12000})
  await page.locator('.stop').click()
  await page.getByTitle('helper.mjs',{exact:true}).first().click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('// @phase-library tone\nexport const pitch = 440')
  await page.locator('.run').click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button',{name:'Cancel'}).click()
})

test('a played custom voice survives capture, backup and Arrange without running the helper again', async ({page}) => {
  await page.goto('/')
  const result = await page.evaluate(async source => {
    const engine = await import('/src/engine.js')
    const { createStrudelSet, newFile, uid, exportProject, restoreLive } = await import('/src/project.js')
    const { recordPerformance } = await import('/src/arrange/performance.js')
    const { applyBatch } = await import('/src/studio/edits.js')
    const song = createStrudelSet('Take',[newFile('lead.strudel',source)])
    let take
    try {
      engine.beginPerformance()
      await engine.playSong(song)
      await new Promise(resolve=>setTimeout(resolve,800))
      take = engine.finishPerformance()
    } finally { engine.stop() }
    const base = {...structuredClone(song),mode:'arrange'}
    const edits = recordPerformance({...take,base,newId:uid},take.changes)
    const arranged = applyBatch(base,{projectId:base.id,revision:base.revision,edits})
    arranged.patterns[0].source = "throw Error('original source must not execute')"
    const backup = JSON.parse(JSON.stringify(exportProject(arranged)))
    const restored = restoreLive(backup)
    const wav = await engine.renderSong(restored,{rate:48000,normalize:false})
    const pcm = new Int16Array(await wav.arrayBuffer(),44)
    let cycles = 0
    for (let i=4800;i<28800;i+=2) if (pcm[i]>0 && pcm[i-2]<=0) cycles++
    return {cycles, kind:restored.clips[0].performance.events[0].value._phaseExtension.kind}
  },custom)
  expect(result.kind).toBe('graph')
  expect(Math.abs(result.cycles-55)).toBeLessThanOrEqual(1)
})
