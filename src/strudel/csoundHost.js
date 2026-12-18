import presets from './presets.orc?raw'
import { scoreLine } from './csound.js'

// The browser library owns and closes its context. Route its stereo stream
// into the Phase mixer without giving it ownership of the transport context.
export async function openCsound(context, config, signal) {
  const { Csound } = await import('@csound/browser')
  signal.throwIfAborted()
  const audio = new AudioContext({ sampleRate: context.sampleRate })
  const output = audio.createMediaStreamDestination()
  const input = context.createMediaStreamSource(output.stream)
  let runtime,
    disposed = false,
    timer
  function release() {
    if (disposed) return
    disposed = true
    input.disconnect()
    output.stream.getTracks().forEach((t) => t.stop())
    runtime?.terminateInstance().catch(() => {})
    if (audio.state !== 'closed') audio.close().catch(() => {})
  }
  signal.addEventListener('abort', release, { once: true })
  async function start() {
    await audio.resume()
    runtime = await Csound({ audioContext: audio, autoConnect: false })
    if (disposed) return runtime.terminateInstance()
    await runtime.setOption('-m0d')
    await runtime.setOption('--sample-accurate')
    await runtime.setOption('-odac')
    const header = 'sr=' + audio.sampleRate + '\nksmps=64\nnchnls=2\n0dbfs=1\n'
    if (await runtime.compileOrc(header + presets)) throw Error('Could not load Csound instruments.')
    if (await runtime.start()) throw Error('Could not start Csound.')
    if (config.orchestra.trim() && (await runtime.compileOrc(config.orchestra)))
      throw Error('Csound rejected this orchestra. Check the instrument code.')
    const node = await runtime.getNode()
    node.connect(output)
  }
  try {
    await Promise.race([
      start(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Csound startup timed out. Check AudioWorklet support.')), 8000)
      }),
    ])
    signal.throwIfAborted()
  } catch (e) {
    release()
    throw e
  } finally {
    clearTimeout(timer)
  }
  return {
    connect(graph, track) {
      input.connect(graph.track(track))
    },
    send(event, offset, warn) {
      if (disposed) return
      try {
        runtime.inputMessage(scoreLine(event, offset)).catch((e) => {
          if (!disposed) warn?.(e)
        })
      } catch (e) {
        warn?.(e)
      }
    },
  }
}
