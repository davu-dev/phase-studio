import { test, expect } from '@playwright/test'

// Listen to the actual rendered signal. A sine and its second harmonic as
// adjacent frames make it possible to tell which frame is sounding.
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const { createSynth, newPatch } = await import('/src/synth.js')
    const base = newPatch('Engine')
    const a = { ...base.oscA, level:1, position:0 }
    const patch = {
      ...base, oscA:a, oscB:{...a, enabled:false}, cutoff:20000, envAmount:0,
      attack:.002, decay:.002, sustain:1, release:.01, volume:1, delay:0,
      drive:0, reverb:0, width:0, lfoRate:1, lfoAmount:0,
    }
    const cycle = n => Array.from({ length:256 }, (_, i) => Math.sin(i * Math.PI * 2 * n / 256))
    const custom = { ...a, table:'Custom', frames:[cycle(1), cycle(2)] }
    function tone(buffer, hz, at=.1, channel=0) {
      const samples = buffer.channelData?.[channel] ?? buffer.getChannelData(channel)
      const rate = buffer.sampleRate
      const start = Math.round(rate * at)
      const size = Math.round(rate / 20)
      let real = 0, imag = 0
      for (let i = 0; i < size; i++) {
        const angle = 2 * Math.PI * i * hz / rate
        real += samples[start + i] * Math.cos(angle)
        imag += samples[start + i] * Math.sin(angle)
      }
      return Math.hypot(real, imag) * 2 / size
    }
    const render = async (oscA, params={}, event={}) => {
      const ctx = new OfflineAudioContext(2, 44100, 44100)
      const p = { ...patch, oscA, ...params }
      createSynth(ctx, ctx.destination, [p]).trigger({ s:p.slug, note:57, ...event }, 0, .9, .5)
      return ctx.startRendering()
    }
    window.lab = { a, patch, custom, cycle, render, tone, createSynth }
  })
})

test('C and D, stereo unison, FM, sync and oscillator shape motion are audible', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { a, render, tone } = window.lab
    const extra = await render({ ...a, enabled:false }, { oscC:a, oscD:{ ...a, octave:1 } })
    const stereo = await render({ ...a, voices:2, spread:100 }, { width:1 })
    const fm = await render({ ...a, fm:.8, ratio:2 })
    const fractional = await render({ ...a, fm:.8, ratio:1.5 })
    const code = await render(a, {}, { fmi:.8, fmh:2 })
    const sync = await render({ ...a, sync:3 })
    const shapes = []
    for (const motion of ['bend','skew','fold']) {
      const moving = await render({ ...a, motion, lfo:.85 })
      const harmonic = t => [1,2,3,4,5].map(n => tone(moving, n * 220, t))
      const start = harmonic(.475)
      shapes.push(Math.max(...harmonic(.225).map((v, i) => Math.abs(v - start[i]))))
    }
    const left = 220 * 2 ** (-1 / 12), right = 220 * 2 ** (1 / 12)
    return {
      extra:[tone(extra, 220), tone(extra, 440)], fm:[tone(fm, 660), tone(code, 660), tone(fractional, 550)],
      sync:[tone(sync, 660), tone(sync, 220)], shapes,
      stereo:[tone(stereo, left) / tone(stereo, right), tone(stereo, right, .1, 1) / tone(stereo, left, .1, 1)],
    }
  })
  for (const value of result.extra) expect(value).toBeGreaterThan(.15)
  for (const value of result.fm) expect(value).toBeGreaterThan(.02)
  expect(result.sync[0]).toBeGreaterThan(result.sync[1] * 4)
  for (const value of result.stereo) expect(value).toBeGreaterThan(2)
  for (const value of result.shapes) expect(value).toBeGreaterThan(.015)
})

test('custom frame scans follow Lab LFO, ADSR and Strudel controls through resampling', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { patch, custom, render, tone } = window.lab
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { renderSample } = await import('/src/resample/render.js')
    const { decodeWav } = await import('/src/platform/media.js')
    const song = createStrudelSet('Scan', [newFile('Keys', 'note("a3").s("engine").wt(0).wtrate(1).wtdepth(1)')])
    song.patches = [{ ...patch, oscA:{...custom, position:1} }]
    const resample = async () => decodeWav(await renderSample(song, { range:{start:0,end:1920} }))
    const free = await resample()
    song.bpm = 120
    song.patterns[0].source = 'note("a3").s("engine").wt(0).wtsync(2).wtdepth(1)'
    const synced = await resample()
    song.patterns[0].source = 'note("a3").s("engine").wt(.25)'
    const fixed = await resample()
    const lfo = await render({ ...custom, position:.5, lfo:.5 })
    const env = await render({ ...custom, env:1 }, { attack:.5 })
    const ratio = (audio, t) => tone(audio, 220, t) / tone(audio, 440, t)
    return {
      fixed:ratio(fixed, .1),
      moving:[free, synced, env].map(buffer => [ratio(buffer, .025), ratio(buffer, .475)]),
      lfo:[ratio(lfo, .725), ratio(lfo, .225)],
    }
  })
  expect(result.fixed).toBeCloseTo(3, 0)
  for (const [start, end] of [...result.moving, result.lfo]) {
    expect(start).toBeGreaterThan(3)
    expect(end).toBeLessThan(.25)
  }
})

test('held edits add or replace voices without rebuilding unchanged oscillators', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { patch, custom, tone, createSynth } = window.lab
    const ctx = new OfflineAudioContext(2, 44100, 44100)
    let nodes = 0
    const make = ctx.createOscillator.bind(ctx)
    ctx.createOscillator = () => { nodes++; return make() }
    const synth = createSynth(ctx, ctx.destination)
    const note = synth.trigger({ note:57 }, 0, .25, .5, patch)
    const next = { ...patch, oscA:{ ...custom, enabled:false },
      oscD:{ ...custom, position:1, voices:3, spread:0, lfo:-.001 } }
    note.update(next)
    const before = nodes
    note.update(structuredClone(next))
    note.update({ ...next, width:.4, cutoff:16000 })
    const after = nodes
    synth.stop(.5)
    const audio = await ctx.startRendering()
    return { before, after, first:tone(audio, 220), second:tone(audio, 440), tail:tone(audio, 440, .7) }
  })
  expect(result.before).toBe(result.after)
  expect(result.second).toBeGreaterThan(.15)
  expect(result.first).toBeLessThan(.015)
  expect(result.tail).toBeLessThan(.001)
})

test('Live Strudel and the Sound Lab keyboard start and release edited stacks', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { patch, custom } = window.lab
    const { previewNote, updatePreview, stopPreview } = await import('/src/synth.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { playSong, stop } = await import('/src/engine.js')
    const next = { ...patch, oscA:{...custom, enabled:false},
      oscD:{ ...custom, voices:3, spread:16, fm:.5, ratio:1.5, lfo:.5, position:.5 } }
    const song = createStrudelSet('Live stack', [newFile('Keys', 'note("a3").s("engine").fm(.5)')])
    song.patches = [next]
    const proto = OscillatorNode.prototype
    const { start, stop:halt } = proto
    const begun = [], stopped = new Set()
    proto.start = function (...args) {
      if (this.type === 'custom' && this.frequency.value > 10) begun.push(this)
      return start.apply(this, args)
    }
    proto.stop = function (...args) {
      stopped.add(this)
      return halt.apply(this, args)
    }
    try {
      await playSong(song)
      stop()
      const live = begun.splice(0).map(node => node.detune.value).sort((a,b) => a - b)
      const release = previewNote(patch, 57)
      const original = begun.length
      updatePreview(next)
      release()
      return { live, added:begun.length - original, stopped:begun.every(node => stopped.has(node)) }
    } finally {
      stop()
      stopPreview()
      proto.start = start
      proto.stop = halt
    }
  })
  expect(result.live).toEqual([-16,-16,0,0,16,16])
  expect(result.added).toBe(6)
  expect(result.stopped).toBe(true)
})
