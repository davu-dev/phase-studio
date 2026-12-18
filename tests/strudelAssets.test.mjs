import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as packs from '../src/strudel/soundfonts.js'
import { sampleEntries, checkPacks, selectSample } from '../src/strudel/sampleRegistry.js'
import { createSampleHost } from '../src/platform/sampleSources.js'
import { waveHeader } from '../src/engine-encoding.js'
import { decodeWav } from '../src/platform/media.js'
import { planSample } from '../src/strudel/samplePlayback.js'

function bank() {
  function chunk(id, ...parts) {
    const data = Buffer.concat(parts),
      tag = Buffer.alloc(8)
    tag.write(id)
    tag.writeUInt32LE(data.length, 4)
    return Buffer.concat([tag, data])
  }
  function records(stride, rows) {
    const bytes = Buffer.alloc(stride * rows.length)
    rows.forEach((row, i) =>
      Object.entries(row).forEach(([pos, v]) => {
        if (typeof v === 'string') bytes.write(v, i * stride + Number(pos))
        else bytes.writeUInt16LE(v, i * stride + Number(pos))
      }),
    )
    return bytes
  }
  const pcm = Buffer.from(new Int16Array(8500).fill(8192).buffer)
  return new File(
    [
      chunk(
        'RIFF',
        Buffer.from('sfbk'),
        chunk('LIST', Buffer.from('sdta'), chunk('smpl', pcm)),
        chunk(
          'LIST',
          Buffer.from('pdta'),
          chunk(
            'phdr',
            records(38, [
              { 0: 'Bells', 20: 10 },
              { 0: 'Strings', 20: 40, 24: 1 },
              { 0: 'EOP', 24: 2 },
            ]),
          ),
          chunk('pbag', records(4, [{}, { 0: 1 }, { 0: 2 }])),
          chunk('pgen', records(4, [{ 0: 41 }, { 0: 41, 2: 1 }, {}])),
          chunk('inst', records(22, [{ 0: 'Bell' }, { 0: 'Strings', 20: 1 }, { 0: 'EOI', 20: 2 }])),
          chunk('ibag', records(4, [{}, { 0: 1 }, { 0: 4 }])),
          chunk('igen', records(4, [{ 0: 53 }, { 0: 43, 2: 84 * 256 + 36 }, { 0: 54, 2: 1 }, { 0: 53 }, {}])),
          chunk(
            'shdr',
            records(46, [
              { 0: 'A4', 20: 100, 24: 8100, 28: 900, 32: 7300, 36: 8000, 40: 69, 44: 1 },
              { 0: 'EOS' },
            ]),
          ),
        ),
      ),
    ],
    'Patch.sf2',
  )
}
test('SF2 selects the requested preset and preserves its PCM, pitch span and loop', async () => {
  const file = bank()
  const choices = await packs.fontPrograms(file)
  assert.deepEqual(
    choices.map((x) => x.name),
    ['Bells', 'Strings'],
  )
  const { folder, handles } = await packs.importSoundfont(file, undefined, 1)
  assert.equal(folder.name, 'gm_violin')
  checkPacks({ version: 1, defaults: false, folders: [folder], sources: [] })
  const [entry] = sampleEntries(folder.map, (x) => x)
  const hit = selectSample(entry, folder.name, '', 0, 69)
  assert.equal(hit.rootHz, 440)
  assert.throws(() => selectSample(entry, folder.name, '', 0, 93))
  assert.deepEqual(entry.zones[0].soundfont, { low: 36, high: 84, root: 69, start: 0.1, end: 0.9 })
  const decoded = decodeWav(await handles.get(hit.url).arrayBuffer())
  assert.equal(decoded.frames, 8000)
  assert.equal(decoded.channelData[0][0], 0.25)
  await assert.rejects(packs.importSoundfont(file, undefined, 2))
  await assert.rejects(packs.importSoundfont(new File([file.slice(0, 100)], 'short.sf2')))
})
test('a local wavetable maps different cycles to position and sustains a tuned note', async () => {
  const file = new File(
    [waveHeader(512, 44100, 1), new Int16Array(256).fill(4096), new Int16Array(256).fill(-8192)],
    'Coast.wav',
  )
  const { folder, handles } = await packs.importWave(file, 'table', 256)
  assert.equal(folder.name, 'wt_coast')
  const host = createSampleHost({
    decode: (raw) => {
      const wav = decodeWav(raw)
      return {
        getChannelData: (i) => wav.channelData[i],
        numberOfChannels: 1,
        length: wav.frames,
        sampleRate: wav.sampleRate,
      }
    },
  })
  host.remember(handles)
  const stage = host.begin({
    id: 'wave',
    samplePacks: { version: 1, folders: [folder], defaults: false, sources: [] },
  })
  await stage.setup()
  for (const [wt, amplitude] of [
    [0, 0.125],
    [1, -0.25],
  ]) {
    const hit = await stage.resolveSample('wt_coast', '', 0, { wt, note: 'a4' })
    assert.equal(stage.buffers.get(hit.digest).getChannelData(0)[0], amplitude)
    const p = planSample({ sample: hit, value: { wt }, duration: 0.5 })
    assert.ok(p.loop)
    assert.equal(p.length, 0.5)
    assert.ok(Math.abs((p.rate * 44100) / 256 - 440) < 0.001)
  }
  await assert.rejects(packs.importWave(file, 'table', 2048))
})
test('online GM presets require explicit origin permission and read data only', async () => {
  const file = JSON.stringify({
    zones: [
      { midi: 0, keyRangeLow: 0, keyRangeHigh: 127, originalPitch: 6000, sampleRate: 8000, sample: 'AQA=' },
    ],
  })
  const host = createSampleHost({
    ask: () => true,
    fetch: () => new Response(file, { headers: { 'content-type': 'application/javascript' } }),
  })
  const result = await host.begin({ id: 'p' }).downloadFont(0)
  assert.equal((await packs.importSoundfont(result)).folder.name, 'gm_piano')
  await assert.rejects(
    createSampleHost({ ask: () => false })
      .begin({ id: 'x' })
      .downloadFont(0),
    /denied/,
  )
  await assert.rejects(host.begin({ id: 'p' }).downloadFont(-1))
})
test('downloaded GM audio retains its origin and needs redistribution review', async () => {
  const { mapEntries } = await import('../src/strudel/sampleMaps.js')
  const map = {
    gm_piano: { c4: 'folder:abc/0' },
    _soundfont: {
      download: 0,
      digest: '1'.repeat(64),
      zones: { c4: { low: 0, high: 127, root: 60, start: 0, end: 0 } },
    },
  }
  const [entry] = mapEntries({ sourceId: 'folder:abc', map }, '', { name: 'gm_piano' })
  assert.equal(entry.license, 'Redistribution unverified')
  assert.match(entry.attribution, /felixroos.github.io.*JCLive/)
})
