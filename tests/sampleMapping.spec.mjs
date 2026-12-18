import { test, expect } from '@playwright/test'

test('live, arrangement, keyboard preview and offline seek choose the same recording', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderSample } = await import('/src/resample/render.js')
    const { createStrudelSet, newFile } = await import('/src/project.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const { encodeStereo } = await import('/src/engine-encoding.js')
    const { decodeWav, ingestWav } = await import('/src/platform/media.js')
    const { previewNote, stopPreview } = await import('/src/synth.js')
    const { playSong, stop } = await import('/src/engine.js')
    const song = createStrudelSet('Mapped', [newFile('Keys', 'note("a3 ~ ~ ~").s("keys").velocity(.4)')])
    const bytes = new Map(), reads = []
    const readAsset = id => { reads.push(id); return bytes.get(id) }
    for (const [name, frames, rate] of [['base', 4800, 48000], ['soft', 44100, 44100], ['hard', 9600, 48000]]) {
      const tone = Float32Array.from({ length:frames }, (_, i) => .4 * Math.sin(2 * Math.PI * i * 220 / rate))
      const blob = encodeStereo({ data:[tone], rate, format:'wav', normalize:false }, () => {})
      const row = await ingestWav(await blob.arrayBuffer(), name + '.wav')
      song.assets.push(row.asset)
      bytes.set(row.asset.id, row.bytes)
    }
    const [base, soft, hard] = song.assets
    const p = newInstrument(base, 'Keys', 'keys', 440, 's')
    p.keymap = [
      { assetId:soft.id, rootHz:220, low:57, high:60, minVelocity:1, maxVelocity:64 },
      { assetId:hard.id, rootHz:440, low:57, high:60, minVelocity:65, maxVelocity:127 },
    ]
    song.instruments.push(p)
    const pattern = song.patterns[0]
    const usesSoft = () => reads.length === 1 && reads[0] === soft.id
    const render = async () => {
      reads.length = 0
      const wave = await renderSample(song, { readAsset, range:{ start:960, end:1920 } })
      const signal = decodeWav(wave).channelData[0]
      return usesSoft() && signal.some(v => Math.abs(v) > .005)
    }
    const live = await render()
    reads.length = 0
    try { await playSong(song, { readAsset }) } finally { stop() }
    const running = usesSoft()
    song.mode = 'arrange'
    song.clips.push({ id:'clip', patternId:pattern.id, trackId:pattern.homeTrackId, start:0, offset:0, length:3840 })
    const arrange = await render()
    pattern.kind = 'notes'
    delete pattern.source
    pattern.phrase = { length:3840, events:[{ tick:0, duration:960, sound:'keys', midi:57, velocity:.4 }] }
    const visual = await render()

    // A preloaded main buffer must not mask a keymap zone in preview.
    const played = []
    const prototype = AudioBufferSourceNode.prototype
    const original = prototype.start
    prototype.start = function (...args) {
      if (this.buffer) played.push([this.buffer.length, this.playbackRate.value])
      return original.apply(this, args)
    }
    try {
      const preview = {
        ...p, readAsset, asset:base, assets:new Map(song.assets.map(a => [a.id, a])),
        buffer:new AudioBuffer({ numberOfChannels:1, length:4800, sampleRate:48000 }),
        notify: message => { throw Error(message) },
      }
      for (const [midi, velocity] of [[57, .3], [57, .9], [69, 1]]) {
        const count = played.length
        const release = previewNote(preview, midi, velocity)
        for (let i = 0; i < 100 && count === played.length; i++) await new Promise(done => setTimeout(done, 10))
        release()
      }
    } finally { prototype.start = original; stopPreview() }
    return { live, running, arrange, visual, played }
  })
  expect(result).toEqual({
    live:true, running:true, arrange:true, visual:true, played:[[44100, 1], [9600, .5], [4800, 1]],
  })
})

test('pad gain, pan and lowpass are independent audio effects and leave the source unchanged', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { sampleVoice } = await import('/src/sampler/voice.js')
    const { newInstrument } = await import('/src/sampler/instrument.js')
    const rate = 44100
    const source = new AudioBuffer({ numberOfChannels:1, length:4410, sampleRate:rate })
    const samples = source.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(2 * Math.PI * i * 4000 / rate)
    const before = samples.slice()
    async function render(gain, pan, lowpass) {
      const context = new OfflineAudioContext(2, samples.length, rate)
      const p = newInstrument({ id:'src', frames:samples.length, sampleRate:rate }, 'Pad', 'pad', 220, 'id')
      p.padFx = { semitones:0, reverse:false, gain, pan, lowpass }
      const voice = sampleVoice(context, source, p, { start:0, value:{s:'pad'} })
      voice.output.connect(context.destination)
      const result = await context.startRendering()
      return [0, 1].map(c => result.getChannelData(c).slice(1000, 3000)
        .reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0))
    }
    const full = await render(1, -1, 20000)
    const half = await render(.5, 1, 20000)
    const dark = await render(1, -1, 150)
    return { full, half, dark, unchanged:before.every((sample, i) => sample === samples[i]) }
  })
  expect(result.unchanged).toBe(true)
  expect(result.full[0]).toBeGreaterThan(.9)
  expect(result.full[1]).toBeLessThan(.001)
  expect(result.half[0]).toBeLessThan(.001)
  expect(result.half[1] / result.full[0]).toBeCloseTo(.5, 3)
  expect(result.dark[0]).toBeLessThan(.01)
})
