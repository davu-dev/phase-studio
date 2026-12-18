import { expect, test } from '@playwright/test'

test('pinned voice onset, pitch and release share a clock with an independent live tap', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { createAudioHost, prepareAudio } = await import('/src/strudel/audio.js')
    const live = new AudioContext(), offline = new OfflineAudioContext(2, 22050, 44100)
    const tap = live.createAnalyser()
    tap.connect(new GainNode(live, { gain: 0 })).connect(live.destination)
    try {
      await Promise.all([live.resume(), prepareAudio(live), prepareAudio(offline), prepareAudio(live)])
      const a = createAudioHost(live, tap), b = createAudioHost(offline, offline.destination)
      const event = { value: { s: 'sin', note: 'a4', pan: 0 }, duration: .25 }
      a.trigger({ ...event, duration: 2 }, live.currentTime + .03, .5)
      b.trigger(event, .1, .5)
      const buffer = await offline.startRendering()
      const samples = buffer.getChannelData(0)
      const marker = samples.findIndex(x => Math.abs(x) > .00001)
      const zeros = samples.reduce((n,x,i) => n + (x > 0 && samples[i-1] <= 0), 0)
      const data = new Float32Array(tap.fftSize)
      const deadline = performance.now() + 1500
      while (performance.now() < deadline) {
        tap.getFloatTimeDomainData(data)
        if (data.some(x => x > .01)) break
        await new Promise(r => setTimeout(r, 20))
      }
      a.stop()
      return { marker, zeros, audible: data.some(x => x > .01), right: buffer.getChannelData(1).some(x => x > .001),
        ended: samples.slice(17000).every(x => Math.abs(x) < 1e-5), active: a.activeVoices }
    } finally { await live.close() }
  })
  expect(Math.abs(result.marker - 4411)).toBeLessThanOrEqual(1)
  expect(result.zeros).toBeGreaterThanOrEqual(110)
  expect(result.zeros).toBeLessThanOrEqual(116)
  expect(result).toMatchObject({ audible: true, right: false, ended: true, active: 0 })
})

test('effect controls alter real PCM and shared orbits stay on assigned channel pairs', async ({ page }) => {
  await page.goto('/')
  const metrics = await page.evaluate(async () => {
    const { createAudioHost, prepareAudio } = await import('/src/strudel/audio.js')
    const ctx = new OfflineAudioContext(4, 44100, 44100)
    await prepareAudio(ctx)
    const host = createAudioHost(ctx, ctx.destination, undefined, { channels: 4, orbitChannels: true })
    for (const orbit of [0, 1]) {
      for (const time of [.01, .22]) {
        const fx = orbit ? { delaytime: .31, delayfeedback: .35, delay: .6, fmi: 2, cutoff: 600, crush: 4 } : {}
        host.trigger({ value: { s: 'saw', note: 'c3', orbit, ...fx }, duration: .12 }, time, .5)
      }
    }
    const count = host.orbitCount
    const buffer = await ctx.startRendering()
    const dry = buffer.getChannelData(0), wet = buffer.getChannelData(2)
    const energy = (data, start, end) => data.slice(start, end).reduce((sum, v) => sum + v*v, 0)
    return { count, dry: energy(dry, 0, 8000), wet: energy(wet, 0, 8000),
      diff: energy(wet.map((v, i) => v - dry[i]), 0, 8000),
      dryTail: energy(dry, 22050), wetTail: energy(wet, 22050) }
  })
  expect(metrics.count).toBe(2)
  expect(metrics.dry).toBeGreaterThan(.1)
  expect(metrics.wet).toBeGreaterThan(.1)
  expect(metrics.diff).toBeGreaterThan(.1)
  expect(metrics.dryTail).toBeLessThan(.001)
  expect(metrics.wetTail).toBeGreaterThan(.1)
})

test('stock voices, aliases and effects each emit finite, non-silent audio', async ({ page }) => {
  await page.goto('/')
  const failures = await page.evaluate(async () => {
    const { createAudioHost, prepareAudio } = await import('/src/strudel/audio.js')
    const { voices } = await import('/src/strudel/instruments.js')
    const values = [
      ...[...voices].map(s => ({ s, note:'e3', density:100, ...(s === 'user' ? {partials:[1,.6,.25]} : {}) })),
      ...[
        { vowel:'a' }, { shape:.5 }, { distort:2 }, { coarse:3 }, { phaserrate:3 },
        { cutoff:500, ftype:1, resonance:2 }, { bandf:600, bandq:1 }, { hcutoff:500 },
        { compressor:-12 }, { tremolo:8 }, { room:.25, roomsize:.3 }, { djf:.3 },
        { FX:[{ cutoff:1200 }, { hcutoff:220 }] }, { vib:4, fmi:2, fmh:1.5, fmi2:2 },
      ].map((fx,i) => ({ s:'saw', note:'e3', orbit:i+1, ...fx })),
    ]
    const ctx = new OfflineAudioContext(2, Math.ceil((values.length + 1) * .28 * 44100), 44100)
    await prepareAudio(ctx)
    const host = createAudioHost(ctx, ctx.destination)
    const errors = []
    values.forEach((value, i) => {
      try {
        const t = i * .28 + .01
        if (value.s === 'bus') host.trigger({ value:{ s:'sine', dry:0, bus:0 }, duration:.12 }, t, .5)
        host.trigger({ value, duration:.12 }, t, .5)
      } catch (cause) {
        errors.push([value,cause.message])
      }
    })
    const data = (await ctx.startRendering()).getChannelData(0)
    values.forEach((value, i) => {
      const onset = Math.floor((i * .28 + .01) * 44100)
      const samples = data.subarray(onset + 128, onset + 4200)
      if (!samples.every(Number.isFinite) || !samples.some(v => Math.abs(v) > .0001)) errors.push([value,'invalid PCM'])
    })
    return errors
  })
  expect(failures).toEqual([])
})

test('the Strudel engine renders separate orbit channels and exposes an isolated live analyser', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createProject, upgradeStudio, uid } = await import('/src/project.js')
    const first = createProject('Routing')
    const { runtimePin } = await import('/src/strudel/profile.js')
    const song = upgradeStudio({ projects:[first], current:first.id },uid).projects[0]
    song.patterns = [{ ...song.patterns[0], source:'note("c4 e4").s("sin").orbit(1).analyze(5)' }]
    Object.assign(song,{profile:'strudel', runtimePin})
    try {
      await engine.playSong(song)
      const wav = await engine.renderSong(song,{channels:4})
      const data = new Int16Array(await wav.arrayBuffer(),44)
      const tap = engine.getAnalyser(5)
      const samples = new Float32Array(tap.fftSize)
      const deadline = performance.now() + 1200
      while (performance.now() < deadline) {
        tap.getFloatTimeDomainData(samples)
        if (samples.some(x => x > .001)) break
        await new Promise(r => setTimeout(r, 20))
      }
      return {
        first:data.some((x,i)=>i%4<2 && Math.abs(x)>10),
        second:data.some((x,i)=>i%4>=2 && Math.abs(x)>10),
        tap:samples.some(x=>x>.001) && engine.getAnalyser(5) !== engine.getAnalyser(),
      }
    } finally { engine.stop() }
  })
  expect(result).toEqual({ first:false, second:true, tap:true })
})
