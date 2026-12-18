import { test, expect } from '@playwright/test'

test('an exported held A4 sweeps three cycles and resumes at the same position and pitch', async ({ page }) => {
  await page.goto('/')
  const audio = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { createSampleHost } = await import('/src/platform/sampleSources.js')
    const { importWave } = await import('/src/strudel/soundfonts.js')
    const { waveHeader } = await import('/src/engine-encoding.js')
    const rate = 48000
    const size = 1024
    // Harmonics identify each cycle even if the export is peak-normalized.
    const pcm = Int16Array.from({ length: 3 * size }, (_, i) =>
      Math.round(14000 * Math.sin((1 + Math.floor(i / size)) * i * 2 * Math.PI / size)))
    const file = new File([waveHeader(pcm.length, rate, 1), pcm], 'scan.wav')
    const { folder, handles } = await importWave(file, 'table', size)
    async function render(controls, start = 0, phase = false) {
      const host = createSampleHost()
      host.remember(handles)
      const song = createStrudelSet('Scan', [newFile('test.strudel', 'setcpm(60)\nnote("a4").s("wt_scan")' + controls)])
      if (phase) {
        song.profile = 'phase'
        delete song.runtimePin
      }
      song.samplePacks = { version: 1, defaults: false, sources: [], folders: [folder] }
      const wav = await renderSong(song, {
        sampleHost: host, rate, channels: 2, normalize: false, range: { start, end: 3840 },
      })
      return new Int16Array(await wav.arrayBuffer(), 44).filter((_, i) => !(i % 2))
    }
    function spectrum(data, from) {
      const start = Math.round(from * rate)
      const count = rate / 20
      return [440, 880, 1320].map(hz => {
        let sin = 0, cos = 0
        for (let i = start; i < start + count; i++) {
          const angle = 2 * Math.PI * hz * i / rate
          sin += Math.sin(angle) * data[i]
          cos += Math.cos(angle) * data[i]
        }
        return Math.hypot(sin, cos) / count
      })
    }
    const sweep = '.wt(0).wtsync(1).wtdepth(1)'
    const held = await render(sweep)
    // Seek off a cycle boundary and off an integer number of A4 periods.
    const seek = 1922
    const offset = seek * rate / 3840
    const partial = await render(sweep, seek)
    const attack = await render('.wt(0).wtenv(1).wtatt(.8).wtsus(1)')
    return {
      phase: spectrum(await render('.wt(0).wtrate(1).wtdepth(1)', 0, true), .225),
      fixed: spectrum(await render('.wt(.25)'), .2),
      sweep: [.01, .225, .475, .725].map(s => spectrum(held, s)),
      attack: [.375, .875].map(s => spectrum(attack, s)),
      resumed: spectrum(partial, .01),
      // Check both the oscillator phase and the LFO phase after seeking.
      error: partial.slice(480, 22000).reduce((worst, v, i) =>
        Math.max(worst, Math.abs(v - held[i + 480 + offset])), 0),
    }
  })
  const dominant = (spectrum, i) => {
    expect(spectrum[i]).toBeGreaterThan(100)
    expect(spectrum[i]).toBeGreaterThan(4 * Math.max(...spectrum.filter((_, j) => j !== i)))
  }
  expect(audio.fixed[0]).toBeGreaterThan(100)
  expect(audio.fixed[1] / audio.fixed[0]).toBeCloseTo(1, 1)
  for (const [i, harmonic] of [0, 1, 2, 1].entries()) dominant(audio.sweep[i], harmonic)
  dominant(audio.phase, 1)
  dominant(audio.attack[0], 1)
  dominant(audio.attack[1], 2)
  dominant(audio.resumed, 2)
  expect(audio.error).toBeLessThan(10)
})

test('scan runs at the requested rate, respects the sampler stop time and reports completion', async ({ page }) => {
  await page.goto('/')
  const results = await page.evaluate(async () => {
    const { prepareWavetable, resolveWavetable, wavetableVoice } = await import('/src/strudel/wavetable.js')
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    await prepareWavetable(ctx)
    const buffers = new Map()
    const sample = await resolveWavetable(2, 0, { wtrate: 2, wtshape: 'ramp', wtdepth: 1 }, i => {
      const buffer = ctx.createBuffer(1, 64, 44100)
      buffer.getChannelData(0).fill(i)
      buffers.set(i, buffer)
      return { assetId: i, targetHz: 440, frames: 64, channels: 1, sampleRate: 44100 }
    })
    const voice = wavetableVoice(ctx, buffers, sample, { start: .1, duration: 2, value: {} }, .5)
    const ended = new Promise(resolve => voice.source.addEventListener('ended', () => resolve(true)))
    voice.output.connect(ctx.destination)
    voice.stop(.5)
    const data = (await ctx.startRendering()).getChannelData(0)
    return { values: [.05, .2, .4, .55].map(t => data[Math.round(t * 44100)]), ended: await ended }
  })
  expect(results.ended).toBe(true)
  for (const [i, expected] of [0, .2, .6, 0].entries()) expect(results.values[i]).toBeCloseTo(expected, 3)
})
