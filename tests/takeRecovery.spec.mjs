import { expect, test } from '@playwright/test'

test('recover saved audio after a reload, report missing chunks and keep other projects isolated', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const { appendChunk } = await import('/src/record/drafts.js')
    const meta = {
      id: 'draft', name: 'Vocal.wav', projectId: 'song', trackId: 'vox', bpm: 120,
      channels: 1, sampleRate: 48000, start: 3840, offsetFrames: 137, frames: 48000,
    }
    const first = { frame: 0, pcm: new Int16Array(48000).fill(8192) }
    await appendChunk(meta, first)
    await appendChunk({ ...meta, frames: 96100 }, { frame: 96000, pcm: new Int16Array(100).fill(-16384) })
    await appendChunk({ ...meta, id: 'other', projectId: 'other song' }, first)
  })
  await page.reload()
  const recovered = await page.evaluate(async () => {
    const { listDrafts, recoverTake, discardTake } = await import('/src/record/takes.js')
    const { decodeWav } = await import('/src/platform/media.js')
    const rows = await listDrafts('song')
    const take = await recoverTake(rows[0].id)
    const [signal] = decodeWav(take.bytes).channelData
    const pending = await listDrafts('song')
    await discardTake(take.id)
    return {
      ids: rows.map(row => row.id), pending: pending.length, frames: take.asset.frames,
      offset: take.offsetFrames, start: take.start, samples: [signal[0], signal[48000], signal[96000]],
      warnings: take.warnings, discarded: (await listDrafts('song')).length,
      other: (await listDrafts('other song')).length,
    }
  })
  expect(recovered).toMatchObject({
    ids: ['draft'], pending: 1, frames: 96100, offset: 137, start: 3840,
    samples: [.25, 0, -.5], discarded: 0, other: 1,
  })
  expect(recovered.warnings[0]).toContain('48000 missing frames')
})

test('two isolated channels use the same frame clock and cancelled overdubs leave no draft', async ({ page }) => {
  await page.goto('/')
  const audio = await page.evaluate(async () => {
    const { armInput } = await import('/src/platform/input.js')
    const { beginTake, listDrafts, discardTake } = await import('/src/record/takes.js')
    const { decodeWav } = await import('/src/platform/media.js')
    const input = await armInput('mix', 2)
    const ctx = input.context
    const bus = ctx.createChannelMerger(2)
    const voices = [.25, -.5].map((value, index) => {
      const voice = ctx.createConstantSource()
      voice.offset.value = value
      voice.connect(bus, 0, index)
      voice.start()
      return voice
    })
    input.connectSource(bus)
    const options = { projectId: 'song', tick: 3840, bpm: 120, origin: ctx.currentTime + .15 }
    const tracks = [0, 1].map(channel => beginTake(input, { ...options, trackId: 'line' + channel, channel }))
    const cancelled = beginTake(input, { ...options, trackId: 'discard' })
    const end = options.origin + .25
    const takes = await Promise.all(tracks.map(t => t.finish(end)))
    await cancelled.cancel()
    input.close()
    voices.forEach(voice => voice.stop())
    const rows = await listDrafts('song')
    const levels = takes.map(t => decodeWav(t.bytes).channelData[0][100])
    await Promise.all(takes.map(t => discardTake(t.id)))
    return {
      ids: rows.map(r => r.trackId).sort(), levels,
      lengths: takes.map(t => t.asset.frames), expected: ctx.sampleRate / 4,
    }
  })
  expect(audio.ids).toEqual(['line0', 'line1'])
  expect(audio.lengths).toEqual([audio.expected, audio.expected])
  expect(audio.levels).toEqual([.25, -.5])
})

test('storage exhaustion preserves committed seconds and keeps the last block in the current take', async ({ page }) => {
  await page.goto('/')
  const saved = await page.evaluate(async () => {
    const { armInput } = await import('/src/platform/input.js')
    const { beginTake, recoverTake } = await import('/src/record/takes.js')
    const input = await armInput('mix', 1)
    const ctx = input.context
    const source = ctx.createOscillator()
    source.start()
    input.connectSource(source)
    const put = IDBObjectStore.prototype.put
    let chunks = 0
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'chunks' && ++chunks === 2) throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
    const origin = ctx.currentTime + .1
    const messages = []
    try {
      const writer = beginTake(input, {
        projectId: 'song', trackId: 'lead', tick: 0, bpm: 120, origin, onLimit: msg => messages.push(msg),
      })
      const take = await writer.finish(origin + 1.25)
      const backup = await recoverTake(take.id)
      return { saved: backup.asset.frames, total: take.asset.frames, rate: ctx.sampleRate, messages }
    } finally {
      IDBObjectStore.prototype.put = put
      source.stop()
      input.close()
    }
  })
  expect(saved.saved).toBe(saved.rate)
  expect(saved.total).toBe(saved.rate * 1.25)
  expect(saved.messages[0]).toContain('Free storage')
})
