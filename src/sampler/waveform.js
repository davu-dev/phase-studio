// Coarse peaks avoid repeatedly scanning a long recording during zoom and
// pan. At high zoom draw the original samples, including single-frame hits.
export function waveform(buffer, overview = false) {
  const block = 128
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => {
    const samples = buffer.getChannelData(i)
    const peaks = new Float32Array(2 * Math.ceil(buffer.length / block))
    for (let f = 0; f < samples.length; f++) {
      const j = 2 * Math.floor(f / block)
      peaks[j] = Math.min(peaks[j], samples[f])
      peaks[j + 1] = Math.max(peaks[j + 1], samples[f])
    }
    return { samples: overview ? null : samples, peaks }
  })
  return function draw(canvas, start, end, loop, frameAt) {
    const scale = window.devicePixelRatio || 1
    const width = canvas.width = Math.min(8192, Math.round(canvas.clientWidth * scale))
    const height = canvas.height = Math.round(canvas.clientHeight * scale)
    const ctx = canvas.getContext('2d')
    const stride = (end - start) / width
    const half = height / (channels.length * 2)
    ctx.fillStyle = '#69d6c5'
    channels.forEach(({ samples, peaks }, channel) => {
      const center = half * (channel * 2 + 1)
      ctx.globalAlpha = .35
      ctx.fillRect(0, center, width, 1)
      ctx.globalAlpha = 1
      const coarse = overview || stride > block
      const step = coarse ? block : 1
      for (let x = 0; x < width; x++) {
        let from = frameAt ? frameAt(x / width) : start + stride * x
        let to = Math.min(end, frameAt ? frameAt((x + 1) / width) : start + stride * (x + 1))
        if (loop) {
          const period = loop.end - loop.start
          const span = to - from
          from = loop.start + (from - loop.start) % period
          to = Math.min(loop.end, from + span)
        }
        const left = Math.floor(from / step)
        const right = Math.min(Math.ceil(to / step), coarse ? peaks.length / 2 : samples.length)
        let min = 1, max = -1
        for (let i = left; i < right; i++) {
          min = Math.min(min, coarse ? peaks[2 * i] : samples[i])
          max = Math.max(max, coarse ? peaks[2 * i + 1] : samples[i])
        }
        ctx.fillRect(x, center - half * max * .9, 1, Math.max(1, (max - min) * half * .9))
      }
    })
  }
}

export function ranges(p, trimFrames, loop = p.loopFrames) {
  const { start, end } = trimFrames
  const length = end - start
  const from = Math.max(start, Math.min(end - 1, loop.start))
  const to = Math.min(end, Math.max(from + 1, loop.end))
  return {
    trimFrames, loopFrames: { start: from, end: to },
    crossfadeFrames: Math.min(p.crossfadeFrames, Math.floor((to - from) / 2)),
    fadeInFrames: Math.min(p.fadeInFrames, length), fadeOutFrames: Math.min(p.fadeOutFrames, length),
  }
}
