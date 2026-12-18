// Keep stereo orbit inputs discrete through a multichannel bounce. A mono
// render uses Web Audio's stereo-to-mono mix at the output, once.
export function createOutputs(ctx, destination, { channels = 2 } = {}) {
  const taps = new Map()
  const count = Math.max(2, channels)
  const master = ctx.createGain()
  master.connect(destination)
  const merger = ctx.createChannelMerger(count)
  merger.connect(master)
  return {
    connectToDestination(input, outputs) {
      const splitter = ctx.createChannelSplitter(2)
      input.connect(splitter)
      outputs.forEach((out, index) => {
        if (!(Number.isInteger(out) && out >= 0)) throw Error('Choose a positive audio channel.')
        splitter.connect(merger, index % 2, out % count)
      })
    },
    analyser(id, size) {
      const key = String(id)
      if (!taps.has(key)) {
        if (taps.size >= 32) throw Error('Use up to 32 audio analysers per track.')
        const tap = ctx.createAnalyser()
        tap.smoothingTimeConstant = 0.5
        taps.set(key, tap)
      }
      const tap = taps.get(key)
      if (Number.isInteger(Math.log2(size)) && size >= 32 && size <= 32768 && tap.fftSize !== size)
        tap.fftSize = size
      return tap
    },
    tap: (id) => taps.get(String(id)),
    fade(at) {
      master.gain.setValueAtTime(1, at)
      master.gain.linearRampToValueAtTime(0, at + 0.01)
    },
    disconnect() {
      for (const tap of taps.values()) tap.disconnect()
      taps.clear()
      merger.disconnect()
      master.disconnect()
    },
  }
}
