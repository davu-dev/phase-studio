import { test, expect } from '@playwright/test'

test('Stop wins during an update and invalid edits keep the last good generation', async ({ page }) => {
  await page.goto('/')
  const status = page.locator('.readiness')
  const run = page.locator('.run')
  const edit = async code => {
    await page.locator('.cm-content').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(code)
    await run.click()
  }
  await run.click()
  await expect(status).toHaveText('Playing')
  await edit('s("bd"')
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(status).toHaveText('Playing · Edits pending')
  await expect(page.locator('.bottom')).toContainText('main.strudel:')
  await edit('setcpm(30 + 1)\nstack(note("[c3,e3,g3]").slow(2),s("bd*4"))')
  await expect(status).toHaveText('Playing')
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('124')
  await expect(page.locator('.tempo')).toContainText(/calculated/i)
  await page.getByText('Mixer', { exact: true }).click()
  await page.getByLabel('piano.strudel level').press('ArrowLeft')
  await edit('while (true) {}\ns("bd")')
  await expect(status).toHaveText('Loading')
  await page.locator('.stop').click()
  await expect(status).toHaveText('Ready')
  await expect.poll(() => page.workers().length).toBe(0)
  await expect(status).toHaveText('Ready')
})

test('render one traversal only with real workers and the shared mixer', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { withStarter, upgradeStudio, uid } = await import('/src/project.js')
    const song = upgradeStudio(withStarter(), uid).projects[0]
    const wav = await renderSong(song)
    song.mode = 'arrange'
    song.loop = { start: 480, end: 1440 }
    song.clips = [{ id: 'a', patternId: song.patterns[0].id, trackId: song.tracks[1].id, start: 0, length: 3840, offset: 0 }]
    song.patterns[0].source = 'setcpm(30)\nstack(note("c3").slow(2),s("bd*4"))'
    song.tracks[0].muted = true
    const selected = await renderSong(song, { range: song.loop })
    const data = new Int16Array(await selected.arrayBuffer(), 44)
    return { wavFrames: (wav.size - 44) / 4, frames: data.length / 2, audible: data.slice(-4410).some(n => Math.abs(n) > 50) }
  })
  expect(result).toEqual({ wavFrames: 330750, frames: 22050, audible: true })
})

test('Arrange plays to its last clip, loops, resumes held notes and immediate Stop silences seeks', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const song = {
      mode: 'arrange', bpm: 120, tracks: [{ id: 'bus', volume: 1 }],
      patterns: [{ id: 'src', kind: 'code', name: 'source', source: 'stack(note("c3").slow(2),s("bd"))' }],
      clips: [{ id: 'a', patternId: 'src', trackId: 'bus', start: 0, length: 960, offset: 0 }],
    }
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    let ended = 0
    await engine.playSong(song, { onEnd: () => ended++ })
    await sleep(800)
    const stopped = engine.getActiveEvents().length
    await engine.playSong(song, { loop: { start: 120, end: 840 } })
    await sleep(550)
    const active = engine.getActiveEvents().map(e => [e.fileId, e.trackId, e.value.note])
    const seeks = [300, 400, 500].map(tick => engine.seek(tick))
    engine.stop()
    const states = (await Promise.allSettled(seeks)).map(x => x.reason?.name)
    await sleep(300)
    const analyser = engine.getAnalyser()
    const data = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(data)
    return { ended, stopped, active, states, quiet: data.every(n => Math.abs(n) < .001), tick: engine.getTick() }
  })
  expect(result).toEqual({
    ended: 1, stopped: 0, active: [['src', 'bus', 'c3']],
    states: Array(3).fill('AbortError'), quiet: true, tick: 0,
  })
})

test('mix changes during compile persist through replacement and seek, then abort releases audio', async ({ page }) => {
  await page.goto('/')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await page.locator('.stop').click()
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const signal = new AbortController()
    const song = {
      mode: 'live', bpm: 120, tracks: [{ id: 'bus', volume: 1 }],
      patterns: [{ id: 'p', homeTrackId: 'bus', kind: 'code', name: 'lead', source: 'note("c3").s("sine").sustain(1)' }],
    }
    const level = async () => {
      await new Promise(resolve => setTimeout(resolve, 350))
      const analyser = engine.getAnalyser()
      const data = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(data)
      return data.some(n => Math.abs(n) > .001)
    }
    await engine.playSong(song)
    const original = await level()
    const update = engine.playSong(song, { signal: signal.signal })
    engine.setMix({ bus: 0 })
    await update
    const updated = await level()
    await engine.seek(480)
    const located = await level()
    engine.setMix({ bus: 1 })
    const unmuted = await level()
    signal.abort()
    return { original, updated, located, unmuted, aborted: await level() }
  })
  expect(result).toEqual({ original: true, updated: false, located: false, unmuted: true, aborted: false })
  await expect.poll(() => page.workers().length).toBe(0)
})

test('the mobile clock and export estimates fit at 375px and reject oversized renders', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/')
  await expect(page.locator('.readout')).toContainText('1 · 1')
  await expect(page.locator('.monitor')).toBeInViewport({ ratio: 1 })
  await page.locator('.export').click()
  await page.getByRole('button', { name: /Export audio/ }).click()
  await expect(page.locator('dialog')).toContainText('7.50 s · 1.32 MB')
  await page.getByRole('button', { name: 'MP3', exact: true }).click()
  await expect(page.locator('dialog')).toContainText('7.50 s · 0.18 MB')
  await page.getByLabel('Cycles').fill('321')
  await page.getByRole('button', { name: 'Export MP3', exact: true }).click()
  // Strudel queries the whole tempo map before it knows the actual duration.
  await expect(page.locator('.failure')).toContainText('10 minutes', { timeout: 15_000 })
})

// Import the same Vite module instance as the UI, including any cache key.
async function openStudio(page) {
  const engine = page.waitForRequest(request => new URL(request.url()).pathname === '/src/engine.js')
  await page.goto('/')
  return (await engine).url()
}

test('an update that misses the Live scheduling window keeps the previous clock running', async ({ page }) => {
  const url = await openStudio(page)
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  const result = await page.evaluate(async url => {
    const engine = await import(url)
    const context = engine.getAnalyser().context
    const before = engine.getTick()
    const start = context.currentTime
    const source = `note("c4").withValue(v => {
      if (!globalThis.delayed) {
        globalThis.delayed = true
        const end = performance.now() + 700
        while (performance.now() < end) {}
      }
      return v
    })`
    let failure
    try {
      await engine.playSong({
        mode: 'live', bpm: 128, tracks: [{ id: 'bus', volume: 1 }],
        patterns: [{ id: 'p', homeTrackId: 'bus', kind: 'code', name: 'lead', source }],
      })
    } catch (error) { failure = error.message }
    const tick = engine.getTick()
    const elapsed = context.currentTime - start
    const playing = engine.isPlaying()
    engine.stop()
    return { tick, before, elapsed, failure, playing }
  }, url)
  expect(result.failure).toMatch(/previous performance is still playing/i)
  expect(result.playing).toBe(true)
  expect(result.elapsed).toBeGreaterThan(.6)
  expect(result.tick).toBeGreaterThan(result.before + 960)
})

test('failed keyboard Update after interrupting a seek cannot leave Playing without audio', async ({ page }) => {
  const url = await openStudio(page)
  const status = page.locator('.readiness')
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('s("bd*4")')
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(status).toHaveText('Playing')
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('s("bd"')
  await expect(status).toHaveText('Playing · Edits pending')
  // Start a locate on the real transport before Task 6 exposes the timeline.
  await page.evaluate(async url => {
    const engine = await import(url)
    engine.seek(1920).catch(() => {})
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))
  }, url)
  await expect(page.locator('.bottom')).toContainText('main.strudel:')
  await expect(status).toHaveText('Pattern error')
  await expect.poll(() => page.workers().length).toBe(0)
})
