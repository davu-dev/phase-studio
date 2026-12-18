const e=`// Executed in the opaque, network-disabled graphics frame. The host passes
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
    const registry = engine.generator.glslTransforms
    for (const shader of data.shaders ?? []) {
      if (
        !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(shader.name) ||
        shader.name in h ||
        shader.name in registry ||
        shader.name in engine.generator.sourceClass.prototype
      )
        throw Error('Reserved Hydra shader name.')
      h.setFunction(shader)
    }
    let uniforms = [],
      callbacks = [],
      audio = []
    function argument(value) {
      if (value?.chain) return build(value.chain)
      if (/^[so][0-3]$/.test(value?.ref)) return h[value.ref]
      if (Number.isInteger(value?.band) && value.band >= 0 && value.band < 8)
        return () => audio[value.band] ?? 0
      if (Number.isInteger(value?.callback)) return () => callbacks[value.callback] ?? 0
      if (Number.isInteger(value?.uniform)) return () => uniforms[value.uniform] ?? 0
      if (value == null || Number.isFinite(value) || (Array.isArray(value) && value.every(Number.isFinite)))
        return value
      throw Error('Unknown Hydra argument.')
    }
    function build(steps) {
      return steps.reduce((source, [name, ...args], i) => {
        if (!Object.hasOwn(registry, name) || (registry[name].type === 'src') !== (i === 0))
          throw Error('Unknown Hydra source.')
        const inputs = registry[name].inputs
        return source[name](
          ...args.map((value, index) => {
            const type = inputs[index]?.type
            // The pinned runtime treats array overrides as timed sequences
            // and requires vec4 overrides to be sources. Encode only finite
            // components as constants here, keeping float sequences intact.
            if (!Array.isArray(value) || !type?.startsWith('vec')) return argument(value)
            if (value.length !== Number(type[3]) || !value.every(Number.isFinite))
              throw Error('Invalid Hydra vector.')
            if (type === 'vec4') return h.solid(...value)
            return (
              type +
              '(' +
              value.map((n) => (Number.isInteger(n) && Math.abs(n) < 1e21 ? n + '.0' : String(n))).join(',') +
              ')'
            )
          }),
        )
      }, h)
    }
    // The bundled renderer omits regl's compile checks and Hydra's out()
    // catches errors. Verify each custom fragment before installing it.
    function checkFragment(frag) {
      const gl = engine.regl._gl
      const shader = gl.createShader(gl.FRAGMENT_SHADER)
      try {
        gl.shaderSource(shader, frag)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error('Shader failed.')
      } finally {
        gl.deleteShader(shader)
      }
    }
    for (const [index, steps] of Object.entries(data.outputs)) {
      try {
        const passes = build(steps).glsl()
        if (data.shaders?.length) checkFragment(passes[0].frag)
        h['o' + index].render(passes)
      } catch {
        port.postMessage('Hydra shader failed on o' + index + '. Check GLSL and inputs, then press Update.')
        return
      }
    }
    h.render(data.display === -1 ? undefined : h['o' + data.display])
    canvas.onwebglcontextlost = () =>
      port.postMessage('Graphics context lost. Press Update to restart Hydra.')
    port.onmessage = ({ data }) => {
      try {
        renderFrame(data)
        port.postMessage(true)
      } catch {
        port.postMessage('Hydra frame failed. Check shader inputs and press Update.')
      } finally {
        data.bitmap?.close()
      }
    }
    function renderFrame({ time, bpm, values, bitmap, bands, clearMedia, numbers }) {
      uniforms = values
      callbacks = numbers ?? []
      audio = bands ?? []
      if (clearMedia) ctx.clearRect(0, 0, feed.width, feed.height)
      if (bitmap) {
        if (feed.width !== bitmap.width || feed.height !== bitmap.height) {
          feed.width = bitmap.width
          feed.height = bitmap.height
        }
        ctx.clearRect(0, 0, feed.width, feed.height)
        ctx.drawImage(bitmap, 0, 0)
      }
      h.time = time
      h.bpm = bpm
      engine.tick(0)
    }
    port.postMessage(true)
  } catch {
    port.postMessage('Hydra could not start. Check WebGL and the visual patch.')
  }
}
`;export{e as default};
