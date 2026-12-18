import { test, expect } from '@playwright/test'

test('grant MIDI, choose ports and release held notes without sending on export', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Projects').waitFor()
  await page.evaluate(async () => {
    const { newFile, createStrudelSet } = await import('/src/project.js')
    window.engine = await import('/src/engine.js')
    window.song = createStrudelSet('External', [
      newFile(
        'clock.strudel',
        `const knob=await midin()
$: note("c4").midichan(3).midi()
$: note("a2").s("sine").gain(.1)
$: note("a4").fast(8).gain(knob(9)).s("sine")`,
      ),
    ])
    window.sent = []
    window.requests = 0
    window.keyboard = { name: 'Keyboard', id: 'kb' }
    const output = { name: 'Synth', id: 'out', send: (bytes) => sent.push(bytes), clear: () => sent.push('clear') }
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: async () => {
        requests++
        return { inputs: new Map([['kb', keyboard]]), outputs: new Map([['out', output]]) }
      },
    })
  })
  await page.getByTitle('Projects').click()
  await page.locator('.popover').getByRole('button', { name: 'Connections', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Connections' })).toBeVisible()
  expect(await page.evaluate(() => requests)).toEqual(0)
  await page.getByRole('button', { name: 'Enable MIDI' }).click()
  await page.getByLabel('MIDI input').selectOption('kb')
  await page.getByLabel('MIDI output').selectOption('out')
  await page.getByLabel(/Send MIDI clock/).check()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.evaluate(async () => {
    keyboard.onmidimessage({ data: [176, 9, 64] })
    await engine.renderSong(song, { range: { start: 0, end: 960 } })
  })
  expect(await page.evaluate(() => sent)).toEqual([])
  await page.evaluate(async () => {
    await engine.playSong(song)
  })
  await expect
    .poll(() => page.evaluate(() => engine.getActiveEvents().find((e) => e.value.note === 'a4')?.value.gain))
    .toBe(64 / 127)
  const messages = await page.evaluate(() => {
    engine.stop()
    return sent
  })
  expect(messages).toContainEqual([146, 60, 114])
  expect(messages).toContainEqual([248])
  expect(messages).toContainEqual([250])
  expect(messages).toContainEqual([252])
  expect(messages).toContain('clear')
  expect(messages.slice(messages.indexOf('clear'))).toContainEqual([130, 60, 0])
})
