import { test, expect } from '@playwright/test'

// Check the samples after native Web Audio processing. In particular a change
// in the UI or successful compilation does not prove that a route is wired.
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const { createSynth, newPatch } = await import('/src/synth.js')
    const model = await import('/src/workshop/model.js')
    const { layer } = await import('/src/workshop/layers.js')
    const { sampleVoice } = await import('/src/sampler/voice.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const { rack } = await import('/src/workshop/rack.js')
    const rate = 44100
    const context = () => new OfflineAudioContext(2, rate, rate)
    const rms = (wave, from = 0.08, to = 0.38) => {
      const data = wave.slice(Math.floor(rate * from), Math.floor(rate * to))
      return Math.sqrt(data.reduce((n, v) => n + v * v, 0) / data.length)
    }
    const render = async (design, event = {}, sample = false) => {
      const ctx = context()
      const p = { ...newPatch('Beacon'), design, delay: 0, reverb: 0, attack: 0.002, sustain: 1, release: 0.02 }
      const value = { note: 57, s: p.slug, ...event }
      if (sample) {
        const audio = ctx.createBuffer(1, rate, rate)
        audio
          .getChannelData(0)
          .set(Float32Array.from({ length: rate }, (_, i) => Math.sin((i * 2 * Math.PI * 220) / rate) * 0.3))
        const instrument = newInstrument({ id: 'a', frames: rate, sampleRate: rate }, p.name, p.slug, 220, 'b')
        sampleVoice(ctx, audio, { ...instrument, design }, { value, start: 0, duration: 0.5 }).output.connect(
          ctx.destination,
        )
      } else {
        createSynth(ctx, ctx.destination, [p]).trigger(value, 0, 0.5, 0.5)
      }
      const out = await ctx.startRendering()
      return [out.getChannelData(0), out.getChannelData(1)]
    }
    window.workshop = { ...model, layer, context, rms, render, rate, rack }
  })
})

test('each effect changes the signal and frequency shift moves the spectral peak', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { effects, effect, rack, context, rms, rate } = window.workshop
    const values = {}
    async function process(items) {
      const ctx = context(),
        source = ctx.createOscillator(),
        sources = [source]
      source.frequency.value = 1200
      const input = ctx.createGain()
      input.gain.value = 0.32
      source.connect(input)
      rack(ctx, input, items, s => {
        sources.push(s)
        return s
      }).connect(ctx.destination)
      for (const v of sources) {
        v.start(0)
        v.stop(0.8)
      }
      return (await ctx.startRendering()).getChannelData(0)
    }
    const dry = await process([])
    for (const key of Object.keys(effects)) {
      const a = await process([effect(key, 1)])
      values[key] = [rms(a), rms(a.map((v, i) => v - dry[i]))]
      if (key === 'shift') {
        const energy = hz => {
          let r = 0,
            j = 0
          for (let i = 0; i < rate / 4; i++) {
            const x = (i * 2 * Math.PI * hz) / rate
            r += a[8000 + i] * Math.cos(x)
            j += a[8000 + i] * Math.sin(x)
          }
          return Math.hypot(r, j)
        }
        values.sideband = energy(1264) / Math.max(energy(1136), energy(1200))
      }
    }
    return values
  })
  expect(results.sideband).toBeGreaterThan(4)
  delete results.sideband
  for (const [name, [wet, difference]] of Object.entries(results)) {
    expect(wet, name).toBeGreaterThan(0.0001)
    expect(difference, name).toBeGreaterThan(0.0001)
  }
})

test('macros and step sources modulate both sampler and synth voices', async ({ page }) => {
  const output = await page.evaluate(async () => {
    const { render, newDesign, rms, effect } = window.workshop
    const result = []
    for (const sample of [false, true]) {
      const d = newDesign()
      d.routes = [{ source: 'm0', target: 'level', amount: -1 }]
      const [on] = await render(d, { macro1: 0 }, sample)
      const [off] = await render(d, { labMacro: 'color', labValue: 1 }, sample)
      d.routes = [{ source: 'steps', target: 'pan', amount: 1 }]
      d.steps = [1, 0, 1, 0, 1, 0, 1, 0]
      const [left, right] = await render(d, {}, sample)
      d.rack = [{ ...effect('lowpass', 1), frequency: 40 }]
      d.routes = [{ source: 'm1', target: '1.frequency', amount: 1 }]
      const [closed] = await render(d, {}, sample)
      const [open] = await render(d, { macro2: 1 }, sample)
      result.push({
        on: rms(on),
        off: rms(off),
        left: rms(left, 0.04, 0.19),
        right: rms(right, 0.04, 0.19),
        center: rms(left, 0.28, 0.42),
        open: rms(open),
        closed: rms(closed),
      })
    }
    return result
  })
  for (const item of output) {
    expect(item.on).toBeGreaterThan(0.005)
    expect(item.off).toBeLessThan(0.0001)
    expect(item.left).toBeLessThan(item.right * 0.1)
    expect(item.center).toBeGreaterThan(0.005)
    expect(item.open).toBeGreaterThan(item.closed * 4)
  }
})

test('hybrid layer range gates, XY positions, and per-layer effects reach the rendered output', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { layer, render, newDesign, rms, engine, effect } = window.workshop
    const d = newDesign()
    d.layers = [layer('Left', { engine: engine('additive') }), layer('Right', { engine: engine('physical') })]
    d.layers[0].pan = -1
    d.layers[1].pan = 1
    d.layers[1].min = 80
    const pair = async e => (await render(d, e)).map(a => rms(a))
    const left = await pair({ labX: 0 }),
      right = await pair({ labX: 1 }),
      quiet = await pair({ labX: 1, velocity: 0.2 })
    d.layers[0].rack = [{ ...effect('lowpass', 1), frequency: 40 }]
    const filtered = await pair({ labX: 0 })
    d.layers[0].low = 58
    d.routes = [{ source: 'm0', target: 'layer0', amount: 1 }]
    const outOfRange = await pair({ labX: 0, macro1: 1 })
    return { left, right, quiet, filtered, outOfRange }
  })
  expect(result.left[0]).toBeGreaterThan(0.005)
  expect(result.left[1]).toBeLessThan(0.0001)
  expect(result.right[1]).toBeGreaterThan(0.001)
  expect(result.right[0]).toBeLessThan(0.0001)
  expect(Math.max(...result.quiet, ...result.outOfRange)).toBeLessThan(0.0001)
  expect(result.filtered[0]).toBeLessThan(result.left[0] / 4)
})
