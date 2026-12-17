import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { encodeStereo } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function field(page, label, value) {
  const input = page.getByLabel(label, { exact: true })
  await input.fill(String(value))
  await input.press('Enter')
}
async function recording() {
  const left = new Float32Array(192000)
  left[60240] = 1
  const blob = encodeStereo({ left, right: left, rate: 48000, format: 'wav' }, () => {})
  return { name: 'Impulse.wav', mimeType: 'audio/wav', buffer: Buffer.from(await blob.arrayBuffer()) }
}
async function arrange(page, place = true) {
  await page.goto('/')
  await page.locator('.project-selector').click()
  await expect(button(page, 'New audio project')).toBeVisible()
  await button(page, 'New audio project').click()
  await page.locator('[data-initial]').fill('Backing')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles(await recording())
  await expect(button(page, 'Place at playhead')).toBeEnabled()
  if (place) await button(page, 'Place at playhead').click()
  else await page.keyboard.press('Escape')
}
async function bounce(page) {
  await page.locator('.export').click()
  await page.getByText('Export audio').click()
  await expect(page.locator('dialog')).toContainText('1 audible layer')
  const file = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const { channelData: [mix], sampleRate } = decodeWav(await readFile(await (await file).path()))
  expect(sampleRate).toBe(44100)
  const impulseFrame = mix.reduce((peak, value, i) => Math.abs(value) > Math.abs(mix[peak]) ? i : peak, 0)
  expect(Math.abs(mix[impulseFrame])).toBeGreaterThan(.8)
  return { impulseFrame, frames: mix.length }
}

test('split and seek preserve a recorded impulse', async ({ page, browser }) => {
  await arrange(page)
  await field(page, 'Offset in frames', 240)
  await page.getByTitle('Edit selection').click()
  await field(page, 'Start beat', 3)
  const uncutRender = await bounce(page)
  expect(uncutRender.frames).toBe(44100)
  // Phase’s existing master compressor adds 264 frames at 44.1 kHz.
  expect(Math.abs(uncutRender.impulseFrame - 264 - 11025)).toBeLessThanOrEqual(1)
  await page.locator('.clip').click()
  await button(page, 'Zoom in').click()
  await button(page, 'Zoom in').click()
  const ruler = page.locator('.bars')
  const { width } = await ruler.boundingBox()
  await ruler.click({ position: { x: width / 64, y: 18 } })
  await button(page, 'Split').click()
  await expect(page.getByLabel('Offset in frames')).toHaveValue('24240')
  const splitRender = await bounce(page)
  expect(splitRender.impulseFrame).toEqual(uncutRender.impulseFrame)
  await button(page, 'Undo project edit').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await button(page, 'Redo project edit').click()
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Project backup').click()
  const buffer = await readFile(await (await download).path())
  const entries = unzipSync(buffer)
  const { project } = JSON.parse(Buffer.from(entries['project.json']).toString())
  expect(project.patterns).toEqual([])
  expect(project.clips[1].offset).toBe(24240)
  const fresh = await browser.newPage()
  try {
    await fresh.goto(page.url())
    await fresh.getByTitle('Import', { exact: true }).click()
    await fresh.locator('dialog input[type=file]').setInputFiles({ buffer, name: 'Backing.phase.zip', mimeType: 'application/zip' })
    await expect(fresh.locator('.clip')).toHaveCount(2)
    await fresh.getByTitle('Edit selection').click()
    await field(fresh, 'Start beat', 3)
    expect(await bounce(fresh)).toEqual(uncutRender)
  } finally { await fresh.close() }
})

test('drop on an empty song, waveform trim, loop, crossfade, keyboard edits, send to sampler and return to Live', async ({ page }) => {
  await arrange(page, false)
  await page.locator('.sample-strip [draggable=true]').dragTo(page.locator('.new-lane'), { targetPosition: { x: 1, y: 10 } })
  await expect(page.locator('.clip canvas')).toBeVisible()
  await field(page, 'Trim start', 1000)
  await field(page, 'Trim end', 85000)
  await button(page, 'Audition region').click()
  await expect(button(page, 'Stop audition')).toBeVisible()
  await page.locator('.stop').click()
  await expect(button(page, 'Audition region')).toBeVisible()
  await button(page, 'Loop audio').click()
  await button(page, 'Repeat').click()
  await field(page, 'Start bar', 2)
  await button(page, 'Crossfade').click()
  await expect(page.getByLabel('Fade in ticks')).toHaveValue('3840')
  await button(page, 'Undo project edit').click()
  await expect(page.getByLabel('Fade in ticks')).toHaveValue('0')
  await page.locator('.clip').last().press('m')
  await expect(page.locator('.clip.muted')).toHaveCount(1)
  for (const width of [1440, 780, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const selector of ['.inspector', '.workspace', '.region-editor']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    }
    await page.locator('.panel-tab').filter({ hasText: 'Mixer' }).click()
    expect(await page.locator('.timeline').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    await page.locator('.panel-tab').filter({ hasText: 'Mixer' }).click()
  }
  await button(page, 'Send to Sampler').click()
  await page.getByLabel('Confirm manual root').check()
  await button(page, 'Create instrument').click()
  await expect(page.getByLabel('Trim start', { exact: true }).filter({ visible: true })).toHaveValue('1000')
  await button(page, 'Live').click()
  await button(page, 'Create pattern').click()
  await expect(page.locator('.file-tab.active')).toContainText('main.strudel')
  await button(page, 'Arrange').click()
  await expect(page.locator('.clip')).toHaveCount(2)
})

test('live seek retires a single playing source, respects loop gates and releases future sources on Stop', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const result = await page.evaluate(async data => {
    const { playSong, seek, stop, isPlaying } = await import('/src/engine.js')
    const { ingestWav } = await import('/src/platform/media.js')
    const { asset, bytes } = await ingestWav(Uint8Array.from(atob(data), c => c.charCodeAt(0)), 'Take.wav')
    const clip = { id: 'cut', assetId: asset.id, trackId: 'one', start: 0, length: 7680, offset: 240 }
    const song = { mode: 'arrange', bpm: 120, patterns: [], tracks: [{ id: 'one', volume: .6 }], clips: [clip], assets: [asset] }
    const started = [], stopped = []
    const proto = AudioBufferSourceNode.prototype
    const { start, stop: end } = proto
    proto.start = function (when, offset) {
      if (this.buffer?.length === 192000) started.push(Math.round(offset * 48000))
      return start.apply(this, arguments)
    }
    proto.stop = function (when) {
      if (this.buffer?.length === 192000) stopped.push(when - this.context.currentTime)
      return end.apply(this, arguments)
    }
    let reads = 0
    const readAsset = async () => { reads++; return bytes }
    try {
      await playSong(song, { readAsset })
      const missing = await playSong(song, { readAsset: () => null, onWarning() {} }).catch(e => e.message)
      const retained = isPlaying()
      await seek(1920)
      stop()
      const afterSeek = started.splice(0)
      await playSong(song, { readAsset, loop: { start: 1920, end: 2400 } })
      const gates = stopped.slice(-4)
      stop()
      return { reads, afterSeek, started, gates, canceled: stopped.slice(-4), missing, retained }
    } finally {
      stop()
      proto.start = start
      proto.stop = end
    }
  }, (await recording()).buffer.toString('base64'))
  expect(result.missing).toContain('Take.wav')
  expect(result.retained).toBe(true)
  expect(result.afterSeek).toEqual([240, 48240])
  expect(result.reads).toEqual(3)
  expect(result.started).toEqual([48240, 48240, 48240, 48240])
  expect(result.gates[3] - result.gates[0]).toBeCloseTo(.75, 1)
  expect(result.canceled.every(t => t <= .01)).toBe(true)
})

test('actual PCM preserves the empty bar, loop, gain ramps and independent track mute and solo', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const levels = await page.evaluate(async () => {
    const { renderSong } = await import('/src/engine.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { ingestWav, decodeWav } = await import('/src/platform/media.js')
    const { newRegion, crossfade } = await import('/src/sampler/regions.js')
    const rate = 44100
    const left = new Float32Array(rate)
    left.fill(1, 0, rate / 4)
    left.fill(-1, rate / 4)
    const wave = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
    const { asset, bytes } = await ingestWav(await wave.arrayBuffer(), 'Step.wav')
    const first = newRegion('left', asset, 'a', 3840, 120)
    Object.assign(first.region, { loop: true, trimFrames: { start: 0, end: rate / 4 } })
    const second = newRegion('right', asset, 'a', 4800, 120)
    second.offset = rate / 4
    const [outgoing, incoming] = crossfade(first, asset, second, asset, 120)
    const a = { id: 'a', volume: .1 }, b = { id: 'b', volume: .05 }
    const overlay = { ...first, id: 'overlay', trackId: 'b', start: 0 }
    async function render(tracks, clips) {
      let reads = 0
      const song = { mode: 'arrange', bpm: 120, patterns: [], tracks, clips, assets: [asset] }
      const blob = await renderSong(song, { readAsset: () => { reads++; return bytes } })
      const { channelData: [mix] } = decodeWav(await blob.arrayBuffer())
      const at = seconds => mix[Math.round(seconds * rate) + 264]
      return { reads, levels: [.25, 1.5, 2.35, 2.625, 2.75, 2.875, 3.1].map(t => +(at(t) / .89125).toFixed(2)) }
    }
    const clips = [{ ...first, region: outgoing }, { ...second, region: incoming }, overlay]
    return [
      await render([a, { ...b, muted: true }], clips),
      await render([{ ...a, solo: true }, b], clips),
      await render([a, b], clips),
      await render([a, b], [first, second, { ...overlay, muted: true }]),
    ]
  })
  expect(levels.map(x => x.reads)).toEqual([1, 1, 1, 1])
  expect(levels[0].levels).toEqual([0, 0, 1, .5, 0, -.5, -1])
  expect(levels[1].levels).toEqual(levels[0].levels)
  expect(levels[2].levels).toEqual([.5, 0, 1, .5, 0, -.5, -1])
  expect(levels[3].levels).toEqual([0, 0, 1, 0, 0, 0, -1])
})

test('updating a later clip hands a sustained region to its replacement without a gap', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const handoff = await page.evaluate(async () => {
    const { playSong, stop } = await import('/src/engine.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { ingestWav } = await import('/src/platform/media.js')
    const { newRegion } = await import('/src/sampler/regions.js')
    const rate = 48000
    const left = Float32Array.from({ length: 4 * rate }, (_, i) => Math.sin(2 * Math.PI * 220 * i / rate))
    const wave = encodeStereo({ left, right: left, rate, format: 'wav' }, () => {})
    const { asset, bytes } = await ingestWav(await wave.arrayBuffer(), 'Pad.wav')
    const first = newRegion('sustain', asset, 'pad', 0, 120)
    const later = newRegion('later', asset, 'pad', 7680, 120)
    const song = { mode: 'arrange', bpm: 120, patterns: [], tracks: [{ id: 'pad', volume: .1 }],
      assets: [asset], clips: [first, later] }
    const sources = new Map()
    const proto = AudioBufferSourceNode.prototype
    const { start, stop: end } = proto
    proto.start = function (when, offset) {
      if (this.buffer?.length === left.length) sources.set(this, { when, offset })
      return start.apply(this, arguments)
    }
    proto.stop = function (when) {
      if (sources.has(this)) sources.get(this).end = when
      return end.apply(this, arguments)
    }
    try {
      const readAsset = () => bytes
      await playSong(song, { readAsset })
      await playSong({ ...song, clips: [first, { ...later, start: 9600 }] }, { readAsset })
      const [outgoing, incoming] = sources.values()
      return { gap: incoming.when - outgoing.end, elapsed: incoming.when - outgoing.when, offset: incoming.offset }
    } finally {
      stop()
      proto.start = start
      proto.stop = end
    }
  })
  expect(handoff.elapsed).toBeGreaterThan(0)
  expect(handoff.offset).toBeCloseTo(handoff.elapsed, 9)
  expect(handoff.gap).toBe(0)
})

test('playback preflights only audible source spans reachable after a seek or loop wrap', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.readiness')).toHaveText('Ready')
  const result = await page.evaluate(async data => {
    const { playSong, stop } = await import('/src/engine.js')
    const { ingestWav } = await import('/src/platform/media.js')
    const { newRegion } = await import('/src/sampler/regions.js')
    const { asset, bytes } = await ingestWav(Uint8Array.from(atob(data), c => c.charCodeAt(0)), 'Active.wav')
    const offline = { ...asset, id: '0'.repeat(64), name: 'Offline.wav' }
    const active = newRegion('body', asset, 'one', 1440, 120)
    const past = { ...newRegion('intro', offline, 'one', 0, 120), length: 960 }
    const loop = { start: 1920, end: 3840 }
    const song = { mode: 'arrange', bpm: 120, patterns: [], tracks: [{ id: 'one', volume: .6 }], assets: [asset, offline] }
    async function run(clip, options) {
      const reads = []
      const readAsset = id => {
        reads.push(id === asset.id ? 'Active' : 'Offline')
        return id === asset.id ? bytes : null
      }
      try {
        await playSong({ ...song, clips: [clip, active] }, { readAsset, ...options })
        return { reads }
      } catch (error) {
        return { reads, error: error.message }
      } finally { stop() }
    }
    return [
      await run(past, { loop }),
      await run(past, { from: 1920 }),
      await run({ ...past, length: 3000, offset: 191000 }, { loop }),
      await run({ ...past, start: 3840 }, { loop }),
      await run({ ...past, start: 1440 }, { loop }),
      await run({ ...past, start: 1920 }, { from: 3120, loop }),
      await run(past, { from: 480, loop }),
    ]
  }, (await recording()).buffer.toString('base64'))
  for (const item of result.slice(0, 4)) expect(item).toEqual({ reads: ['Active'] })
  for (const item of result.slice(4)) expect(item.error).toContain('Offline.wav')
})
