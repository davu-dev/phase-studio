import { expect, test } from '@playwright/test'
import { rangeProbe } from './compat/clock.mjs'

async function setup(page, code) {
  await page.goto('/')
  await page.evaluate(async (source) => {
    window.engine = await import('/src/engine.js')
    const { createProject, upgradeStudio, uid } = await import('/src/project.js')
    const first = createProject('Clock')
    const { runtimePin } = await import('/src/strudel/profile.js')
    const song = upgradeStudio({ projects: [first], current: first.id }, uid).projects[0]
    song.patterns = [{ ...song.patterns[0], source }]
    window.song = { ...song, profile: 'strudel', runtimePin }
  }, code)
}
test('dynamic tempo and partial events share one clock', async ({ page, browser }) => {
  const sends = []
  page.on('console', (m) => {
    if (m.text().startsWith('hit ')) sends.push(m.text().slice(0, 6))
  })
  await setup(page, rangeProbe.source)
  const frames = await page.evaluate(async (range) => {
    const wav = await engine.renderSong(song, { range })
    return (wav.size - 44) / 4
  }, rangeProbe.range)
  await record(test.info(), browser, 'E13:clock-range', { frames }, { rate: 44100 })
  expect(frames).toEqual(132300)
  expect(sends).toEqual([])
  await page.evaluate(() => engine.playSong(song))
  await expect.poll(() => sends).toEqual(['hit bd', 'hit bd'])
  // Keep the seek and stop in the page. A slow round trip to the test
  // runner can let the next legitimate snare pair enter the lookahead.
  const held = await page.evaluate(async () => {
    try {
      await engine.seek(4320)
      const deadline = performance.now() + 1000
      while (performance.now() < deadline) {
        const note = engine.getActiveEvents().find((e) => e.value.note === 'c4')
        if (note) return note
        await new Promise((r) => setTimeout(r, 10))
      }
      throw Error('The held C4 did not become active after seeking.')
    } finally {
      engine.stop()
    }
  })
  expect(held.elapsed).toEqual(2.125)
  expect(held.duration).toEqual(1.875)
  await page.waitForTimeout(350)
  expect(sends).toEqual(['hit bd', 'hit bd'])
})

import { record } from './compat/probe.mjs'
import reference from './compat/clock.json' with { type: 'json' }

test('virtual five-minute edit and offline replay match the pinned scheduler', async ({ page, browser }) => {
  await page.goto('/')
  const [live, replay] = await page.evaluate(async () => {
    const { performanceProbe } = await import('/tests/compat/clock.mjs')
    return [await performanceProbe(), await performanceProbe(true)]
  })
  await record(test.info(), browser, 'E3:clock-edit', live)
  expect(live).toEqual(reference.fiveMinutes)
  expect(replay.schedule).toBe(reference.fiveMinutes.schedule)
  expect(replay.callbacks).toBe(0)
})

test('committed revisions reopen as timed audio without executing the shared scope', async ({ page }) => {
  await setup(
    page,
    `const line = "a3"
setcps(.5)
lead: note(line).fast(8).gain(signal((t,c)=>c.level ?? .25)).s("sine")`,
  )
  const result = await page.evaluate(async () => {
    const { copySong, uid, restoreLive, exportProject } = await import('/src/project.js')
    const { recordPerformance } = await import('/src/arrange/performance.js')
    const { applyBatch } = await import('/src/studio/edits.js')
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    engine.beginPerformance()
    await engine.playSong(song)
    await sleep(390)
    engine.setLiveControls({ level: 0.65 })
    await sleep(500)
    const next = structuredClone(song)
    next.patterns[0].source = next.patterns[0].source.replace('a3', 'b4').replace('.5)', '1)')
    next.revision++
    await engine.playSong(next)
    await sleep(680)
    const take = engine.finishPerformance()
    engine.stop()
    const base = { ...copySong(song, uid), mode: 'arrange' }
    const edits = recordPerformance({ ...take, base, newId: uid }, take.changes)
    const reopened = restoreLive(exportProject(applyBatch(base, { projectId: base.id, revision: 0, edits })))
    const { performance: p } = reopened.clips[0]
    const source = reopened.patterns[0].source
    reopened.patterns[0].source = "throw Error('must not run')"
    const wav = await engine.renderSong(reopened)
    const pcm = new Int16Array(await wav.arrayBuffer(), 44)
    return { p, source, peak: pcm.reduce((a, b) => Math.max(a, Math.abs(b)), 0), frames: pcm.length / 2 }
  })
  expect(result.peak).toBeGreaterThan(50)
  expect(result.source).toContain('a3')
  expect(result.p.events.map((e) => e.value.note)).toEqual(expect.arrayContaining(['a3', 'b4']))
  expect(result.p.events.map((e) => e.value.gain)).toContain(0.65)
  expect(result.p.tempoHistory.map((p) => p.cps)).toEqual([0.5, 1])
  expect(Math.abs(result.frames / 44100 - result.p.seconds)).toBeLessThan(0.001)
})

test('synced tabs share phase and stop independently', async ({ page, context }) => {
  const second = await context.newPage()
  await setup(page, 'setcps(1);note("a3*4")')
  await setup(second, 'note("b4*4")')
  await page.evaluate(() => engine.playSong(song, { sync: true }))
  await page.waitForTimeout(510)
  await second.evaluate(() => engine.playSong(song, { sync: true }))
  await second.waitForTimeout(260)
  const [a, b] = await Promise.all([page, second].map((p) => p.evaluate(() => engine.getTick() / 3840)))
  expect(Math.abs(a - b)).toBeLessThan(0.16)
  await page.evaluate(async () => {
    song.patterns[0].source = 'setcps(3);note("a3*4")'
    await engine.playSong(song, { sync: true })
  })
  // Update can return before the queued handoff reaches the speakers.
  // The receiving tab may then adjust its speed for one correction window.
  await expect
    .poll(() => Promise.all([page, second].map((p) => p.evaluate(() => engine.getLiveBpm()))), {
      timeout: 2000,
      intervals: [25, 50, 100],
    })
    .toEqual([720, 720])
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(470)
    const snapshots = await Promise.all(
      [page, second].map((p) =>
        p.evaluate(() => ({
          rate: engine.getLiveBpm(),
          cycle: engine.getTick() / 3840,
          time: Date.now(),
        })),
      ),
    )
    const [a, b] = snapshots
    expect(a.rate).toBe(720)
    expect(b.rate).toBe(720)
    expect(Math.abs(a.cycle - b.cycle - (a.time - b.time) * 0.003)).toBeLessThan(0.12)
  }
  await page.evaluate(() => engine.stop())
  await second.waitForTimeout(250)
  expect(await second.evaluate(() => engine.getTick() / 3840)).toBeGreaterThan(b)
  await second.evaluate(() => engine.stop())
})

test('Stop cancels trigger-time callbacks, superseded evaluations and lost clocks', async ({ page }) => {
  const logs = []
  page.on('console', (m) => {
    if (m.text().startsWith('late-output')) logs.push(m.text())
  })
  await setup(page, `note("a3").onTriggerTime(()=>console.log('late-output'))`)
  await page.evaluate(async () => {
    await engine.playSong(song)
    engine.stop()
  })
  const result = await page.evaluate(async () => {
    song.patterns[0].source = 'note("c3").slow(4)'
    await engine.playSong(song)
    const stalled = structuredClone(song)
    stalled.patterns[0].source = 'await new Promise(()=>{})'
    const stale = engine.playSong(stalled).catch((e) => e.name)
    const broken = structuredClone(song)
    broken.patterns[0].source = 'note('
    await engine.playSong(broken).catch(() => {})
    await new Promise((r) => setTimeout(r, 200))
    const active = engine.getActiveEvents().map((e) => e.value.note)
    engine.stop()
    const error = await new Promise(async (resolve) => {
      await engine.playSong(song, { onError: (e) => resolve(e.message) })
      const { liveContext, releaseAudio } = await import('/src/liveAudio.js')
      await liveContext('test').close()
      releaseAudio('test')
    })
    return [await stale, active, error, engine.isPlaying()]
  })
  expect(result).toEqual(['AbortError', ['c3'], expect.stringMatching(/clock disconnected/), false])
  expect(logs).toEqual([])
})

test('Pause preserves the live tempo and elapsed time after a change', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new Strudel set').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Pause.strudel',
    mimeType: 'text/plain',
    buffer: Buffer.from('setcps(.5)\nclock: cps("<0.5 1 1 1>").fast(2)\nlead: note("a3*4")'),
  })
  await expect(page.locator('dialog')).not.toBeVisible()
  await page.locator('.run').click()
  await page.getByRole('button', { name: 'Run trusted code' }).click()
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('240', { timeout: 12000 })
  await page.waitForTimeout(300)
  const seconds = async () => Number((await page.locator('.readout span').first().innerText()).split(':')[1])
  const before = await seconds()
  await page.getByTitle('Pause', { exact: true }).click()
  await expect(page.locator('.run')).toContainText('Resume')
  expect(Math.abs((await seconds()) - before)).toBeLessThan(0.25)
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('240')
  await page.locator('.run').click()
  await expect(page.locator('.readiness')).toHaveText('Playing')
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('240')
  await page.locator('.stop').click()
})

// Firefox can discard a worker's last console message on termination.
// Observe onSchedule itself on the worker's outbound channel, independent
// of the private request/reply port used by the transport.
async function observeCallbacks(page) {
  await page.evaluate(() => {
    window.sends = []
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({ data }) => {
          if (data?.frontier != null) sends.push(data.frontier)
        })
      }
    }
  })
}

test('pause, resume and seek preserve performed tempo edits and held revisions', async ({ page }) => {
  await setup(page, 'setcps(.5); note("a3").slow(4)')
  await observeCallbacks(page)
  const result = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    await engine.playSong(song)
    await sleep(480)
    song.patterns[0].source = `setcps(1)
$: note("d2").slow(4)
$: s("hh*8").onSchedule(h=>postMessage({frontier:Number(h.whole.begin)}))`
    await engine.playSong(song)
    await sleep(560)
    const checkpoint = await engine.pauseCheckpoint()
    const from = engine.getTick()
    engine.stop()
    await engine.playSong(song, { checkpoint, from, resume: true })
    const position = engine.getPosition()
    await sleep(410)
    const notes = () => engine.getActiveEvents().map((e) => e.value.note)
    const resumed = notes()
    await engine.seek(384)
    const seek = engine.getPosition()
    const rate = engine.getLiveBpm()
    await sleep(200)
    const sought = notes()
    engine.stop()
    return { sends, resumed, sought, rate, seek, position, before: checkpoint.seconds, frontier: checkpoint.committed }
  })
  expect(result.position).toBeCloseTo(result.before, 2)
  const { sends } = result
  expect(sends.length, JSON.stringify(result)).toBeGreaterThan(3)
  for (let i = 1; i < sends.length; i++) expect(sends[i] - sends[i - 1], JSON.stringify(result)).toBeCloseTo(0.125, 5)
  expect(result.resumed).toEqual(['a3'])
  expect(result.seek).toBeCloseTo(0.2, 2)
  expect(result.rate).toBe(120)
  expect(result.sought).toEqual(['a3'])
})

test('capture starts during a sustained note with its remaining gate', async ({ page }) => {
  await setup(page, 'stack(note("a3").slow(2),s("bd").slow(2))')
  const result = await page.evaluate(async () => {
    await engine.playSong(song)
    await new Promise((r) => setTimeout(r, 710))
    const at = engine.getPosition()
    engine.beginPerformance()
    await new Promise((r) => setTimeout(r, 200))
    const take = engine.finishPerformance()
    engine.stop()
    return { at, events: take.played.events }
  })
  expect(result.events).toHaveLength(1)
  expect(result.events[0].seconds).toBe(0)
  expect(result.events[0].elapsed).toBeCloseTo(result.at, 1)
  expect(result.events[0].duration).toBeCloseTo(4 - result.at, 1)
})

test('a saved dense phrase replays and exports without resetting mix', async ({ page }) => {
  await setup(page, 'note("d4")')
  const result = await page.evaluate(async () => {
    const { restoreLive, exportProject } = await import('/src/project.js')
    song.mode = 'arrange'
    song.clips = [
      {
        id: 'dense',
        patternId: song.patterns[0].id,
        trackId: song.tracks[0].id,
        start: 0,
        length: 3840,
        clock: 'local',
        offset: 0,
        muted: false,
        performance: {
          version: 1,
          seconds: 2,
          inputs: [],
          revisions: [],
          tempoHistory: [{ seconds: 0, cps: 0.5, cycle: 0 }],
          mix: [
            { seconds: 0, volume: 0.4 },
            { seconds: 1, volume: 0 },
          ],
          events: Array.from({ length: 3072 }, (_, i) => ({
            seconds: i / 1536,
            duration: 0.001,
            cps: 0.5,
            value: { note: 'a3', s: 'sine', gain: 0.1, release: 0.001 },
            whole: ['0', '1'],
            part: ['0', '1'],
          })),
        },
      },
    ]
    const reopened = restoreLive(exportProject(song))
    const wav = await engine.renderSong(reopened)
    const samples = new Int16Array(await wav.arrayBuffer(), 44)
    await engine.playSong(reopened)
    await new Promise((r) => setTimeout(r, 160))
    engine.stop()
    const peak = (data) => data.reduce((a, b) => Math.max(a, Math.abs(b)), 0)
    return [samples.length / 2, peak(samples.slice(0, 44100)), peak(samples.slice(-22050))]
  })
  expect(result[0]).toBe(88200)
  expect(result[1]).toBeGreaterThan(50)
  expect(result[2]).toBeLessThan(5)
})

test('pause inside a queued handoff resumes the accepted tempo at the committed boundary', async ({ page }) => {
  await setup(page, 'setcps(.5); note("a3").slow(4)')
  const result = await page.evaluate(async () => {
    await engine.playSong(song)
    await new Promise((r) => setTimeout(r, 310))
    const next = structuredClone(song)
    next.patterns[0].source = 'setcps(1); note("d4").slow(4)'
    await engine.playSong(next)
    const checkpoint = await engine.pauseCheckpoint()
    const from = engine.getTick()
    engine.stop()
    await engine.playSong(next, { checkpoint, from, resume: true })
    const entry = engine.getPosition()
    await new Promise((r) => setTimeout(r, 790))
    const rate = engine.getLiveBpm()
    engine.stop()
    return { pausedRate: checkpoint.bpm, pausedAt: checkpoint.seconds, entry, rate }
  })
  expect(result.pausedRate).toBe(120)
  expect(result.entry).toBeCloseTo(result.pausedAt, 2)
  expect(result.rate).toBe(240)
})

test('a deleted layer cannot reappear on pause or backward seek', async ({ page }) => {
  await setup(page, 'keep: note("a3").slow(4)')
  const result = await page.evaluate(async () => {
    const first = structuredClone(song)
    first.tracks.push({ ...first.tracks[0], id: 'removed' })
    first.patterns.push({
      ...first.patterns[0],
      id: 'deleted',
      name: 'removed.strudel',
      homeTrackId: 'removed',
      source: 'gone: note("d4").slow(4)',
    })
    await engine.playSong(first)
    await new Promise((r) => setTimeout(r, 340))
    const earlier = structuredClone({
      checkpoint: await engine.pauseCheckpoint(),
      from: engine.getTick(),
      resume: true,
    })
    await engine.playSong(song)
    await new Promise((r) => setTimeout(r, 450))
    const checkpoint = await engine.pauseCheckpoint()
    const from = engine.getTick()
    engine.stop()
    const notes = async () => {
      await new Promise((r) => setTimeout(r, 200))
      return engine.getActiveEvents().map((e) => e.value.note)
    }
    await engine.playSong(song, { checkpoint, from, resume: true })
    const after = await notes()
    await engine.seek(192)
    const before = await notes()
    engine.stop()
    // A layer can also disappear in the editor before the player pauses.
    await engine.playSong({ ...song, tracks: first.tracks }, earlier)
    const edited = await notes()
    engine.stop()
    return { after, before, edited }
  })
  expect(result).toEqual({ after: ['a3'], before: ['a3'], edited: ['a3'] })
})

for (const [name, source, error] of [
  ['pack', `samples({late:'https://bad.test/missing.wav'})\nsetcpm(24)\ns("<bd late>")`, /late.*404/],
  ['voice', "setcpm(24)\ns('missing_voice')", /missing_voice/],
]) {
  test('a sparse Live update checks the next '+name+' before retiring the old beat', async ({ page }) => {
    await setup(page, 'setcpm(30);s("bd*8")')
    const hooks = []
    page.on('console', (m) => {
      if (m.text().startsWith('uncommitted')) hooks.push(m.text())
    })
    const result = await page.evaluate(async (source) => {
      const { createSampleHost } = await import('/src/platform/sampleSources.js')
      const requests = []
      const sampleHost = createSampleHost({ ask: () => true, fetch: (url) => {
        requests.push(url)
        return new Response(null, { status: 404 })
      } })
      try {
        await engine.playSong(song, { sampleHost })
        const next = structuredClone(song)
        next.patterns[0].source = source + '.onSchedule(()=>console.log("uncommitted"), false)'
        let failure
        try { await engine.playSong(next, { sampleHost }) } catch (e) { failure = e.message }
        const before = engine.getTick()
        await new Promise((resolve) => setTimeout(resolve, 450))
        return { failure, requests, bpm: engine.getLiveBpm(), playing: engine.isPlaying(), advanced: engine.getTick() > before }
      } finally { engine.stop() }
    }, source)
    expect(result).toEqual({
      failure: expect.stringMatching(error),
      requests: name === 'pack' ? ['https://bad.test/missing.wav'] : [],
      bpm: 120, playing: true, advanced: true,
    })
    expect(hooks).toEqual([])
  })
}

for (const [mode, name] of [
  ['ready', 'a sparse update with warm audio takes new Live controls at the scheduled onset'],
  ['late', 'a sparse update missing its deadline keeps the prior graph and tempo'],
  ['abort', 'cancelling a sparse update releases its pending sample and retains playback'],
]) {
  test(name, async ({ page }) => {
    await setup(page, 'setcpm(30);s("bd*8")')
    const hooks = []
    page.on('console', (m) => {
      if (m.text().startsWith('sample-gain ')) hooks.push(m.text())
    })
    const result = await page.evaluate(async (mode) => {
      const { createSampleHost } = await import('/src/platform/sampleSources.js')
      const { encodeStereo } = await import('/src/engine-encoding.js')
      const left = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(2 * Math.PI * 240 * i / 8000))
      const wav = encodeStereo({ left, right: left, rate: 8000, format: 'wav' }, () => {})
      // Prepare real decoded audio outside the live deadline. The late
      // case deliberately misses that deadline regardless of codec speed.
      const decoded = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await wav.arrayBuffer())
      const requests = []
      const controller = new AbortController()
      let canceled = false
      const sampleHost = createSampleHost({
        ask: () => true,
        decode: () => decoded,
        fetch: async (url, { signal }) => {
          requests.push(url)
          if (mode === 'late') await new Promise((resolve) => setTimeout(resolve, 600))
          if (mode === 'abort') {
            controller.abort()
            canceled = signal.aborted
          }
          return new Response(wav)
        },
      })
      try {
        await engine.playSong(song, { sampleHost })
        const next = structuredClone(song)
        next.loopCycles = 1
        next.patterns[0].source = `samples({late:'https://good.test/late.wav'})
setcps(1)
s("late").gain(signal((t,c)=>c.level ?? .25)).onSchedule(h=>console.log('sample-gain '+h.value.gain),false)`
        try {
          await engine.playSong(next, { sampleHost, signal: controller.signal })
        } catch (e) {
          return { requests, canceled, failure: e.message, bpm: engine.getLiveBpm(), playing: engine.isPlaying() }
        }
        const loaded = requests.length
        engine.setLiveControls({ level: 0.65 })
        const deadline = performance.now() + 4000
        while (performance.now() < deadline && !engine.getActiveEvents().some(e => e.value.s === 'late'))
          await new Promise(resolve => setTimeout(resolve, 30))
        return { loaded, requests, bpm: engine.getLiveBpm(), events: engine.getActiveEvents().map(e => e.value.gain) }
      } finally { engine.stop() }
    }, mode)
    const requests = ['https://good.test/late.wav']
    if (mode === 'ready') {
      expect(result).toEqual({ loaded: 1, requests, bpm: 240, events: [0.65] })
      expect(hooks).toEqual(['sample-gain 0.65'])
    } else {
      const failure = mode === 'abort' ? expect.stringMatching(/abort/i) : expect.stringMatching(/previous performance/)
      expect(result).toEqual({ requests, canceled: mode === 'abort', failure, bpm: 120, playing: true })
      expect(hooks).toEqual([])
    }
  })
}

test('an immediate pause drains the last committed callback exactly once before resuming', async ({ page }) => {
  await setup(
    page,
    `setcps(1)
s("hh*8").onSchedule(h=>{
  const frontier=Number(h.whole.begin)
  if(frontier===0.5) {
    const started=performance.now()
    while(performance.now()-started<55){}
  }
  postMessage({frontier})
})`,
  )
  await observeCallbacks(page)
  const result = await page.evaluate(async () => {
    let count = 0
    let trigger
    const fifth = new Promise((resolve) => (trigger = resolve))
    const send = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (data, ...rest) {
      const result = send.call(this, data, ...rest)
      for (const [, start] of data?.commit?.ids ?? []) if (start != null && ++count === 5) trigger()
      return result
    }
    await engine.playSong(song)
    await fifth
    const checkpoint = await engine.pauseCheckpoint()
    const from = engine.getTick()
    engine.stop()
    const before = count
    await engine.playSong(song, { checkpoint, from, resume: true })
    await new Promise((r) => setTimeout(r, 510))
    await engine.pauseCheckpoint()
    engine.stop()
    return { before, count, sends, committed: checkpoint.committed }
  })
  expect(result.before).toBe(5)
  expect(result.count).toBeGreaterThan(5)
  expect(result.sends, JSON.stringify(result)).toEqual(Array.from({ length: result.count }, (_, i) => i / 8))
})

test('Stop cancels an in-flight pause and a stalled callback cannot hang Pause', async ({ page }) => {
  await setup(page, `s("hh").onSchedule(h=>{
    const started=performance.now()
    while(performance.now()-started<250){}
    postMessage({frontier:Number(h.whole.begin)})
  })`)
  await observeCallbacks(page)
  const result = await page.evaluate(async () => {
    const pause = async () => {
      try {
        await engine.pauseCheckpoint()
        return 'completed'
      } catch (e) {
        return e.name
      }
    }
    await engine.playSong(song)
    const pending = pause()
    engine.stop()
    // Simulate a worker that never acknowledges the replacement's commit.
    const send = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (data, ...rest) {
      if (!data?.commit) return send.call(this, data, ...rest)
    }
    await engine.playSong(song)
    const cancelled = await pending
    const restarted = engine.isPlaying()
    const stalled = await Promise.race([pause(), new Promise((r) => setTimeout(() => r('hung'), 1500))])
    const stopped = !engine.isPlaying()
    engine.stop()
    return { cancelled, restarted, stalled, stopped, sends }
  })
  expect(result).toEqual({ cancelled: 'AbortError', restarted: true, stalled: 'TimeoutError', stopped: true, sends: [] })
})
