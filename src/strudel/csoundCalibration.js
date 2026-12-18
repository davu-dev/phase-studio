import { measuredReturn, timedScore } from './csound.js'

const ready = new WeakMap()

async function prepare(context) {
  if (!ready.has(context))
    ready.set(context, context.audioWorklet.addModule(new URL('./csoundProbe.js', import.meta.url)))
  try {
    await ready.get(context)
  } catch (error) {
    ready.delete(context)
    throw error
  }
}

function close(node) {
  node.port.postMessage('stop')
  node.port.close()
  node.disconnect()
}

export async function stereoReturn(context, audio, signal) {
  await Promise.all([prepare(context), prepare(audio)])
  signal.throwIfAborted()
  const sender = new AudioWorkletNode(audio, 'phase-csound-send')
  const input = new AudioWorkletNode(context, 'phase-csound-receive', {numberOfInputs:0, outputChannelCount:[2]})
  signal.addEventListener('abort', () => { close(sender); close(input) }, {once:true})
  const {port1, port2} = new MessageChannel()
  sender.port.postMessage(port1,[port1])
  input.port.postMessage(port2,[port2])
  sender.connect(audio.destination) // The sender emits silence.
  return {sender, input}
}

// A scheduled impulse measures both the return delay and the relationship
// between Csound sample zero and the transport clock. Every seek gets a new
// measurement. The known probe never passes through a user orchestra.
export async function calibrate(context, runtime, input, signal) {
  const probe = new AudioWorkletNode(context, 'phase-csound-probe')
  input.connect(probe)
  probe.connect(context.destination)
  let abort, timer
  try {
    const rate = context.sampleRate
    const frames = []
    const start = Number(await runtime.getCurrentTimeSamples())
    signal.throwIfAborted()
    const now = Math.round(context.currentTime * rate)
    const targets = [.04, .10, .16].map(offset => start + Math.round(offset * rate))
    const result = new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once:true })
      timer = setTimeout(resolve, 750)
      probe.port.onmessage = ({ data }) => {
        frames.push(data)
        if (frames.length === targets.length) resolve()
      }
    })
    const event = { csound:{ instrument:'PhaseLatencyProbe', frequency:440 }, gate:.004, cps:1, value:{} }
    await Promise.all([result, ...targets.map(frame => runtime.inputMessage(timedScore(event, frame, rate)))])
    if (frames.length !== targets.length) return
    const epochs = frames.map((frame, i) => frame - targets[i])
    const latency = measuredReturn(rate, epochs.map(epoch => epoch + start - now))
    if (latency) return { ...latency, epoch:latency.latencyFrames + now - start }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    input.disconnect(probe)
    close(probe)
  }
}
