import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { decodeWav } from '../src/platform/media.js'
import { createDevices } from '../src/platform/devices.js'
import { assembleTake } from '../src/record/takes.js'

// Run the actual worklet with the audio clock advanced in render quanta.
function recorder(options, sampleRate = 48000) {
  const blocks = []
  let processor
  const env = vm.createContext({
    sampleRate, Int16Array,
    registerProcessor(name, Class) {
      assert.equal(name, 'phase-capture')
      processor = new Class({ processorOptions: options })
    },
    AudioWorkletProcessor: class { port = { postMessage: msg => blocks.push(msg) } },
  })
  vm.runInContext(readFileSync(new URL('../src/record/capture.worklet.js', import.meta.url), 'utf8'), env)
  return {
    blocks,
    process(frame, ...channels) {
      env.currentFrame = frame
      return processor.process([channels], [[new Float32Array(128)]])
    },
    stop(endFrame) { processor.port.onmessage({ data: { endFrame } }) },
  }
}

const meta = { start: 3840, sampleRate: 48000, name: 'Take.wav', channels: 1, offsetFrames: 0 }
test('count-in stays out of the take and a downbeat between worklet blocks is saved at frame zero', async () => {
  const capture = recorder({ startFrame: 175, channels: 1, limit: 48000 })
  const input = new Float32Array(128)
  input[0] = -1
  capture.process(0, input)
  input[47] = 1
  capture.process(128, input)
  capture.stop(271)
  capture.process(256, new Float32Array(128))
  const end = capture.blocks.pop()
  assert.ok(end.done)
  const take = await assembleTake({ ...meta, frames: 96 }, capture.blocks)
  const wav = decodeWav(take.bytes)
  assert.equal(take.start, 3840)
  assert.equal(wav.sampleRate, 48000)
  assert.equal(wav.frames, 96)
  assert.ok(wav.channelData[0][0] > .99)
  assert.equal(wav.channelData[0][1], 0)
  assert.deepEqual(take.warnings, [])
})

test('one-second checkpoints preserve individual line inputs and stop at the frame limit', async () => {
  const left = new Float32Array(128).fill(.5), right = new Float32Array(128).fill(-.75)
  for (const channel of [undefined, 0, 1]) {
    const channels = channel === undefined ? 2 : 1
    const capture = recorder({ startFrame: 0, channels, channel, limit: 48017 })
    for (let i = 0; i < 48000; i += 128) assert.ok(capture.process(i, left, right))
    assert.equal(capture.blocks.length, 1)
    assert.equal(capture.blocks[0].pcm.length, channels * 48000)
    assert.equal(capture.process(48000, left, right), false)
    assert.equal(capture.blocks.pop().limit, true)
    assert.equal(capture.blocks[1].frame, 48000)
    assert.equal(capture.blocks[1].pcm.length, channels * 17)
    const take = await assembleTake({ ...meta, frames: 48017, channels, offsetFrames: 128 }, capture.blocks)
    assert.equal(take.offsetFrames, 128)
    const wav = decodeWav(take.bytes)
    assert.equal(wav.frames, 48017)
    const expected = channel === undefined ? [.5, -.75] : [channel ? -.75 : .5]
    assert.deepEqual(wav.channelData.map(signal => signal[0]), expected)
    assert.deepEqual(wav.channelData.map(signal => signal.at(-1)), expected)
  }
})

test('a fractional device rate still captures whole stereo frames across checkpoints', async () => {
  const sampleRate = 47999.75
  const capture = recorder({ startFrame: 0, channels: 2, limit: 48001 }, sampleRate)
  const left = new Float32Array(128).fill(.5), right = new Float32Array(128).fill(-.5)
  for (let i = 0; i <= 48000; i += 128) capture.process(i, left, right)
  capture.blocks.pop()
  const take = await assembleTake({ ...meta, sampleRate, channels: 2, frames: 48001 }, capture.blocks)
  const wav = decodeWav(take.bytes)
  assert.equal(wav.sampleRate, 48000)
  assert.equal(take.sampleRate, wav.sampleRate)
  assert.equal(wav.frames, 48001)
  assert.deepEqual(wav.channelData.map(signal => signal.at(-1)), [.5, -.5])
  assert.deepEqual(take.warnings, [])
})

test('a repeated render block cannot rewind a checkpoint or shift the next samples', async () => {
  const left = new Float32Array(128).fill(.25), right = new Float32Array(128).fill(-.5)
  for (const channels of [1, 2]) {
    const capture = recorder({ startFrame: 0, channels, limit: 96000 })
    for (let i = 0; i < 48000; i += 128) capture.process(i, left, right)
    capture.process(47872, right, left) // entirely covered by the first second
    capture.stop(48003)
    const next = new Float32Array([0, .5, .75, -.25])
    assert.equal(capture.process(47999, next, left), false)
    const done = capture.blocks.pop()
    assert.deepEqual(capture.blocks.map(b => [b.frame, b.pcm.length / channels]), [[0, 48000], [48000, 3]])
    assert.equal(done.overlapFrames, 129)
    const take = await assembleTake({ ...meta, channels, frames: 48003 }, capture.blocks)
    const [l, r] = decodeWav(take.bytes).channelData
    assert.deepEqual([...l.slice(-4)], [.25, .5, .75, -.25])
    if (channels === 2) assert.deepEqual([...r.slice(-4)], [-.5, .25, .25, .25])
  }
})

test('saving keeps the first audio in an overlap and only appends the uncovered stereo tail', async () => {
  const blocks = [
    { frame: 0, pcm: new Int16Array([1, -1, 2, -2, 3, -3]) },
    { frame: 1, pcm: new Int16Array([9, -9]) },
    { frame: 2, pcm: new Int16Array([0, 0, 9, -9, 4, -4]).subarray(2) },
    { frame: 5, pcm: new Int16Array([6, -6, 7, -7]) },
  ]
  const take = await assembleTake({ ...meta, channels: 2, frames: 6 }, blocks)
  assert.deepEqual([...new Int16Array(take.bytes.buffer, 44)], [1, -1, 2, -2, 3, -3, 4, -4, 0, 0, 6, -6])
  assert.match(take.warnings.join(' '), /overlap/i)
  assert.match(take.warnings.join(' '), /missing/i)
})

test('a valid signed 16-bit view from another realm saves without accepting malformed chunks', async () => {
  const pcm = vm.runInNewContext('new Int16Array([0, 8192, -16384]).subarray(1)')
  const take = await assembleTake({ ...meta, frames: 2 }, [{ frame: 0, pcm }])
  assert.deepEqual([...decodeWav(take.bytes).channelData[0]], [.25, -.5])
  for (const block of [
    { frame: -1, pcm }, { frame: .5, pcm }, { frame: 0, pcm: new Int16Array(3) },
    { frame: 0, pcm: new Float32Array(2) }, { frame: 0, pcm: new Uint16Array(2) },
  ]) {
    await assert.rejects(assembleTake({ ...meta, channels: 2, frames: 1 }, [block]), /damaged/i)
  }
})

test('missing blocks leave a visible, frame-accurate gap rather than moving later notes', async () => {
  const capture = recorder({ startFrame: 0, channels: 1, limit: 512 })
  const tone = new Float32Array(128).fill(.75)
  capture.process(0, tone)
  capture.process(128)
  capture.process(256)
  capture.process(384, tone)
  capture.blocks.pop()
  const take = await assembleTake({ ...meta, frames: 512 }, capture.blocks)
  assert.match(take.warnings.join(' '), /256 missing frames/)
  const [wave] = decodeWav(take.bytes).channelData
  assert.deepEqual([wave[127], wave[128], wave[383], wave[384]], [.75, 0, 0, .75])
  await assert.rejects(assembleTake({ ...meta, frames: 0 }, []), /count-in/)
  await assert.rejects(assembleTake({ ...meta, frames: 512 }, capture.blocks.reverse()), /damaged/i)
})

test('the device broker isolates armed inputs from patterns and other microphone consumers', async () => {
  const broker = createDevices({})
  const closed = []
  const release = broker.reserveInput('line', msg => closed.push(msg))
  assert.equal(broker.inputs(), undefined)
  assert.deepEqual(broker.snapshot().connections, {})
  assert.throws(() => broker.reserveInput('line', () => {}), /already armed/)
  await broker.open('micLevel')
  assert.match(broker.snapshot().message, /Disarm/)
  await broker.open('audioReturn')
  assert.match(broker.snapshot().message, /Disarm/)
  broker.reserveInput('line-2', msg => closed.push(msg))
  broker.reserveInput('mix', msg => closed.push(msg))
  release()
  broker.stop()
  assert.deepEqual(closed, ['Recording stopped.', 'Recording stopped.'])
  broker.reserveInput('line-2', msg => closed.push(msg))
  broker.disconnect()
  assert.match(closed.at(-1), /interrupted/)
})
