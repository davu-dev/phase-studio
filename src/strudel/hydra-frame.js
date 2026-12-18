// Executed in the opaque, network-disabled graphics frame. The host passes
// numeric uniforms and local textures only. The patch never contains JS.
window.onmessage = ({ data, ports }) => {
  if (!ports[0]) return
  window.onmessage = null
  const port = ports[0]
  try {
    const canvas = document.querySelector('canvas')
    const engine = new Hydra({
      canvas,
      width: 960,
      height: 360,
      makeGlobal: false,
      detectAudio: false,
      autoLoop: false,
      enableStreamCapture: false,
    })
    const h = engine.synth
    const feed = document.createElement('canvas')
    const ctx = feed.getContext('2d')
    if (data.feed || data.media) h.s0.init({ src: feed })
    let uniforms = [],
      audio = []
    function argument(value) {
      if (value?.chain) return build(value.chain)
      if (/^[so][0-3]$/.test(value?.ref)) return h[value.ref]
      if (Number.isInteger(value?.band) && value.band >= 0 && value.band < 8)
        return () => audio[value.band] ?? 0
      if (Number.isInteger(value?.uniform)) return () => uniforms[value.uniform] ?? 0
      if (value == null || Number.isFinite(value) || (Array.isArray(value) && value.every(Number.isFinite)))
        return value
      throw Error('Unknown Hydra argument.')
    }
    function build(steps) {
      return steps.reduce((source, [name, ...args], i) => {
        if (
          !/^[a-zA-Z]+$/.test(name) ||
          name === 'constructor' ||
          (i === 0 && !['noise', 'voronoi', 'osc', 'shape', 'gradient', 'src', 'solid'].includes(name))
        )
          throw Error('Unknown Hydra source.')
        return source[name](...args.map(argument))
      }, h)
    }
    for (const [index, steps] of Object.entries(data.outputs)) build(steps).out(h['o' + index])
    h.render(data.display === -1 ? undefined : h['o' + data.display])
    canvas.onwebglcontextlost = () =>
      port.postMessage('Graphics context lost. Press Update to restart Hydra.')
    port.onmessage = ({ data: { time, bpm, values, bitmap, bands, clearMedia } }) => {
      uniforms = values
      audio = bands ?? []
      if (clearMedia) ctx.clearRect(0, 0, feed.width, feed.height)
      if (bitmap) {
        if (feed.width !== bitmap.width || feed.height !== bitmap.height) {
          feed.width = bitmap.width
          feed.height = bitmap.height
        }
        ctx.clearRect(0, 0, feed.width, feed.height)
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
      }
      h.time = time
      h.bpm = bpm
      engine.tick(0)
      port.postMessage(true)
    }
    port.postMessage(true)
  } catch {
    port.postMessage('Hydra could not start. Check WebGL and the visual patch.')
  }
}
