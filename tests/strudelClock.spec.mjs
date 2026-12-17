import { expect, test } from '@playwright/test'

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
  await setup(
    page,
    `let count=0
setcpm(30)
$: note("c4").slow(2)
$: cps("<0.5 1>")
$: stack(s("bd sd"),s("bd sd")).slow(4).onSchedule((h,t,cps)=>console.log('hit '+h.value.s+(++count)),false)`,
  )
  const frames = await page.evaluate(async () => {
    const wav = await engine.renderSong(song, { range: { start: 0, end: 7680 } })
    return (wav.size - 44) / 4
  })
  await record(test.info(), browser, 'E13:clock-range', { frames }, { rate: 44100 })
  expect(frames).toEqual(132300)
  expect(sends).toEqual([])
  await page.evaluate(() => engine.playSong(song))
  await expect.poll(() => sends).toEqual(['hit bd', 'hit bd'])
  await page.evaluate(() => engine.seek(4320))
  const [held] = await page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 170))
    const active = engine.getActiveEvents()
    engine.stop()
    return active
  })
  expect(held.elapsed).toEqual(2.125)
  expect(held.duration).toEqual(1.875)
  await page.evaluate(() => engine.stop())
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
