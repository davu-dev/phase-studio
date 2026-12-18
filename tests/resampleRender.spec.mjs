import { test, expect } from '@playwright/test'

test('timeline selections keep original levels and isolate a muted track from another solo', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { ingestWav, decodeWav } = await import('/src/platform/media.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { newRegion } = await import('/src/sampler/regions.js')
    const tracks = [{ id: 'A', muted: true, volume: .5 }, { id: 'B', solo: true, volume: .25 }]
    const song = { mode: 'arrange', bpm: 120, patterns: [], tracks, clips: [], assets: [] }
    const files = new Map()
    for (const track of tracks) {
      const samples = new Float32Array(44100).fill(.125)
      samples.fill(track.id === 'A' ? -.5 : .75, 22050)
      const blob = encodeStereo({ data: [samples], rate: 44100, format: 'wav', normalize: false }, () => {})
      const { asset, bytes } = await ingestWav(await blob.arrayBuffer(), track.id + '.wav')
      files.set(asset.id, bytes)
      song.assets.push(asset)
      song.clips.push(newRegion('clip-' + track.id, asset, track.id, 0, song.bpm))
    }
    const initial = JSON.stringify(song)
    const reads = [], progress = []
    const render = async (kind, trackId) => decodeWav(await renderSample(song, {
      kind, trackId, range: { start: 960, end: 1920 },
      readAsset: id => { reads.push(id); return files.get(id) },
      onProgress: value => progress.push(value),
    }))
    const mix = await render('mix')
    reads.length = progress.length = 0
    const solo = await render('track', 'A')
    return {
      unchanged: initial === JSON.stringify(song), trackReads: reads.length,
      frames: solo.frames, channels: solo.channels, rate: solo.sampleRate,
      mix: mix.channelData[0][1000], track: solo.channelData[1][1000],
      progress: [progress[0], progress.at(-1)],
    }
  })
  expect(result).toMatchObject({
    unchanged: true, trackReads: 1, frames: 22050, channels: 2, rate: 44100, progress: [0, 1],
  })
  expect(result.track).toBeCloseTo(-.25, 3)
  expect(result.mix).toBeCloseTo(.1875, 3)
})

test('standalone patterns in Arrange keep shared definitions, local instruments and patches without hardware', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { decodeWav, ingestWav } = await import('/src/platform/media.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const { newPatch } = await import('/src/synthPatches.js')
    const { devices } = await import('/src/platform/devices.js')
    const song = createStrudelSet('Round trip', [
      newFile('setup', 'const melody = note("a3 c4")'),
      newFile('original', 'melody.s("singing_glass")'),
      newFile('other', 's("unavailable_sibling")'),
      newFile('hardware', 'note("d4").midi()'),
    ])
    song.mode = 'arrange'
    song.patches = [newPatch('Singing Glass')]
    song.tracks[1].muted = true
    const warnings = [], pattern = song.patterns[1]
    let hardware = 0
    const port = { id: 'synth', name: 'Synth', send: () => { hardware++ }, clear() {} }
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () =>
      ({ inputs: new Map(), outputs: new Map([[port.id, port]]) }) })
    await devices.open('midi')
    devices.select('output', port.id)
    hardware = 0
    const options = {
      kind: 'pattern', patternId: pattern.id, range: { start: 0, end: 3840 },
      onWarning: error => warnings.push(error.message),
    }
    const original = JSON.stringify(song)
    try {
      const wave = await renderSample(song, options)
      const unchanged = JSON.stringify(song) === original
      const { asset, bytes } = await ingestWav(wave, 'New sound.wav')
      song.assets.push(asset)
      song.instruments.push(newInstrument(asset, 'New sound', 'round_trip', 220, 'custom'))
      pattern.source = 'note("a3").s("round_trip")'
      const again = await renderSample(song, { ...options, readAsset: () => bytes })
      const peak = wav => decodeWav(wav).channelData[0].reduce((max, v) => Math.max(max, Math.abs(v)), 0)
      const external = await renderSample(song, { ...options, patternId: song.patterns[3].id }).catch(e => e.message)
      return { unchanged, hardware, warnings, first: peak(bytes), second: peak(again), external }
    } finally { devices.close('midi') }
  })
  expect(result.unchanged).toBe(true)
  expect(result.first).toBeGreaterThan(.001)
  expect(result.second).toBeGreaterThan(.001)
  expect(result.hardware).toBe(0)
  expect(result.external).toMatch(/silent/i)
  expect(result.warnings.join(' ')).toContain('MIDI and external outputs are disabled')
})

test('wet-only delay and reverb exclude the dry signal and play tails without extra notes', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { decodeWav } = await import('/src/platform/media.js')
    const song = createStrudelSet('Returns', [newFile('lead', 's("sin*8").note("a3").clip(.2)')])
    Object.assign(song.tracks[0], { delaySend: .75, reverbSend: .75 })
    const listen = async kind => {
      const wave = await renderSample(song, { kind, range: { start: 0, end: 480 }, tailSeconds: .5 })
      const { frames, channelData: [samples] } = decodeWav(wave)
      const peak = (start, end) => samples.slice(start * 44100, end * 44100)
        .reduce((max, sample) => Math.max(max, Math.abs(sample)), 0)
      return { frames, dry: peak(0, .01), early: peak(.04, .23), delay: peak(.38, .45), next: peak(.64, .7) }
    }
    return { delay: await listen('delay'), room: await listen('reverb') }
  })
  expect(result.delay).toMatchObject({ frames: 33075, dry: 0, early: 0, next: 0 })
  expect(result.delay.delay).toBeGreaterThan(.001)
  expect(result.room.dry).toBe(0)
  expect(result.room.early).toBeGreaterThan(.0001)
})

test('resampling can abort at plan review and rejects oversized PCM before audio allocation', async ({ page }) => {
  await page.goto('/')
  const errors = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const song = createStrudelSet('Abort', [newFile('lead', 'note("a3").s("sin")')])
    const control = new AbortController()
    const aborted = await renderSample(song, {
      signal: control.signal, range: { start: 0, end: 960 }, onPlan: () => control.abort(),
    }).catch(e => e.name)
    const oversized = await renderSample(song, { range: { start: 0, end: 192 * 3840 } }).catch(e => e.message)
    return { aborted, oversized }
  })
  expect(errors.aborted).toBe('AbortError')
  expect(errors.oversized).toMatch(/64 MiB/)
})
