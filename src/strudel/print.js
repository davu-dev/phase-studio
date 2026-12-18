import { waveHeader } from '../engine-encoding.js'

const modules = new WeakMap()

export async function startPrint(bus, active) {
  const ctx = bus.context
  if (!ctx.audioWorklet) throw Error('Live recording requires AudioWorklet. Open Phase over HTTPS or localhost.')
  if (!modules.has(ctx)) {
    const url = new URL('./print-processor.js', import.meta.url)
    modules.set(
      ctx,
      ctx.audioWorklet.addModule(url.href).catch((e) => {
        modules.delete(ctx)
        throw e
      }),
    )
  }
  await modules.get(ctx)
  if (!active()) throw Error('Playback ended before recording could start.')
  const node = new AudioWorkletNode(ctx, 'phase-print', { channelCountMode: 'explicit', channelCount: 2 })
  const chunks = []
  let frames = 0,
    timeout
  const result = new Promise((resolve, reject) => {
    function complete() {
      if (!frames) return reject(Error('No audio recorded. Play a longer section.'))
      const header = waveHeader(frames, ctx.sampleRate, 2)
      resolve(new Blob([header, ...chunks], { type: 'audio/wav' }))
    }
    node.port.onmessage = ({ data }) => {
      if (data === null) return complete()
      frames += data.length / 2
      chunks.push(data)
    }
    node.onprocessorerror = () => reject(Error('Recording was interrupted by the audio processor.'))
    node.finish = () => {
      node.port.postMessage('stop')
      timeout = setTimeout(complete, 1000)
    }
    bus.connect(node)
    // The worklet writes only to its port. Its output is silent.
    node.connect(ctx.destination)
  }).finally(() => {
    clearTimeout(timeout)
    bus.disconnect(node)
    node.disconnect()
    node.port.close()
  })
  return { result, finish: () => node.finish() }
}
