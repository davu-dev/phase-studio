import { expect, test } from '@playwright/test'

test('armed OSC and MQTT receive committed packets, JSON input is live only', async ({ page }) => {
  const packets = [],
    mqtt = []
  let disconnected = false
  await page.routeWebSocket('ws://localhost:8080/', (socket) => {
    socket.onMessage((text) => packets.push(JSON.parse(text)))
  })
  await page.routeWebSocket('ws://localhost:9001/mqtt', (socket) => {
    socket.onMessage((bytes) => {
      if (bytes[0] === 16) socket.send(Buffer.from([32, 2, 0, 0]))
      if (bytes[0] === 224) disconnected = true
      if (bytes[0] === 48) mqtt.push(bytes.toString('utf8'))
    })
  })
  await page.routeWebSocket('ws://localhost:9000/', (socket) => socket.send('{"level":0.75}'))
  await page.goto('/')
  await page.evaluate(async () => {
    const { devices } = await import('/src/platform/devices.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    window.engine = await import('/src/engine.js')
    window.devices = devices
    await devices.open('osc', 'ws://localhost:8080', 57120)
    await devices.open('mqtt', 'ws://localhost:9001/mqtt', 'music')
    await devices.open('socket', 'ws://localhost:9000')
    window.song = createStrudelSet('Bridge', [
      newFile(
        'test.strudel',
        `$: s("bd").osc()
$: note("d4").mqtt(undefined,undefined,'music')
$: note("a4").s("sine").gain(websocket('ws://localhost:9000').fmap(x=>x.level ?? 0))`,
      ),
    ])
  })
  expect(await page.evaluate(() => devices.snapshot().message)).toBe('')
  await expect.poll(() => page.evaluate(() => devices.inputs()?.['_devices'].socket?.level)).toBe(0.75)
  await page.evaluate(async () => {
    await engine.playSong(song)
  })
  await expect.poll(() => packets[0]?.address).toBe('/dirt/play')
  expect(packets[0].args).toContain('bd')
  await expect.poll(() => mqtt[0]).toContain('music')
  await expect
    .poll(() => page.evaluate(() => engine.getActiveEvents().find((e) => e.value.note === 'a4')?.value.gain))
    .toBe(0.75)
  await page.evaluate(() => {
    engine.stop()
    devices.disconnect()
  })
  await expect.poll(() => disconnected).toBe(true)
  expect(await page.evaluate(() => devices.inputs())).toBe(undefined)
})

test('microphone analysis needs an explicit grant and stops the media track', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { createDevices } = await import('/src/platform/devices.js')
    const context = new AudioContext()
    await context.resume()
    const destination = context.createMediaStreamDestination()
    const wave = context.createOscillator()
    wave.connect(destination)
    wave.start()
    let grants = 0
    const broker = createDevices({
      navigator: {
        mediaDevices: {
          getUserMedia: async () => {
            grants++
            return destination.stream
          },
        },
      },
    })
    const initial = grants
    await broker.open('micLevel')
    const end = performance.now() + 3000
    while (performance.now() < end && !broker.inputs()?._devices?.micLevel) await new Promise((r) => setTimeout(r, 25))
    const level = broker.inputs()?._devices?.micLevel
    broker.stop()
    wave.stop()
    await context.close()
    return { initial, grants, level, state: destination.stream.getAudioTracks()[0].readyState }
  })
  expect(result).toMatchObject({ initial: 0, grants: 1, state: 'ended' })
  expect(result.level).toBeGreaterThan(0)
})
