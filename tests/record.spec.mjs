import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { decodeWav } from '../src/platform/media.js'
import { encodeStereo } from '../src/engine-encoding.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function arrange(page) {
  // A real MediaStream and audio graph without opening any hardware.
  await page.addInitScript(() => {
    window.sources = []
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(new EventTarget(), {
      enumerateDevices: async () => [{ kind:'audioinput', deviceId:'virtual', label:'Virtual input' }],
      getUserMedia: async () => {
        const ctx = new AudioContext()
        await ctx.resume()
        const source = ctx.createOscillator()
        const destination = ctx.createMediaStreamDestination()
        source.frequency.value = 220
        source.connect(destination)
        source.start()
        window.sources.push({ ctx, source, destination })
        return destination.stream
      },
    }) })
  })
  await page.goto('/')
  await page.locator('.project-selector').click()
  await button(page, 'New audio project').click()
  await page.locator('[data-initial]').fill('Overdub')
  await page.locator('dialog button[type=submit]').click()
  await button(page, 'Record audio').click({ timeout: 5000 })
}

async function backup(page) {
  await page.locator('.export').click()
  const download = page.waitForEvent('download')
  await page.getByText('Project backup').click()
  const files = unzipSync(await readFile(await (await download).path()))
  const { project } = JSON.parse(Buffer.from(files['project.json']).toString())
  const audio = project.assets.map(a => decodeWav(files['assets/' + a.id + '.wav']))
  return { project, audio }
}

async function released(page) {
  await expect.poll(() => page.evaluate(() =>
    sources.flatMap(s => s.destination.stream.getTracks()).every(t => t.readyState === 'ended')
  )).toBe(true)
}

test('record a synchronized take in a blank arrangement and undo it', async ({ page }) => {
  await arrange(page)
  expect(await page.evaluate(() => sources.length)).toBe(0)
  await expect(page.getByLabel('Monitor input')).not.toBeChecked()
  await page.getByLabel('Count-in').selectOption('1')
  await page.getByText('Recording offset · 0 frames').click()
  await page.getByLabel('Recording offset (frames)').fill('128')
  await button(page, 'Arm input').click()
  await button(page, 'Record take').click()
  await expect(page.getByText('Counting in', { exact:true })).toBeVisible()
  await expect(page.getByText('Recording', { exact:true })).toBeVisible()
  await page.waitForTimeout(600)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await released(page)
  const { project, audio } = await backup(page)
  expect(project.takes).toHaveLength(1)
  expect(project.clips[0]).toMatchObject({ start:0, offset:128 })
  expect(audio[0].frames / audio[0].sampleRate).toBeLessThan(2)
  expect(audio[0].channelData[0].some(v => Math.abs(v) > .1)).toBe(true)
  await button(page, 'Undo project edit').click()
  await expect(page.locator('.clip')).toHaveCount(0)
  await button(page, 'Redo project edit').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await expect(page.getByText('Saved in this browser', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.clip')).toHaveCount(1)
})

async function startTake(page) {
  await button(page, 'Arm input').click()
  await button(page, 'Record take').click()
  await expect(page.getByText('Recording', { exact:true })).toBeVisible()
}

test('Stop and save commits the take when a saved chunk repeats earlier audio', async ({ page }) => {
  await arrange(page)
  await startTake(page)
  // Replay a few already covered frames in the draft without moving its end.
  await expect.poll(() => page.evaluate(async () => {
    const { openDrafts } = await import('/src/record/drafts.js')
    const db = await openDrafts()
    const tx = db.transaction('chunks', 'readwrite')
    const chunks = tx.objectStore('chunks')
    const first = chunks.openCursor()
    first.onsuccess = () => {
      if (!first.result) return
      const { key: [id, frame], value: { pcm } } = first.result
      chunks.add({ frame: frame + 1, pcm: pcm.slice(1, 129) }, [id, frame + 1])
    }
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(!!first.result)
      tx.onabort = () => reject(tx.error)
    })
  })).toBe(true)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await expect(page.getByText('Saved in this browser', { exact:true })).toBeAttached()
  await page.reload()
  await expect(page.locator('.clip')).toHaveCount(1)
})

test('two independent inputs share a downbeat and fall back to one source if a second device is busy', async ({ page }) => {
  await arrange(page)
  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const request = media.getUserMedia
    media.enumerateDevices = async () => ['Mic', 'Line'].map(label => ({kind:'audioinput', deviceId:label, label}))
    media.getUserMedia = async constraints => {
      const id = constraints.audio.deviceId?.exact
      if (id === 'Line' && window.busy) throw Error('Line is busy')
      const stream = await request()
      if (id === 'Line') sources.at(-1).source.frequency.value = 440
      const track = stream.getAudioTracks()[0]
      const settings = track.getSettings()
      track.getSettings = () => ({ ...settings, deviceId:id })
      return stream
    }
  })
  await button(page, 'Find inputs').click()
  await page.getByLabel('Second input', { exact:true }).selectOption('Line')
  await startTake(page)
  await expect(page.getByRole('meter')).toHaveCount(2)
  await page.waitForTimeout(720)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await released(page)
  const { audio, project } = await backup(page)
  expect(project.takes[0].start).toEqual(project.takes[1].start)
  expect(audio[0].frames).toBe(audio[1].frames)
  // Estimate the independent frequencies from the last 250 ms.
  for (const [i, wav] of audio.entries()) {
    const signal = wav.channelData[0].slice(-wav.sampleRate / 4)
    const hz = 4 * signal.filter((v, j) => v >= 0 && signal[j - 1] < 0).length
    expect(Math.abs(hz - (i ? 440 : 220))).toBeLessThan(15)
  }
  await page.evaluate(() => { window.busy = true })
  await button(page, 'Record audio').click()
  await button(page, 'Find inputs').click()
  await page.getByLabel('Second input', { exact:true }).selectOption('Line')
  await button(page, 'Arm input').click()
  await expect(page.getByText(/Only the first input is armed/)).toBeVisible()
  await expect(button(page, 'Record take')).toBeEnabled()
  await button(page, 'Disarm').click()
  await released(page)
})

test('permission denial and a late grant after dismissal never arm a closed recorder', async ({ page }) => {
  await arrange(page)
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async () => {
      navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
        window.grant = () => resolve(get())
      })
      throw new DOMException('Denied', 'NotAllowedError')
    }
  })
  await button(page, 'Arm input').click()
  await expect(page.getByRole('alert')).toContainText('permission denied')
  await button(page, 'Arm input').click()
  await page.waitForFunction(() => !!window.grant)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.evaluate(() => window.grant())
  await page.waitForFunction(() => window.sources.length === 1)
  await released(page)
  await expect(page.locator('.clip')).toHaveCount(0)
})

test('select a device, split its channels, then cancel a monitored overdub', async ({ page }) => {
  await arrange(page)
  await button(page, 'Find inputs').click()
  await expect(page.getByLabel('Input source')).toHaveValue('virtual')
  await released(page)
  await page.getByLabel('Channels', { exact: true }).selectOption('split')
  await startTake(page)
  await page.waitForTimeout(350)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await released(page)
  await button(page, 'Record audio').click()
  await page.getByLabel('Overdub').check()
  await button(page, 'Arm input').click()
  await page.getByLabel('Monitor input').check()
  await button(page, 'Record take').click()
  await expect(page.getByText('Recording', { exact:true })).toBeVisible()
  await page.waitForTimeout(280)
  await button(page, 'Discard take').click()
  await page.keyboard.press('Escape')
  await released(page)
  const { project } = await backup(page)
  expect(project.tracks).toHaveLength(2)
  expect(project.takes).toHaveLength(2)
  expect(project.takes[0].trackId).not.toEqual(project.takes[1].trackId)
  expect(project.takes[0].frames).toEqual(project.takes[1].frames)
})

test('a disconnected mic keeps the partial audio and its region can become editable notes', async ({ page }) => {
  await arrange(page)
  await startTake(page)
  await page.waitForTimeout(740)
  await page.evaluate(() => {
    const track = sources[0].destination.stream.getAudioTracks()[0]
    track.stop()
    track.dispatchEvent(new Event('ended'))
  })
  await expect(page.locator('.clip')).toHaveCount(1)
  await released(page)
  await button(page, 'Hum to notes').click()
  await expect(page.getByLabel('Note 1 pitch')).toHaveValue('57')
  await button(page, 'Insert notes').click()
  const { project } = await backup(page)
  expect(project.takes).toHaveLength(1)
  expect(project.patterns[0].phrase.events[0].midi).toBe(57)
  expect(project.clips).toHaveLength(2)
})

test('studio mix records the arrangement downbeat without monitor clicks or microphone access', async ({ page }) => {
  await arrange(page)
  await page.keyboard.press('Escape')
  const mono = new Float32Array(48000)
  mono.fill(.4, 4800, 4928)
  const blob = encodeStereo({ left: mono, right: mono, rate:48000, format:'wav' }, () => {})
  const buffer = Buffer.from(await blob.arrayBuffer())
  await button(page, 'Sample library').click()
  await page.locator('dialog input[type=file]').setInputFiles({ name:'Impulse.wav', mimeType:'audio/wav', buffer })
  await button(page, 'Place at playhead').click()
  await button(page, 'Record audio').click()
  await page.getByLabel('Input source').selectOption('mix')
  await page.getByLabel('Click during take').check()
  await startTake(page)
  // The audio clock can advance more slowly than wall time under load.
  // Include both the 100 ms impulse and the next beat of the monitor click.
  await expect.poll(async () => {
    const [minutes, seconds] = (await page.locator('.take-time output').innerText()).split(':').map(Number)
    return minutes * 60 + seconds
  }, { timeout: 15000 }).toBeGreaterThanOrEqual(.7)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  expect(await page.evaluate(() => sources.length)).toBe(0)
  const { audio } = await backup(page)
  const { channelData:[left], sampleRate } = audio[1]
  const onset = left.findIndex(v => Math.abs(v) > .05)
  expect(Math.abs(onset - sampleRate * .1)).toBeLessThanOrEqual(128)
  expect(left.slice(Math.floor(sampleRate * .2)).every(v => Math.abs(v) < .001)).toBe(true)
})

test('mobile recording recovers committed audio after a reload and retires the draft on save', async ({ page }) => {
  await arrange(page)
  await page.setViewportSize({ width: 360, height: 780 })
  const dialog = page.getByRole('dialog', { name:'Record audio' })
  expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
  await startTake(page)
  await expect.poll(() => page.evaluate(async () => {
    const { openDrafts } = await import('/src/record/drafts.js')
    const db = await openDrafts()
    const all = db.transaction('takes').objectStore('takes').getAll()
    return new Promise(resolve => { all.onsuccess = () => resolve(all.result.some(row => row.frames >= row.sampleRate)) })
  })).toBe(true)
  await page.reload()
  await button(page, 'Record audio').click()
  const download = page.waitForEvent('download')
  await button(page, 'Save WAV').click()
  const wav = decodeWav(await readFile(await (await download).path()))
  expect(wav.frames).toBeGreaterThanOrEqual(wav.sampleRate)
  await button(page, 'Recover').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await expect(page.getByText('Saved in this browser', { exact: true })).toBeAttached()
  await expect.poll(() => page.evaluate(async () => {
    const { openDrafts } = await import('/src/record/drafts.js')
    const db = await openDrafts()
    const count = db.transaction('takes').objectStore('takes').count()
    return new Promise(resolve => { count.onsuccess = () => resolve(count.result) })
  })).toBe(0)
  await page.reload()
  await expect(page.locator('.clip')).toHaveCount(1)
})

test('Quick actions can start a second pass that plays alongside the first', async ({ page }) => {
  await arrange(page)
  await startTake(page)
  await page.waitForTimeout(400)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(1)
  await button(page, 'Quick actions').click()
  const search = page.getByLabel('Find an action, pattern or sound')
  await search.fill('record audio')
  await search.press('Enter')
  await page.getByLabel('Overdub').check()
  await startTake(page)
  await page.waitForTimeout(450)
  await button(page, 'Stop and save').click()
  await expect(page.locator('.clip')).toHaveCount(2)
  await released(page)
  const { project } = await backup(page)
  expect(project.tracks.length).toBe(1)
  expect(project.takes.map(t => t.start)).toEqual([0, 0])
  await button(page, 'Undo project edit').click()
  await expect(page.locator('.clip')).toHaveCount(1)
})
