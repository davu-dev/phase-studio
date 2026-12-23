import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseMidi } from '../src/midi/file.js'
import { asWave } from '../src/resample/edit.js'
import { unzipSync } from 'fflate'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const port = scope => scope.getByLabel('Direct MIDI input', { exact: true })
const lab = page => page.locator('.voice-lab')
async function installKeyboard(page, inputs) {
  await page.addInitScript(inputs => {
    const ports = Array.from({ length: inputs }, (_, i) => ({ id: 'kb' + i, name: i ? 'Second keyboard' : 'FM-1' }))
    window.midiAccess = { inputs: new Map(ports.map(p => [p.id, p])), outputs: new Map() }
    window.midiGrants = []
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async options => {
      window.midiGrants.push(options)
      if (window.denyMidi) throw new DOMException('Access denied', 'NotAllowedError')
      return midiAccess
    } })
    window.playKey = (status, note, value, timeStamp = performance.now(), index = 0) =>
      ports[index].onmidimessage({ data: new Uint8Array([status, note, value]), timeStamp })
    const start = OscillatorNode.prototype.start
    window.starts = []
    OscillatorNode.prototype.start = function(when = 0) {
      starts.push(when - this.context.currentTime)
      return start.apply(this, arguments)
    }
  }, inputs)
}

async function studio(page, inputs = 1, arrange = false) {
  await installKeyboard(page, inputs)
  await page.goto('/')
  if (arrange) {
    await button(page, 'Arrange').click()
    await button(page, 'Arrange patterns').click()
    await button(page.locator('.transport'), 'Play').click()
    await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 15000 })
    await button(page, 'Sound Lab').click()
    return
  }
  await page.locator('.project-selector').click()
  await button(page, 'New blank project').click()
  await page.locator('[data-initial]').fill('Hardware keys')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Sound Lab').click()
  await expect(lab(page).locator('.lab-name')).toHaveText('Velvet Keys')
}

async function downloadBackup(page) {
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Project backup/ }).click()
  return readFile(await (await download).path())
}

async function backup(page) {
  return JSON.parse(await downloadBackup(page)).project
}

test.describe('First launch', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  test('the demo backup includes the new chord, named instrument, clip and media', async ({ page }) => {
    await installKeyboard(page, 1)
    await page.goto('/')
    await button(page, 'Skip tour').click()
    const clips = await page.locator('.clip').count()
    await button(page, 'Sound Lab').click()
    await button(lab(page), 'Direct MIDI').click()
    await button(lab(page), 'Record MIDI').click()
    const dialog = page.getByRole('dialog')
    await expect(button(dialog, 'Stop capture')).toBeVisible()
    await page.waitForFunction(() => performance.now() >= 550)
    await page.evaluate(() => {
      const at = performance.now() - 550
      for (const note of [60, 64, 67]) playKey(0x91, note, 92, at)
      for (const note of [60, 64, 67]) playKey(0x81, note, 0, at + 500)
    })
    await button(dialog, 'Stop capture').click()
    await button(dialog, 'Add to Piano Roll').click()
    await expect(page.locator('.roll-note')).toHaveCount(3)
    const files = unzipSync(await downloadBackup(page))
    const { project } = JSON.parse(new TextDecoder().decode(files['project.json']))
    const take = project.patterns.at(-1)
    expect(project.clips).toHaveLength(clips + 1)
    expect(project.clips.at(-1)).toMatchObject({ start: 0, patternId: take.id, muted: false })
    expect(take.phrase.events.map(n => [n.midi, n.tick, n.duration])).toEqual([[60, 0, 992], [64, 0, 992], [67, 0, 992]])
    const instrument = project.patches.find(p => p.slug === take.phrase.events[0].sound)
    expect(instrument.name).toBe('Velvet Keys')
    expect(Object.keys(files).some(name => name.endsWith('.wav'))).toBe(true)
    expect(take.name).toBe('Velvet Keys take.strudel')
  })
})

test('Sound Lab immediately plays the selected patch with transport stopped and saves timestamped notes into the project', async ({ page }) => {
  await studio(page)
  const synth = lab(page)
  expect(await page.evaluate(() => midiGrants)).toEqual([])
  await button(synth, 'Direct MIDI').click({ timeout: 3500 })
  await expect(port(synth)).toHaveValue('kb0')
  expect(await page.evaluate(() => midiGrants)).toEqual([{ sysex: false }])
  const starts = await page.evaluate(() => {
    window.starts.length = 0
    playKey(0x91, 60, 100)
    return window.starts
  })
  expect(starts.length).toBeGreaterThan(0)
  expect(Math.min(...starts)).toBeLessThan(0.01)
  await expect(button(synth, 'C4')).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => playKey(0x91, 60, 0))
  await expect(button(synth, 'C4')).toHaveAttribute('aria-pressed', 'false')
  await button(synth, 'Next sound').click()
  await expect(synth.locator('.lab-name')).toHaveText('Sub Drift')
  const before = await backup(page)
  await button(synth, 'Record MIDI').click()
  const dialog = page.getByRole('dialog')
  await expect(button(dialog, 'Stop capture')).toBeInViewport({ timeout: 1800 })
  await expect(dialog.getByLabel('Quantize')).toHaveValue('0')
  // Real DOM timestamps are nonnegative, even with a sub-second page load.
  await page.waitForFunction(() => performance.now() >= 550)
  await page.evaluate(() => {
    const t = performance.now() - 550
    playKey(0x91, 48, 100, t)
    playKey(0x91, 55, 72, t+25)
    playKey(0x81, 48, 0, t+250)
    playKey(0x91, 55, 0, t+525)
  })
  await expect(dialog.locator('output[aria-live]')).toHaveText('2 notes')
  await button(dialog, 'Stop capture').click()
  await expect(button(dialog, 'Add to Piano Roll')).toBeInViewport()
  await button(dialog, 'Add to Piano Roll').click()
  await expect(page.locator('.roll-note')).toHaveCount(2)
  await expect(page.locator('.save-status')).toHaveText('Saved in this browser')
  await page.reload()
  await expect(page.locator('.roll-note')).toHaveCount(2)
  const project = await backup(page)
  expect(project.patches).toEqual(before.patches)
  const take = project.patterns.find(p => p.kind === 'notes')
  expect(take.phrase.events).toMatchObject([
    { sound: 'sub_drift', midi: 48, tick: 0, duration: 480 },
    { sound: 'sub_drift', midi: 55, tick: 48, duration: 960 },
  ])
  expect(take.phrase.events[0].velocity).toBeCloseTo(100/127, 4)
  expect(JSON.stringify(project)).not.toContain('FM-1')
  await button(page.locator('.transport'), 'Play').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await expect.poll(() => page.evaluate(() => starts.length)).toBeGreaterThan(0)
  await button(page.locator('.transport'), 'Stop (⌘ .)').click()
  expect(await page.evaluate(() => midiGrants)).toEqual([])
  await page.locator('.export').click()
  await page.getByRole('button', { name: /Export MIDI/ }).click()
  await page.getByLabel('Cycles', { exact: true }).fill('1')
  const download = page.waitForEvent('download')
  await button(page, 'Download MIDI').click()
  const midi = parseMidi(await readFile(await (await download).path()))
  expect(midi.parts.flatMap(p => p.notes)).toEqual([
    { key: 48, velocity: 100, tick: 0, duration: 480 },
    { key: 55, velocity: 72, tick: 48, duration: 960 },
  ])
})

test('sampler capture reuses the decoded instrument on the very first keypress', async ({ page }) => {
  await studio(page)
  await button(page, 'Sample library').click()
  const rate = 24000
  const tone = Float32Array.from({ length: rate }, (_, i) => 0.4 * Math.sin(2 * Math.PI * 220 * i / rate))
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Keys.wav', mimeType: 'audio/wav', buffer: Buffer.from(asWave({ rate, channels: [tone] })),
  })
  await button(page, 'Make instrument').click()
  await expect(page.locator('dialog')).toContainText('confidence')
  await button(page, 'Create instrument').click()
  await expect(page.locator('.tuning')).toContainText('A3')
  await button(lab(page), 'Direct MIDI').click()
  await button(lab(page), 'Record MIDI').click()
  const dialog = page.getByRole('dialog')
  await expect(button(dialog, 'Stop capture')).toBeVisible()
  const started = await page.evaluate(() => {
    let hits = 0
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function(...args) {
      if (this.buffer?.sampleRate === 24000) hits++
      return start.apply(this, args)
    }
    playKey(0x90, 57, 96)
    playKey(0x80, 57, 0)
    return hits
  })
  expect(started).toBeGreaterThan(0)
  await button(dialog, 'Stop capture').click()
  await button(dialog, 'New take').click()
  await button(dialog, 'Return to take').click()
  await button(dialog, 'Add to Piano Roll').click()
  await expect(page.locator('.roll-note')).toHaveCount(1)
})

test('denied MIDI permission can be retried and a hot-plugged keyboard can be selected', async ({ page }) => {
  await studio(page, 0)
  const synth = lab(page)
  await page.evaluate(() => { window.denyMidi = true })
  await button(synth, 'Direct MIDI').click()
  await expect(synth.getByRole('alert')).toContainText(/MIDI|denied/i)
  await expect(button(synth, 'Direct MIDI')).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => { window.denyMidi = false })
  await button(synth, 'Direct MIDI').click()
  await expect(button(synth, 'Record MIDI')).toBeDisabled()
  await page.evaluate(() => {
    midiAccess.inputs.set('fm1', { id: 'fm1', name: 'FM-1' })
    midiAccess.onstatechange()
  })
  await port(synth).selectOption('fm1')
  await expect(button(synth, 'Record MIDI')).toBeEnabled()
  await expect(synth.getByRole('alert')).toHaveCount(0)
})

test('an Arrange overdub lands at the played time even if saved later', async ({ page }) => {
  await studio(page, 1, true)
  await button(lab(page), 'Direct MIDI').click()
  await button(lab(page), 'Record MIDI').click()
  const dialog = page.getByRole('dialog')
  await expect(button(dialog, 'Stop capture')).toBeVisible()
  const played = await page.evaluate(() => {
    const [, seconds] = document.querySelector('.readout > span').textContent.split(':')
    playKey(0x91, 67, 100)
    playKey(0x81, 67, 0)
    return Number(seconds)
  })
  await button(dialog, 'Stop capture').click()
  // Let the accompaniment run for two beats before saving the clip.
  await page.waitForFunction(played => Number(document.querySelector('.readout > span').textContent.split(':')[1]) > played + 1, played, { timeout: 4000 })
  await button(dialog, 'Add to Piano Roll').click()
  await expect(dialog).toHaveCount(0)
  await button(page.locator('.transport'), 'Stop (⌘ .)').click()
  const project = await backup(page)
  const pattern = project.patterns.find(p => p.kind === 'notes')
  const clip = project.clips.find(c => c.patternId === pattern.id)
  expect(clip.muted).toBe(false)
  expect(Math.abs(clip.start / 960 * 60 / 128 - played)).toBeLessThan(0.3)
})

test('focus loss resets a latched pedal and enabling direct mode inside Playing tools starts with quantize off', async ({ page }) => {
  await studio(page)
  const synth = lab(page)
  await button(synth, 'Playing tools').click()
  const dialog = page.getByRole('dialog')
  await button(dialog, 'Direct MIDI').click()
  await expect(port(dialog)).toHaveValue('kb0')
  await page.evaluate(() => {
    playKey(0xb0, 64, 127)
    playKey(0x90, 60, 100)
    window.dispatchEvent(new Event('blur'))
    playKey(0x90, 65, 100)
    playKey(0x80, 65, 0)
  })
  await expect(dialog.locator('.midi-activity')).toHaveText('Ready to play', { timeout: 1400 })
  await expect(dialog.getByLabel('Quantize')).toHaveValue('0')
})

test('choosing an input, stopping, disconnecting during capture and keeping the partial take are safe', async ({ page }) => {
  await studio(page, 2)
  const synth = lab(page)
  await button(synth, 'Direct MIDI').click({ timeout: 3500 })
  await expect(port(synth)).toHaveValue('')
  await port(synth).selectOption('kb1')
  await page.evaluate(() => playKey(0x92, 60, 99, performance.now(), 1))
  await expect(button(synth, 'C4')).toHaveAttribute('aria-pressed', 'true')
  await button(page.locator('.transport'), 'Stop (⌘ .)').click()
  await expect(button(synth, 'C4')).toHaveAttribute('aria-pressed', 'false')
  await button(synth, 'Record MIDI').click()
  const dialog = page.getByRole('dialog')
  await expect(button(dialog, 'Stop capture')).toBeVisible()
  await page.evaluate(() => {
    playKey(0x92, 62, 99, performance.now() - 250, 1)
    midiAccess.inputs.get('kb1').state = 'disconnected'
    midiAccess.onstatechange()
  })
  await expect(dialog.locator('output[aria-live]')).toHaveText('1 note')
  await expect(button(dialog, 'Add to Piano Roll')).toBeEnabled()
  await button(dialog, 'Cancel').click()
  await button(dialog, 'Return to take').click()
  await button(dialog, 'Add to Piano Roll').click()
  await expect(page.locator('.roll-note')).toHaveCount(1)
})
