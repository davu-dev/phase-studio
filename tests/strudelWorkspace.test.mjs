import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeStereo } from '../src/engine-encoding.js'
import { sharedCode, readSharedCode, saveClip, readClips, renderOptions } from '../src/strudel/workspace.js'

test('share only the current source, keep imported content inert and reject damaged links', () => {
  const file = {
    code: '// café 音\nthrow Error("do not run")',
    name: 'private.strudel',
    local: '/Users/private',
    inputs: { secret: 1 },
  }
  const url = sharedCode('https://example.org/studio/?token=foo#old', file)
  assert.equal(new URL(url).search, '')
  assert.equal(readSharedCode(new URL(url).hash), file.code)
  assert.doesNotMatch(url, /private|secret|token|old/)
  assert.throws(() => readSharedCode('#phase=%ZZ'))
  assert.equal(readSharedCode('#help'), null)
  assert.throws(() => sharedCode('https://example.org', { code: 'a'.repeat(50000) }))
})

test('a collection roundtrip retains source, title and group, no runtime state', () => {
  const clips = saveClip([], { title: ' Rain ', group: 'Samples', code: 's("rain")', private: 42 })
  const stored = readClips(JSON.stringify(clips))
  assert.deepEqual(stored, [{ title: 'Rain', group: 'Samples', code: 's("rain")' }])
  assert.throws(() => readClips('[{"code":null}]'))
})

test('orbit-pair WAV uses one peak scale and the requested sample clock', async () => {
  const data = [1, 0, 0.5, -0.5].map((x) => Float32Array.of(x, 0))
  const wav = encodeStereo({ data, rate: 48000, format: 'wav' })
  const bytes = new DataView(await wav.arrayBuffer())
  assert.equal(bytes.getUint16(22, true), 4)
  assert.equal(bytes.getUint32(24, true), 48000)
  assert.equal(bytes.getUint32(28, true), 384000)
  assert.equal(bytes.getUint32(40, true), 16)
  assert.equal(bytes.getInt16(46, true), 0)
  assert.equal(bytes.getInt16(48, true), -bytes.getInt16(50, true))
  assert.ok(bytes.getInt16(48, true) > 14000)
  assert.throws(() => encodeStereo({ data, rate: 48000, format: 'mp3' }))
  assert.throws(() => renderOptions({ format: 'mp3', channels: 4 }, 2))
  assert.throws(() => renderOptions({ channels: 8, rate: 96000 }, 600))
  assert.equal(renderOptions({ rate: 48000, channels: 1 }, 1.25).frames, 60000)
})
