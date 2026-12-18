import { liveContext, releaseAudio, startTransport } from '../liveAudio.js'

export async function preview(audio, range, volume, signal, cursor) {
  const ctx = liveContext(signal)
  let source, gain, frame
  try {
    await startTransport(ctx, signal)
    signal.throwIfAborted()
    const { start, end } = range
    const buffer = ctx.createBuffer(audio.channels.length, end - start, audio.rate)
    audio.channels.forEach((channel, i) => buffer.copyToChannel(channel.subarray(start, end), i))
    gain = ctx.createGain()
    gain.gain.value = volume
    source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(gain).connect(ctx.destination)
    const origin = ctx.currentTime
    function update() {
      cursor(Math.min(end, start + Math.round((ctx.currentTime - origin) * audio.rate)))
      frame = requestAnimationFrame(update)
    }
    await new Promise(resolve => {
      source.onended = resolve
      signal.addEventListener('abort', resolve, { once:true })
      source.start(origin)
      update()
    })
  } finally {
    cancelAnimationFrame(frame)
    if (source?.onended) source.stop()
    source?.disconnect()
    gain?.disconnect()
    releaseAudio(signal)
  }
}
