import { test, expect } from '@playwright/test'

test('Csound WASM is audible and stopping it leaves the transport reusable', async ({ page }) => {
  await page.goto('/')
  const peaks = await page.evaluate(async () => {
    const engine = await import('/src/engine.js')
    const { newFile, createStrudelSet } = await import('/src/project.js')
    async function listen(code) {
      const song = createStrudelSet('Test', [newFile('test.strudel', code)])
      try {
        await engine.playSong(song)
        const tap = engine.getAnalyser()
        const buf = new Float32Array(tap.fftSize)
        const deadline = performance.now() + 2500
        while (performance.now() < deadline) {
          tap.getFloatTimeDomainData(buf)
          if (buf.some((x) => Math.abs(x) > 0.005)) return true
          await new Promise((r) => setTimeout(r, 20))
        }
        return false
      } finally {
        engine.stop()
      }
    }
    return [await listen("note('a4').fast(4).csound('organ')"), await listen("note('a4').s('sine')")]
  })
  expect(peaks).toEqual([true, true])
})
