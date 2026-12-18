import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waveHeader } from '../src/engine-encoding.js'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { decodeWav } from '../src/platform/media.js'
import { importWave } from '../src/strudel/soundfonts.js'
import { prepareWavetable, resolveWavetable, wavetableVoice } from '../src/strudel/wavetable.js'

const hit = (index) => ({ index, assetId: 'cycle-' + index, frames: 32, channels: 1, sampleRate: 44100 })
test('static positions load only adjacent cycles and keep exact endpoints and variant selection', async () => {
  for (const [wt, indices] of [[0, [0]], [0.125, [0, 1]], [.5, [2]], [.9, [3, 4]], [1, [4]], [undefined, [3]]]) {
    const loaded = []
    const sample = await resolveWavetable(5, 3, { wt }, i => {
      loaded.push(i)
      return hit(i)
    })
    assert.deepEqual(loaded, indices)
    assert.equal(sample.wavetable, true)
    assert.equal(sample.index, wt == null ? 3 : Math.round(4 * wt))
  }
})

test('scans pin all cycles and refuse unsupported or corrupted table data', async () => {
  const loaded = []
  const sample = await resolveWavetable(4, 0, { wtattack: .5 }, i => {
    loaded.push(i)
    return hit(i)
  })
  assert.deepEqual(loaded, [0, 1, 2, 3])
  const mod = await resolveWavetable(4, 0, { lfo: { __ids: [0], 0: { control: 'wt' } } }, hit)
  assert.deepEqual(mod.cycles, sample.cycles)
  assert.throws(() => wavetableVoice({}, new Map(), sample, { value: {} }, 1), /AudioWorklet|missing/i)
  await assert.rejects(resolveWavetable(257, 0, { wtenv: 1 }, hit), /256/)
  await assert.rejects(resolveWavetable(2, 0, { wt: .5 }, i => ({ ...hit(i), frames: 999999 })), /cycle/)
  await assert.rejects(resolveWavetable(4, 0, { wt: NaN }, hit), /wavetable/i)
  await assert.rejects(resolveWavetable(4, 0, { wtrate: Infinity }, hit), /wtrate/)
  await assert.rejects(resolveWavetable(4, 0, { wtsync: 1, wtshape: '???' }, hit), /wtshape/)
  await assert.rejects(resolveWavetable(4, 0, { wtdepth: 1 }, i => ({ ...hit(i), frames: 32 + i })), /equal/)
})

test('a 256-cycle scan shares pins across 18 pitches, commits and offline restore', async () => {
  const samples = Int16Array.from({ length: 256 * 32 }, (_, i) => i)
  const file = new File([waveHeader(samples.length, 44100, 1), samples], 'A.wav')
  const { folder, handles } = await importWave(file, 'table', 32)
  const song = { id: 'scan', samplePacks: { version: 1, folders: [folder], sources: [], defaults: false } }
  const decode = bytes => {
    const { frames, channelData, sampleRate } = decodeWav(bytes)
    return { length: frames, numberOfChannels: 1, sampleRate, getChannelData: i => channelData[i] }
  }
  const host = createSampleHost({ decode })
  host.remember(handles)
  const stage = host.begin(song)
  await stage.setup()
  const pitch = { note: 'a4', wt: .5, wtrate: 1, wtdepth: 1 }
  const scan = (run, note) => run.resolveSample(folder.name, '', 0, { ...pitch, note })
  const sample = await scan(stage, 69)
  for (let note = 70; note <= 86; note++) {
    const hit = await scan(stage, note)
    assert.equal(hit.targetHz, 440 * 2 ** ((note - 69) / 12))
    assert.deepEqual(hit.cycles, sample.cycles)
  }
  assert.equal(sample.targetHz, 440)
  stage.commit()
  assert.equal(host.stats().hits, 256)
  const next = host.begin(song)
  await next.setup()
  await scan(next, 60)
  next.commit()
  assert.equal(host.stats().hits, 256)
  const { sampleLocks, bytes } = host.snapshot()
  assert.equal(bytes.size, 256)
  assert.equal(sampleLocks.hits.length, 256)
  assert.equal(sample.assetId, sample.cycles[128])
  // Restore a previous version's duplicate pitch-specific pins as well.
  sampleLocks.hits.push(...sampleLocks.hits.map(hit => ({ ...hit, targetHz: 880 })))
  const offline = createSampleHost({ decode })
  const restored = offline.begin({ ...song, sampleLocks }, { readAsset: id => bytes.get(id) })
  await restored.setup()
  assert.equal(restored.snapshot().sampleLocks.hits.length, 256)
  const replay = await scan(restored, 69)
  restored.commit()
  assert.equal(offline.stats().hits, 256)
  assert.equal(offline.snapshot().sampleLocks.hits.length, 256)
  assert.equal(replay.targetHz, 440)
  assert.deepEqual(replay.cycles, sample.cycles)
  assert.throws(() => wavetableVoice({}, restored.buffers, replay, { duration: 1 }), /AudioWorklet/)
})

test('worklet registration is shared by context and retries after failure', async () => {
  let calls = 0
  const audioWorklet = { async addModule() {
    if (++calls === 1) throw Error('offline')
  } }
  const ctx = { audioWorklet }
  await assert.rejects(prepareWavetable(ctx), /offline/)
  const pending = prepareWavetable(ctx)
  assert.equal(prepareWavetable(ctx), pending)
  await pending
  assert.equal(prepareWavetable(ctx), pending)
  await prepareWavetable({ audioWorklet })
  assert.equal(calls, 3)
  assert.equal(prepareWavetable({}), undefined)
})
