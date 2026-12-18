import { test, expect } from '@playwright/test'

test('a live WAV records the actual performance before monitor gain and ends on Stop', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const song = createStrudelSet('Print', [
      newFile(
        'song.strudel',
        'setcpm(48)\nlead:note("a4 e4 c4 a3").s("sin").gain(slider(0.2)).punchcard()\nbeat:s("bd*4").orbit(1)',
      ),
    ])
    engine.setVolume(0)
    try {
      await engine.playSong(song)
      const recording = await engine.recordMix()
      await new Promise((r) => setTimeout(r, 700))
      engine.stop()
      const blob = await recording.result
      const bytes = new DataView(await blob.arrayBuffer())
      const rate = bytes.getUint32(24, true)
      const samples = new Int16Array(bytes.buffer, 44)
      return {
        seconds: samples.length / (rate * 2),
        audible: samples.some((x) => x > 1000),
        size: bytes.getUint32(40, true) === blob.size - 44,
      }
    } finally {
      engine.stop()
    }
  })
  expect(result).toMatchObject({ audible: true, size: true })
  expect(result.seconds).toBeGreaterThan(0.2)
  expect(result.seconds).toBeLessThan(2)
})
