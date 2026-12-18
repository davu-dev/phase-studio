import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderSample } from '../src/resample/render.js'

const song = { mode: 'arrange', tracks: [{ id: 'one' }], patterns: [], clips: [] }
const range = { start: 0, end: 960 }

test('resampling rejects invalid sources, ranges and tails before compilation or permission requests', async () => {
  const sampleHost = { begin() { assert.fail('opened a sample host') } }
  for (const [overrides, message] of [
    [{ kind: 'mic' }, /source/],
    [{ kind: 'track', trackId: 'missing' }, /track/],
    [{ kind: 'pattern', patternId: 'missing' }, /pattern/],
    [{ range: { start: 0, end: .5 } }, /range/],
    [{ tailSeconds: -1 }, /tail/],
    [{ tailSeconds: 31 }, /tail/],
    [{ tailSeconds: NaN }, /tail/],
  ]) await assert.rejects(renderSample(song, { sampleHost, range, ...overrides }), message)
  const control = new AbortController()
  control.abort()
  await assert.rejects(renderSample(song, { sampleHost, range, signal: control.signal }), { name: 'AbortError' })
})
