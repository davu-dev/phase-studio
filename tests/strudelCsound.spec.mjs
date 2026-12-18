import { test, expect } from '@playwright/test'

test('Csound WASM is audible and stopping it leaves the transport reusable', async ({ page }) => {
  await page.goto('/')
  const peaks = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    async function listen(code) {
      const song = createStrudelSet('Test', [newFile('test.strudel', code)])
      try {
        await engine.playSong(song)
        const tap = engine.getAnalyser()
        const buf = new Float32Array(tap.fftSize)
        const deadline = performance.now() + 2500
        while (performance.now() < deadline) {
          tap.getFloatTimeDomainData(buf)
          if (buf.some((x) => Math.abs(x) > 0.005)) return true
          await new Promise((r) => setTimeout(r, 20))
        }
        return false
      } finally {
        engine.stop()
      }
    }
    return [await listen("note('a4').fast(4).csound('organ')"), await listen("note('a4').s('sine')")]
  })
  expect(peaks).toEqual([true, true])
})

test('offline Csound follows track mute, pitch and timing across two files', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const song = createStrudelSet('Two voices', [
      newFile('muted.strudel', "note('c5').csound('triangle')"),
      newFile('melody.strudel', "loadCsound`\ninstr Tone\nasig oscili p5, p4\nouts asig, asig\nendin\n`\nnote(\"~ a4\").csound('Tone')"),
    ])
    song.tracks[0].muted = true
    const blob = await renderSong(song, { range: { start: 0, end: 3840 }, normalize: false, rate: 48000 })
    const ctx = new OfflineAudioContext(2, 96000, 48000)
    const data = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
    const signal = data.slice(48000, 60000)
    return {
      length: data.length,
      quiet: !data.slice(0, 47900).some(x => Math.abs(x) > 0.001),
      audible: signal.some(x => Math.abs(x) > 0.01),
      crossings: signal.filter((x, i) => x > 0 && signal[i - 1] <= 0).length,
    }
  })
  expect(result).toMatchObject({ length: 96000, quiet: true, audible: true })
  expect(Math.abs(result.crossings - 110)).toBeLessThanOrEqual(1)
})

test('Arrange routes Csound to the placement track in playback and WAV export', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const song = createStrudelSet('Placed', [
      newFile('keys.strudel', "note('a4').fast(4).csound('organ')"),
      newFile('other.strudel', 'silence'),
    ])
    song.mode = 'arrange'
    song.tracks[0].muted = true
    song.clips = [{ id: 'keys', trackId: song.tracks[1].id, patternId: song.patterns[0].id,
      start: 2400, length: 1440, offset: 0, clock: 'local' }]
    const blob = await engine.renderSong(song, { normalize: false })
    const ctx = new OfflineAudioContext(2, 88200, 44100)
    const data = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
    const starts = data.findIndex(x => Math.abs(x) > 0.005) / 44100
    let live = false
    try {
      await engine.playSong(song)
      const tap = engine.getAnalyser()
      const buf = new Float32Array(tap.fftSize)
      const deadline = performance.now() + 2800
      while (performance.now() < deadline) {
        tap.getFloatTimeDomainData(buf)
        if (buf.some(x => Math.abs(x) > 0.005)) { live = true; break }
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    } finally {
      engine.stop()
    }
    return { starts, live }
  })
  expect(result.starts).toBeCloseTo(1.25, 2)
  expect(result.live).toBe(true)
})

test('export starting inside a Csound gate keeps the remaining note', async ({ page }) => {
  await page.goto('/')
  const audible = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    const song = createStrudelSet('Seek', [newFile('keys.strudel', "note('a4').csound('triangle')")])
    const blob = await renderSong(song, { range: { start: 960, end: 1440 }, normalize: false })
    const ctx = new OfflineAudioContext(2, 11025, 44100)
    const data = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
    return data.some(x => Math.abs(x) > 0.01)
  })
  expect(audible).toBe(true)
})

test('local orchestra imports as editable text and only runs with trusted code', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles([
    {
      name: 'chime.orc', mimeType: 'text/plain',
      buffer: Buffer.from('; literal ' + String.fromCharCode(96) + ' and ${missingVariable}\ninstr Chime\nasig oscili p5, p4\nouts asig, asig\nendin\n'),
    },
    { name: 'tune.strudel', mimeType: 'text/plain', buffer: Buffer.from("note('c4').csound('Chime')") },
  ])
  await expect(page.locator('.cm-content').first()).toContainText('instr Chime')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await page.locator('.stop').click()
})

test('loadOrc waits for URL and source review and repeats consent on rerun', async ({ page }) => {
  test.setTimeout(45000)
  const url = 'https://orchestra.example/tone.orc'
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' },
      body: 'instr Tone\nasig oscili p5, p4\nouts asig, asig\nendin\n' })
  })
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'remote.strudel', mimeType: 'text/plain',
    buffer: Buffer.from("loadOrc('" + url + "')\nnote('a4').csound('Tone')"),
  })
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  const fetch = page.getByRole('button', { name: 'Fetch orchestra' })
  await expect(fetch).toBeVisible({ timeout: 15000 })
  await expect(page.locator('dialog').last()).toContainText(url)
  expect(requests).toBe(0)
  await fetch.click()
  await expect(page.locator('dialog').last()).toContainText('asig oscili p5, p4')
  expect(requests).toBe(1)
  await page.getByRole('button', { name: 'Run this orchestra' }).click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await page.locator('.stop').click()
  await page.locator('.run').click()
  await expect(fetch).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Deny' }).click()
  expect(requests).toBe(1)
})

test('calibrate live returns on restart and seek, edit captured notes and render a reopened take', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { newFile, createStrudelSet, uid, restoreLive, exportProject } = await import('/src/project.js')
    const { applyBatch } = await import('/src/studio/edits.js')
    const { recordPerformance } = await import('/src/arrange/performance.js')
    const song = createStrudelSet('Take', [newFile('lead.strudel', "note('a4').csound('triangle')")])
    const readings = []
    let take
    try {
      for (const from of [0,480]) {
        const metadata = await engine.playSong(song, {from})
        readings.push(metadata.csound.returns[0])
        engine.stop()
      }
      engine.beginPerformance()
      const metadata = await engine.playSong(song)
      readings.push(metadata.csound.returns[0])
      await new Promise(r => setTimeout(r, 900))
      take = engine.finishPerformance()
    } finally { engine.stop() }
    const base = structuredClone(song)
    base.mode = 'arrange'
    const edits = recordPerformance({ ...take, base, newId:uid }, take.changes)
    const clip = edits.find(e => e.payload.clip).payload.clip
    edits.push({ type:'csoundNote', targetId:clip.id, payload:{index:0, seconds:.15, frequency:220, duration:.25} })
    const edited = applyBatch(base, {projectId:base.id, revision:base.revision, edits})
    edited.patterns[0].source = 'throw Error("never execute the original file")'
    const restored = restoreLive(JSON.parse(JSON.stringify(exportProject(edited))))
    const blob = await engine.renderSong(restored, {rate:48000, normalize:false})
    const ctx = new OfflineAudioContext(2, 48000, 48000)
    const data = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
    const tone = data.slice(9600,16800)
    const first = restored.clips[0]
    const clips = Array.from({length:9}, (_, i) => ({...first, id:uid(), start:i * first.length}))
    let counts
    try {
      const start = await engine.playSong({...restored, clips})
      const seek = await engine.seek(8 * first.length)
      counts = [start, seek].map(m => m.csound.returns.length)
    } finally { engine.stop() }
    return {readings, counts, frequency:restored.clips[0].performance.events[0].csound.frequency,
      onset:data.findIndex(x=>Math.abs(x)>.001)/48000, cycles:tone.filter((x,i)=>x>0 && tone[i-1]<=0).length}
  })
  expect(result.counts).toEqual([1,1])
  expect(result.readings).toHaveLength(3)
  for (const r of result.readings) expect(r).toMatchObject({latencyFrames:expect.any(Number),sampleRate:expect.any(Number)})
  expect(result.frequency).toEqual(220)
  expect(result.onset).toBeCloseTo(.15, 2)
  expect(Math.abs(result.cycles - 33)).toBeLessThanOrEqual(1)
})

// Measure a separate note after calibration. A latency estimate alone says
// nothing about where that note actually arrives on the mixer clock.
test('measure live Csound against a Web Audio impulse across starts and sample rates', async ({page}, testInfo) => {
  await page.goto('/')
  const readings = await page.evaluate(async () => {
    const {openCsound} = await import('/src/strudel/csoundHost.js')
    const song = {mode:'live',patterns:[{id:'file',homeTrackId:'track'}]}
    const config = {fileIds:['file'],orchestra:'instr Alignment\naPulse mpulse .5, 0\nouts aPulse, aPulse\nendin\n'}
    const result = []
    for (const sampleRate of [44100,48000]) {
      const ctx = new AudioContext({sampleRate})
      try {
        await ctx.resume()
        for (const offset of [0,.06]) {
          const control = new AbortController()
          const probes = []
          try {
            const host = await openCsound(ctx, config, song, control.signal)
            function meter() {
              const tap = new AudioWorkletNode(ctx, 'phase-csound-probe')
              probes.push(tap)
              tap.connect(ctx.destination)
              const frame = new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('Missing impulse on '+sampleRate+' Hz return')), 1600)
                tap.port.onmessage = ({data}) => { clearTimeout(timer); resolve(data) }
              })
              return {tap,frame}
            }
            const expected = meter()
            const actual = meter()
            host.connect({track:() => actual.tap})
            const pulse = ctx.createConstantSource()
            pulse.connect(expected.tap)
            const origin = ctx.currentTime + .14
            pulse.start(origin + offset)
            pulse.stop(origin + offset + .002)
            host.schedule([{trackId:'track',start:offset,csound:{instrument:'Alignment',frequency:440},
              value:{},gate:.01,cps:1}],origin,{})
            const [a,b] = await Promise.all([actual.frame, expected.frame])
            result.push({...host.latencies[0],errorFrames:a-b})
          } finally {
            control.abort()
            for (const probe of probes) {
              probe.port.postMessage('stop')
              probe.port.close()
              probe.disconnect()
            }
          }
        }
      } finally { await ctx.close() }
    }
    return result
  })
  await testInfo.attach('live-impulse-frames',{body:JSON.stringify(readings),contentType:'application/json'})
  expect(readings.map(r => r.sampleRate)).toEqual([44100,44100,48000,48000])
  for (const r of readings) expect(Math.abs(r.errorFrames)).toBeLessThanOrEqual(1)
})

test('after a real seek the Csound impulse stays aligned and its release survives a muted capture', async ({page}) => {
  await page.goto('/')
  const readings = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const {liveContext} = await import('/src/liveAudio.js')
    const {createStrudelSet,newFile,uid} = await import('/src/project.js')
    const {newClip} = await import('/src/arrange/placements.js')
    const {encodeStereo} = await import('/src/engine-encoding.js')
    const {ingestWav} = await import('/src/platform/media.js')
    const {createSampleHost} = await import('/src/platform/sampleSources.js')
    const song = createStrudelSet('Impulse', [newFile('left','silence'),newFile('right','silence')])
    song.mode = 'arrange'
    song.bpm = 120
    // Schedule an independent reference in the right channel. Start the
    // recording 100 ms before the pulse to keep it away from any edge fade.
    const rate = liveContext('transport').sampleRate
    const right = new Float32Array(rate)
    right.fill(.8, rate/10, rate/10+128)
    const wav = encodeStereo({data:[new Float32Array(rate),right], rate, format:'wav',normalize:false},()=>{})
    const {asset,bytes} = await ingestWav(await wav.arrayBuffer(),'reference.wav')
    song.assets.push(asset)
    const orchestra = 'instr LeftHit\nxtratim .4\naHit mpulse .6,0\naTone oscili .2,440\nouts aHit+aTone,aTone*0\nendin\n'
    function clip(start, length, volume) {
      const event = {seconds:0,cps:.5,duration:.25,gate:.5,csound:{instrument:'LeftHit',frequency:440,midi:false},
        value:{note:'a4'},whole:['0','1'],part:['0','1']}
      const performance = {version:1,seconds:1,orchestra,events:[event],tempoHistory:[{seconds:0,cycle:0,cps:.5}],
        mix:[{seconds:0,volume}],inputs:[],revisions:[]}
      return {...newClip(uid(),song.patterns[0].id,song.tracks[0].id,start,length),performance}
    }
    song.clips = [clip(1920,480,1),clip(2400,1920,0),{id:uid(),assetId:asset.id,trackId:song.tracks[1].id,
      start:1728,length:1920,offset:0,clock:'local',muted:false}]
    const sampleHost = createSampleHost({ask:async request => request.text === orchestra})
    const options = {sampleHost,readAsset:()=>bytes}
    async function inspect(blob) {
      const pcm = new Int16Array(await blob.arrayBuffer(),44)
      const left = pcm.findIndex((x,i)=>i%2===0 && Math.abs(x)>400)/2
      const reference = (pcm.findIndex((x,i)=>i%2===1 && Math.abs(x)>400)-1)/2
      function rms(seconds) {
        const first = left + Math.round(rate * seconds)
        let energy = 0
        for (let i=0;i<1024;i++) energy += pcm[2*(first+i)] ** 2
        return Math.sqrt(energy / 1024)
      }
      return {left,reference,tail:rms(.34),note:rms(.1)}
    }
    let live
    try {
      await engine.playSong(song,options)
      await engine.seek(960)
      const take = await engine.recordMix()
      await new Promise(r=>setTimeout(r,1250))
      engine.stop()
      live = await inspect(await take.result)
    } finally { engine.stop() }
    const offline = await inspect(await engine.renderSong(song,{...options,rate,normalize:false,range:{start:960,end:4320}}))
    return {live,offline}
  })
  for (const {left,reference,tail,note} of Object.values(readings)) {
    expect(left).toBeGreaterThan(0)
    expect(reference).toBeGreaterThan(0)
    expect(Math.abs(left-reference)).toBeLessThanOrEqual(1)
    expect(note).toBeGreaterThan(100)
    expect(tail).toBeGreaterThan(note * .9)
  }
  expect(readings.live.tail / readings.live.note).toBeCloseTo(readings.offline.tail / readings.offline.note,1)
})
