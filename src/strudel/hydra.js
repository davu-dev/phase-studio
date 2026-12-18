// Only a bounded description of the patch crosses the worker boundary.
// Hydra itself, including its Array extensions, lives in a disposable frame.
const generators = 'noise voronoi osc shape gradient src solid'.split(' ')
const transforms = (
  'rotate scale pixelate posterize shift repeat modulateRepeat repeatX modulateRepeatX ' +
  'repeatY modulateRepeatY kaleid modulateKaleid scroll scrollX modulateScrollX scrollY modulateScrollY ' +
  'add sub layer blend mult diff modulate modulateScale modulatePixelate modulateRotate modulateHue ' +
  'invert contrast brightness mask luma thresh color saturate hue colorama sum r g b a'
).split(' ')

export function installHydra(core, scope = globalThis) {
  const api = {}
  const saved = new Map()
  const signals = []
  function clear() {
    for (const [key, value] of saved) {
      if (value === undefined) delete scope[key]
      else scope[key] = value
    }
    saved.clear()
    signals.length = 0
    delete api.scene
  }
  scope.clearHydra = clear
  scope.H = (pattern) => {
    if (signals.length >= 32) throw Error('Use up to 32 Hydra pattern controls.')
    signals.push(core.reify(pattern))
    return { uniform: signals.length - 1 }
  }
  api.values = (cycle, inputs) =>
    signals.map((pattern) => {
      const value = Number(pattern.queryArc(cycle, cycle, inputs)[0]?.value)
      return Number.isFinite(value) ? value : 0
    })
  scope.initHydra = async (options = {}) => {
    clear()
    if (options.detectAudio) throw Error('Hydra microphone analysis is unavailable. Use H(pattern) for modulation.')
    if (options.src) throw Error('Use the bundled Hydra runtime without a remote script.')
    const scene = (api.scene = { outputs: {}, display: 0, feed: !!options.feedStrudel })
    const synth = {}
    const media = () => {
      throw Error('Hydra media inputs are unavailable. Use feedStrudel for the local visual canvas.')
    }
    for (let i = 0; i < 4; i++) {
      synth['o' + i] = { ref: 'o' + i }
      synth['s' + i] = {
        ref: 's' + i,
        init: media,
        initCam: media,
        initVideo: media,
        initImage: media,
        initScreen: media,
      }
    }
    const output = (o) => {
      if (!/^o[0-3]$/.test(o?.ref)) throw Error('Choose Hydra output o0 through o3.')
      return Number(o.ref[1])
    }
    synth.render = (target) => {
      scene.display = target ? output(target) : -1
    }
    function argument(value) {
      if (typeof value === 'function')
        throw Error('Use H(pattern) for Hydra modulation. JavaScript callbacks are unavailable.')
      if (value?.ref) return { ref: value.ref }
      if (value?.chain) return { chain: value.chain }
      if (value == null || Number.isFinite(value) || Number.isInteger(value.uniform)) return value
      if (Array.isArray(value) && value.length <= 128 && value.every(Number.isFinite)) return value
      throw Error('Hydra expects numbers, sequences, patterns or local textures.')
    }
    let count = 0
    function append(chain, name, args) {
      if (++count > 96 || args.length > 12) throw Error('Simplify this Hydra patch.')
      const steps = [...chain, [name, ...args.map(argument)]]
      if (JSON.stringify(steps).length > 24000) throw Error('Hydra patch exceeds the visual budget.')
      const patch = {
        chain: steps,
        out(target = synth.o0) {
          scene.outputs[output(target)] = steps
        },
      }
      for (const method of transforms) patch[method] = (...args) => append(steps, method, args)
      return patch
    }
    for (const name of generators) synth[name] = (...args) => append([], name, args)
    if (options.makeGlobal !== false)
      for (const [name, value] of Object.entries(synth)) {
        saved.set(name, scope[name])
        scope[name] = value
      }
    return { synth }
  }
  return api
}
