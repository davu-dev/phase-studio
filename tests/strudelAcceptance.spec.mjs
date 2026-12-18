import { test, expect } from '@playwright/test'

test('a live WAV records the actual performance before monitor gain and ends on Stop', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const song = createStrudelSet('Print', [
      newFile(
        'song.strudel',
        'setcpm(48)\nlead:note("a4 e4 c4 a3").s("sin").gain(slider(0.2)).punchcard()\nbeat:s("bd*4").orbit(1)',
      ),
    ])
    engine.setVolume(0)
    try {
      await engine.playSong(song)
      const recording = await engine.recordMix()
      await new Promise((r) => setTimeout(r, 700))
      engine.stop()
      const blob = await recording.result
      const bytes = new DataView(await blob.arrayBuffer())
      const rate = bytes.getUint32(24, true)
      const samples = new Int16Array(bytes.buffer, 44)
      return {
        seconds: samples.length / (rate * 2),
        audible: samples.some((x) => x > 1000),
        size: bytes.getUint32(40, true) === blob.size - 44,
      }
    } finally {
      engine.stop()
    }
  })
  expect(result).toMatchObject({ audible: true, size: true })
  expect(result.seconds).toBeGreaterThan(0.2)
  expect(result.seconds).toBeLessThan(2)
})

import { markers } from './compat/sampleFixtures.mjs'

test('multi-layer performance keeps a good revision and separates device output, capture and offline audio', async ({page}) => {
  test.setTimeout(60000)
  const osc = []
  await page.routeWebSocket('ws://localhost:8080/', socket => socket.onMessage(bytes=>osc.push(JSON.parse(bytes))))
  await page.route('https://markers.test/hit.wav', route=>route.fulfill({
    contentType:'audio/wav',body:markers(),headers:{'Access-Control-Allow-Origin':'*'},
  }))
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const {devices} = await import('/src/platform/devices.js')
    const {createSampleHost} = await import('/src/platform/sampleSources.js')
    const {createStrudelSet,newFile,exportProject,restoreLive} = await import('/src/project.js')
    const sampleHost = createSampleHost({ask:()=>true})
    const midi = []
    const out = {id:'one',name:'Receiver',send:bytes=>midi.push([...bytes]),clear(){}}
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map(),outputs:new Map([['one',out]])})})
    const song = createStrudelSet('Mixed set',[
      newFile('main.strudel', `setcpm(30)
await samples({hit:'https://markers.test/hit.wav'})
await initHydra()
osc(10,.1,.9).out()
tempo: cps("<.5 1>")
percussion: s("hit*4").gain(.16)
keys: note("a4*8").s("triangle").lpf(mousex.range(300,3000)).gain(slider(.3)).punchcard()`),
      newFile('chords.strudel', 'note("e3*4").gain(.1).csound("organ")'),
      newFile('ports.strudel', '$: note("c4*4").midi()\n$: s("bd*4").osc()'),
    ])
    const reopened = restoreLive(JSON.parse(JSON.stringify(exportProject(song))))
    const output = {}
    const wait = ms=>new Promise(r=>setTimeout(r,ms))
    try {
      await devices.open('midi')
      devices.select('output','one')
      await devices.open('osc','ws://localhost:8080',57120)
      engine.beginPerformance()
      const metadata = await engine.playSong(reopened,{sampleHost})
      output.visuals = !!metadata.hydra && !!metadata.interactive.global.length
      await wait(550)
      const broken = structuredClone(reopened)
      broken.patterns[1].source = 'note("e3"'
      try { await engine.playSong(broken,{sampleHost}) }
      catch (e) { output.recovered = engine.isPlaying() && !!e.message }
      const take = engine.finishPerformance()
      output.files = new Set(take.played.events.map(e=>e.fileId)).size
      output.csound = take.played.events.some(e=>e.csound?.instrument==='organ')
      output.external = take.played.events.some(e=>e.fileId===reopened.patterns[2].id)
      output.sample = sampleHost.snapshot().sampleLocks.hits.some(h=>h.selector==='hit')
      await engine.seek(960)
      await wait(350)
      engine.stop()
      output.midi = midi.some(([status,pitch])=>status===144 && pitch===60)
      output.source = song.patterns.every((p,i)=>p.source===reopened.patterns[i].source)
      const count = midi.length
      const blob = await engine.renderSong(reopened,{sampleHost,range:{start:0,end:7680},rate:44100,normalize:false})
      const data = new Int16Array(await blob.arrayBuffer(),44)
      output.duration = data.length/(2*44100)
      output.sound = data.some(sample=>Math.abs(sample)>100)
      output.silentPorts = count===midi.length
      return output
    } finally { engine.stop(); devices.disconnect() }
  })
  expect(result).toMatchObject({visuals:true,recovered:true,files:2,csound:true,external:false,sample:true,midi:true,
    source:true,sound:true,silentPorts:true})
  expect(result.duration).toBeCloseTo(3,3)
  expect(osc.some(packet=>packet.address==='/dirt/play' && packet.args.includes('bd'))).toBe(true)
})
