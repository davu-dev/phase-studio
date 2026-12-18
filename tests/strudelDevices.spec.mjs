import { readFile } from 'node:fs/promises'
import { decodeWav } from '../src/platform/media.js'
import { test, expect } from '@playwright/test'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })

async function connections(page) {
  await page.getByTitle('Projects').click()
  await page.locator('.popover').getByRole('button', { name: /^Connections/ }).click()
  return page.getByRole('dialog', { name: 'Connections' })
}

async function midiSet(page, code) {
  await page.addInitScript(() => {
    window.requests = []
    window.outputs = [[], []]
    window.source = { id: 'clock', name: 'Clock source' }
    const ports = outputs.map((messages, index) => ({
      id: 'synth-' + index,
      name: 'Synth ' + index,
      send: (bytes) => messages.push(bytes),
      clear: () => messages.push('clear'),
    }))
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async ({ sysex }) => {
      requests.push(sysex)
      return {
        inputs: new Map([[source.id, source]]),
        outputs: new Map(ports.map((port) => [port.id, port])),
        sysexEnabled: sysex,
      }
    } })
  })
  await openSet(page, code)
  expect(await page.evaluate(() => requests)).toEqual([])
}

async function openSet(page, code) {
  await page.goto('/')
  await page.getByTitle('Import', { exact: true }).click()
  await page.getByLabel('Open code as a new project').check()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'devices.strudel', mimeType: 'text/plain', buffer: Buffer.from(code),
  })
  await expect(page.locator('.readiness')).toHaveText('Ready')
}

test('MIDI start asks for trust, follows 24 PPQN, continues at the pointer and stops on clock loss', async ({ page }) => {
  await midiSet(page, 'setcpm(20)\n$: note("a4*16").s("sine")')
  const dialog = await connections(page)
  await button(dialog, 'Enable MIDI').click()
  await dialog.getByRole('combobox', { name: 'MIDI input', exact: true }).selectOption('clock')
  await dialog.getByLabel('Follow MIDI clock and transport').check()
  await button(dialog, 'Done').click()
  await page.evaluate(() => {
    window.send = (...data) => source.onmidimessage({ data, timeStamp: performance.now() })
    window.drive = (status) => {
      send(status)
      const start = performance.now()
      let i = 0
      window.sourceTimer = setInterval(() => {
        while (start + i * (500 / 24) <= performance.now())
          source.onmidimessage({ data: [248], timeStamp: start + i++ * (500 / 24) })
      }, 10)
    }
    drive(250)
  })
  await expect(button(page, 'Run trusted code')).toBeVisible()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await expect.poll(async () => Math.abs(Number(await page.getByLabel('Tempo', { exact: true }).inputValue()) - 120)).toBeLessThan(6)
  await page.evaluate(() => { clearInterval(sourceTimer); send(252) })
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.evaluate(() => { send(242, 16, 0); drive(251) })
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await expect(page.getByTitle('Bar and beat')).toHaveText(/^[2-9] · /)
  await page.evaluate(() => clearInterval(sourceTimer))
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await connections(page)
  await expect(dialog.getByRole('alert')).toContainText(/clock lost/i)
  expect(await page.evaluate(() => requests)).toEqual([false])
  await button(dialog,'Done').click()
  // External transport is bound to exactly the code the user reviewed.
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note("e4").midi()')
  await page.evaluate(()=>drive(250))
  await expect(button(page,'Run trusted code')).toBeVisible()
  await expect(page.locator('.readiness')).toHaveText('Ready')
  await page.evaluate(()=>{clearInterval(sourceTimer);send(252)})
  await expect(button(page,'Run trusted code')).toHaveCount(0)
  await expect(page.locator('.readiness')).toHaveText('Ready')
})

test('SysEx, two outputs and an approved remote controller map release on project switch', async ({ page }) => {
  const requests = []
  await page.route('https://maps.test/desk.json', (route) => {
    requests.push(route.request().url())
    return route.fulfill({
      contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: '{"desk":{"lpf":{"ccn":74,"max":2000}}}',
    })
  })
  await midiSet(page, `await midimaps('https://maps.test/desk.json')
$: note("c4").lpf(1000).midimap('desk').midi()
$: note("f4").sysex(["0x7d","0x01:0x02"]).midi(1)`)
  const dialog = await connections(page)
  await dialog.getByLabel('Allow SysEx output').check()
  await button(dialog, 'Enable MIDI').click()
  await dialog.getByRole('combobox', { name: 'MIDI output', exact: true }).selectOption('synth-0')
  await dialog.getByText(/Additional ports/).click()
  await dialog.getByLabel('Send to 1 · Synth 1').check()
  await dialog.getByText(/Controller maps/).click()
  await dialog.getByLabel('MIDI map URL').fill('https://maps.test/desk.json')
  expect(requests.length).toBe(0)
  await button(dialog, 'Load map').click()
  await expect(dialog.getByText('desk', { exact: true })).toBeVisible()
  await button(dialog, 'Done').click()
  expect(await page.evaluate(() => outputs)).toEqual([[], []])
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  const sent = await page.evaluate(() => outputs)
  expect(sent[0]).toContainEqual([176, 74, 64])
  expect(sent[1]).toContainEqual([240, 125, 1, 2, 247])
  await page.getByTitle('Projects').click()
  await button(page.locator('.popover'), 'New blank project').click()
  await button(page.locator('dialog'), 'Create').click()
  await connections(page)
  await expect(button(dialog, 'Enable MIDI')).toBeVisible()
  await expect(button(dialog, 'Disconnect all')).toBeDisabled()
  expect(await page.evaluate(() => requests)).toEqual([true])
  expect(requests.length).toBe(1)
  const released = await page.evaluate(() => outputs.map((list) => list.slice(list.indexOf('clear'))))
  expect(released[0]).toContainEqual([128, 60, 0])
  expect(released[1]).toContainEqual([128, 65, 0])
})

test('MQTT uses sign-in only in CONNECT and clears the credentials after failure and disconnect', async ({ page }) => {
  const flow = []
  let denied = true
  await page.routeWebSocket('ws://localhost:9001/mqtt', (socket) => {
    socket.onMessage((bytes) => {
      flow.push(bytes)
      if (bytes[0] === 16) socket.send(Buffer.from([32, 2, 0, denied ? 4 : 0]))
    })
  })
  await openSet(page, '$: note("e4").mqtt()\n$: note("a4").s("sine")')
  const dialog = await connections(page)
  await button(dialog, 'Bridges').click()
  await dialog.getByRole('combobox').selectOption('mqtt')
  async function signIn() {
    await dialog.getByLabel('MQTT username').fill('local-performer')
    await dialog.getByLabel('MQTT password').fill('isolated-test-token')
    await button(dialog, 'Connect').click()
  }
  await signIn()
  await expect(dialog.getByRole('alert')).toContainText('MQTT connection failed')
  await expect(dialog.getByLabel('MQTT password')).toHaveValue('')
  denied = false
  await signIn()
  await expect(dialog.getByText('Signed in')).toBeVisible()
  expect(flow.filter((bytes) => bytes[0] === 16)).toHaveLength(2)
  const hello = flow.find((bytes) => bytes[0] === 16)
  expect(hello[9] & 0xc0).toBe(0xc0)
  expect(hello.toString()).toContain('local-performer')
  expect(hello.toString()).toContain('isolated-test-token')
  const publicState = await page.evaluate(() => JSON.stringify([document.body.innerText, localStorage, sessionStorage]))
  expect(publicState).not.toMatch(/local-performer|isolated-test-token/)
  await button(dialog, 'Done').click()
  await page.locator('.run').click()
  await button(page, 'Run trusted code').click()
  await expect(page.locator('.readiness')).toHaveText('Playing', { timeout: 12000 })
  await expect.poll(() => flow.find((b) => b[0] === 48)?.toString()).toContain('e4')
  expect(flow.find((b) => b[0] === 48).toString()).not.toMatch(/local-performer|isolated-test-token/)
  await page.locator('.stop').click()
  await connections(page)
  await button(dialog, 'Bridges').click()
  await dialog.getByRole('combobox').selectOption('mqtt')
  await button(dialog, 'Disconnect').click()
  await expect(dialog.getByLabel('MQTT password')).toHaveValue('')
  await expect(dialog.getByLabel('MQTT username')).toHaveValue('')
})

test('a stereo audio return captures PCM without exposing the stream and imports a playable WAV', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    window.hardware = new AudioContext()
    await hardware.resume()
    window.wave = hardware.createOscillator()
    wave.frequency.value = 523.25
    wave.start()
    window.tracks = []
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'line', label: 'Stereo line in' }],
      getUserMedia: async ({ audio }) => {
        if (audio !== true && audio.deviceId.exact !== 'line') throw Error('Wrong return port')
        const tap = hardware.createMediaStreamDestination()
        wave.connect(tap)
        tracks.push(tap.stream.getAudioTracks()[0])
        return tap.stream
      },
    } })
  })
  const dialog = await connections(page)
  await button(dialog, 'Return').click()
  expect(await page.evaluate(() => tracks.length)).toBe(0)
  await button(dialog, 'List inputs').click()
  await expect(dialog.getByLabel('Audio input')).toHaveValue('line')
  expect(await page.evaluate(() => tracks[0].readyState)).toBe('ended')
  await button(dialog, 'Record return').click()
  await expect(button(dialog, 'Finish return')).toBeVisible()
  await button(dialog, 'Done').click()
  await page.waitForTimeout(650)
  await page.locator('.stop').click()
  await connections(page)
  await expect(dialog.getByText(/Return ready/)).toBeVisible()
  const download = page.waitForEvent('download')
  await button(dialog, 'Download WAV').click()
  const file = await download
  const wav = decodeWav(await readFile(await file.path()))
  const peaks = wav.channelData.map((samples) => samples.reduce((a, v) => Math.max(a, Math.abs(v)), 0))
  const states = await page.evaluate(async () => {
    wave.stop()
    const states = tracks.map((t) => t.readyState)
    await hardware.close()
    return states
  })
  expect(peaks).toHaveLength(2)
  expect(Math.min(...peaks)).toBeGreaterThan(0.1)
  expect(wav.frames).toBeGreaterThan(1200)
  expect(states).toEqual(['ended', 'ended'])
  await button(dialog, 'Add to Sample library').click()
  await expect(button(dialog, 'Record return')).toBeVisible()
  await button(dialog, 'Done').click()
  await page.getByTitle('Sample library', { exact: true }).click()
  await expect(button(page.locator('dialog'), 'Preview ' + file.suggestedFilename())).toBeEnabled()
})
