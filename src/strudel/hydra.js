import { registerTranspilerPlugin } from './upstream/transpiler/transpiler.mjs'
import { visualURL } from '../platform/visualMedia.js'

// These calls accept ordinary strings, including multiline GLSL. Keep the
// default mini-notation behavior everywhere else, including H("0 1").
registerTranspilerPlugin({
  walk: ({ miniDisableRanges }) => ({
    enter(node) {
      if (node.type !== 'CallExpression') return
      const method = node.callee.name ?? node.callee.property?.name
      if (['setFunction', 'initImage', 'initVideo', 'initHydra'].includes(method))
        miniDisableRanges.push([node.start, node.end])
    },
  }),
})

// Only a bounded description of the patch crosses the worker boundary.
// Hydra itself, including its Array extensions, lives in a disposable frame.
const generators = 'noise voronoi osc shape gradient src solid'.split(' ')
const transforms = (
  'rotate scale pixelate posterize shift repeat modulateRepeat repeatX modulateRepeatX ' +
  'repeatY modulateRepeatY kaleid modulateKaleid scroll scrollX modulateScrollX scrollY modulateScrollY ' +
  'add sub layer blend mult diff modulate modulateScale modulatePixelate modulateRotate modulateHue ' +
  'invert contrast brightness mask luma thresh color saturate hue colorama sum r g b a'
).split(' ')

const shaderTypes = ['src', 'coord', 'color', 'combine', 'combineCoord']
const identifier = (name) => typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name)
const reserved = new Set([
  ...generators,
  ...transforms,
  'out',
  'glsl',
  'compile',
  'addTransform',
  'chain',
  'then',
  'transforms',
  'synth',
  'defaultOutput',
  'defaultUniforms',
  'type',
  'main',
  'time',
  'resolution',
  'setResolution',
  'speed',
  'fps',
  'width',
  'height',
  'update',
  'afterUpdate',
  'tick',
  'hush',
  'bpm',
  'mouse',
  'stats',
  'screencap',
  'setFunction',
  'render',
  'initHydra',
  'clearHydra',
  'H',
])

function shaderDefinition({ name, type, glsl, inputs = [] } = {}) {
  if (!identifier(name) || reserved.has(name) || name in Object.prototype || !shaderTypes.includes(type))
    throw Error('Choose a unique Hydra shader name and a src, coord, color, combine or combineCoord type.')
  if (
    typeof glsl !== 'string' ||
    !glsl.trim() ||
    glsl.length > 4096 ||
    /[#\\]|\b(?:for|do|while)\b/.test(glsl.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g, ' '))
  )
    throw Error(
      'Use a Hydra GLSL shader body up to 4096 characters without loops or preprocessor directives.',
    )
  if (!Array.isArray(inputs) || inputs.length > 10) throw Error('Use up to 10 inputs per Hydra shader.')
  const seen = new Set()
  const args = inputs.map(({ name, type, default: value }) => {
    if (!identifier(name) || seen.has(name) || name in Object.prototype)
      throw Error('Choose a unique name for each Hydra shader input.')
    seen.add(name)
    if (type === 'float' && Number.isFinite(value ?? 0)) return { name, type, default: value ?? 0 }
    if (
      ['vec2', 'vec3', 'vec4'].includes(type) &&
      Array.isArray(value) &&
      value.length === Number(type[3]) &&
      value.every(Number.isFinite)
    )
      return { name, type, default: [...value] }
    if (type === 'sampler2D' && value == null) return { name, type }
    throw Error('Use float, vector or sampler2D Hydra shader inputs with numeric defaults.')
  })
  return { name, type, glsl, inputs: args }
}

export function installHydra(core, scope = globalThis) {
  const api = {}
  const saved = new Map()
  const signals = []
  let callbacks = []
  const encoder = new TextEncoder()
  api.frame = (props) =>
    callbacks.map((fn) => {
      const value = fn(props)
      if (!Number.isFinite(value)) throw Error('Hydra callbacks must return finite numbers.')
      return value
    })
  function clear() {
    for (const [key, value] of saved) {
      if (value === undefined) delete scope[key]
      else scope[key] = value
    }
    saved.clear()
    signals.length = callbacks.length = 0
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
    if (options.detectAudio && ![true, 'mix', 'mic'].includes(options.detectAudio))
      throw Error('Choose mix or mic for Hydra audio analysis.')
    if (options.src) throw Error('Use the bundled Hydra runtime without a remote script.')
    const scene = (api.scene = { outputs: {}, display: 0, feed: !!options.feedStrudel })
    const synth = {}
    if (options.detectAudio) {
      scene.audio = options.detectAudio === 'mic' ? 'mic' : 'mix'
      synth.a = { fft: Array.from({ length: 8 }, (_, band) => ({ band })) }
    }
    function media(index, kind, url) {
      if (index !== 0 || scene.feed || scene.media) throw Error('Use one media input on s0 or feedStrudel.')
      if (kind === 'image' || kind === 'video') scene.url = visualURL(url)
      scene.media = kind
    }
    for (let i = 0; i < 4; i++) {
      synth['o' + i] = { ref: 'o' + i }
      synth['s' + i] = {
        ref: 's' + i,
        init() {
          throw Error('Choose initImage, initVideo, initCam or initScreen on s0.')
        },
        initCam: () => media(i, 'camera'),
        initVideo: (url) => media(i, 'video', url),
        initImage: (url) => media(i, 'image', url),
        initScreen: () => media(i, 'screen'),
      }
    }
    const output = (o) => {
      if (!/^o[0-3]$/.test(o?.ref)) throw Error('Choose Hydra output o0 through o3.')
      return Number(o.ref[1])
    }
    synth.render = (target) => {
      scene.display = target ? output(target) : -1
    }
    const chains = new WeakMap()
    // Keep uncommitted chains private. Re-index only reachable callbacks
    // after each out(), including nested chains shared across outputs.
    const functions = new WeakMap()
    let outputs = {}
    function commit(target, steps) {
      if (api.scene !== scene) throw Error('Create the Hydra patch in the current run.')
      const next = { ...outputs, [output(target)]: steps }
      const ids = new Map()
      function bind(value) {
        if (functions.has(value)) {
          if (!ids.has(value)) ids.set(value, ids.size)
          return { callback: ids.get(value) }
        }
        if (value?.chain) return { chain: encode(value.chain) }
        return value
      }
      function encode(chain) {
        return chain.map(([name, ...args]) => [name, ...args.map(bind)])
      }
      const graph = {}
      for (const [index, chain] of Object.entries(next)) graph[index] = encode(chain)
      if (ids.size > 32) throw Error('Use up to 32 Hydra callbacks.')
      outputs = next
      callbacks = Array.from(ids.keys(), (key) => functions.get(key))
      scene.callbacks = ids.size
      scene.outputs = graph
    }
    function argument(value) {
      if (typeof value === 'function') {
        const key = { callback: 0 }
        functions.set(key, value)
        return key
      }
      if (scene.audio && Number.isInteger(value?.band) && value.band >= 0 && value.band < 8)
        return { band: value.band }
      if (typeof value?.ref === 'string' && /^[so][0-3]$/.test(value.ref)) return { ref: value.ref }
      if (chains.has(value)) return { chain: chains.get(value) }
      if (Number.isInteger(value?.uniform)) return { uniform: value.uniform }
      if (value == null || Number.isFinite(value)) return value
      if (Array.isArray(value) && value.length <= 128 && value.every(Number.isFinite)) return [...value]
      throw Error('Hydra expects numbers, sequences, patterns or local textures.')
    }
    const methods = {}
    function transform(name) {
      methods[name] = function (...args) {
        return append(chains.get(this), name, args)
      }
    }
    for (const name of transforms) transform(name)
    let count = 0
    function append(chain, name, args) {
      if (++count > 96 || args.length > 12) throw Error('Simplify this Hydra patch.')
      const shader = scene.shaders?.find((entry) => entry.name === name)
      if (shader) {
        const offset = shader.type === 'combine' || shader.type === 'combineCoord' ? 1 : 0
        shader.inputs.forEach(({ type }, index) => {
          const value = args[index + offset]
          if (
            type.startsWith('vec') &&
            Array.isArray(value) &&
            (value.length !== Number(type[3]) || !value.every(Number.isFinite))
          )
            throw Error('Hydra ' + type + ' expects ' + type[3] + ' finite numbers.')
        })
      }
      const steps = [...chain, [name, ...args.map(argument)]]
      if (JSON.stringify(steps).length > 24000) throw Error('Hydra patch exceeds the visual budget.')
      const patch = {
        __proto__: methods,
        out(target = synth.o0) {
          commit(target, steps)
        },
      }
      chains.set(patch, steps)
      return patch
    }
    for (const name of generators) synth[name] = (...args) => append([], name, args)
    const global = options.makeGlobal !== false
    function expose(name, value) {
      saved.set(name, scope[name])
      scope[name] = value
    }
    synth.setFunction = (definition) => {
      const shader = shaderDefinition(definition)
      const { name, type } = shader
      const shaders = (scene.shaders ??= [])
      if (
        api.scene !== scene ||
        name in synth ||
        name in methods ||
        (global && type === 'src' && name in scope)
      )
        throw Error('Choose a new Hydra shader name for this run.')
      if (shaders.length >= 12 || encoder.encode(JSON.stringify([...shaders, shader])).length > 16384)
        throw Error('Keep the Hydra patch within 12 shaders and 16 KiB of definitions.')
      shaders.push(shader)
      if (type === 'src') {
        synth[name] = (...args) => append([], name, args)
        if (global) expose(name, synth[name])
      } else transform(name)
    }
    if (global) for (const [name, value] of Object.entries(synth)) expose(name, value)
    return { synth }
  }
  return api
}
