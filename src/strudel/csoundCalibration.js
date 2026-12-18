import { measuredReturn } from './csound.js'

const ready = new WeakMap()

// One inaudible burst per return. Measure the actual path through Csound,
// its AudioContext and the inter-context media stream before connecting it
// to a track. A fresh return always gets a new measurement.
export async function calibrate(context, runtime, input, signal) {
  if (!context.audioWorklet) return
  if (!ready.has(context))
    ready.set(context, context.audioWorklet.addModule(new URL('./csoundProbe.js', import.meta.url)))
  await ready.get(context)
  signal.throwIfAborted()
  const probe = new AudioWorkletNode(context, 'phase-csound-probe')
  input.connect(probe)
  probe.connect(context.destination)
  let abort, timer
  try {
    const rate = context.sampleRate
    const frames = []
    const result = new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once:true })
      timer = setTimeout(resolve, 650)
      probe.port.onmessage = ({ data }) => {
        frames.push(data)
        if (frames.length === 3) resolve()
      }
    })
    const now = context.currentTime
    const offsets = [.04, .10, .16]
    await Promise.all([result, ...offsets.map(offset => runtime.inputMessage('i "PhaseLatencyProbe" ' + offset + ' 0.004'))])
    if (frames.length !== offsets.length) return
    return measuredReturn(rate, frames.map((frame, i) => frame - Math.round((now + offsets[i]) * rate)))
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    probe.port.postMessage('stop')
    probe.port.close()
    input.disconnect(probe)
    probe.disconnect()
  }
}
