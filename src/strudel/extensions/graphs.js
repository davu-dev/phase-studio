import { validateProgram } from './processor.js'

const types = {
  oscillator:['sine','triangle','sawtooth','square'],
  filter:['lowpass','highpass','bandpass','lowshelf','highshelf','peaking','notch','allpass'],
}
const fields = {
  oscillator:{frequency:440,detune:0},
  gain:{gain:1},
  filter:{frequency:350,detune:0,Q:1,gain:0},
  stereo:{pan:0},
  constant:{offset:1},
}
const ranges = {frequency:48000,detune:9600,gain:16,Q:100,pan:1,offset:16}
const ramps = ['setValueAtTime','linearRampToValueAtTime','exponentialRampToValueAtTime']
const inRange = (x,min,max) => Number.isFinite(x) && x >= min && x <= max
const indexOf = (n,nodes) => Number.isInteger(n) && n >= 0 && n < nodes.length
const isSource = kind => kind === 'oscillator' || kind === 'constant'
const plain = x => x && Object.getPrototypeOf(x) === Object.prototype
const fail = () => { throw Error('Invalid custom audio graph. Check nodes, parameters, timing and connections.') }

// Validate again in the renderer. Recorded events can re-enter here without
// the original pattern worker. Always select the constructors and parameters
// from static lists, including when building a graph from imported JSON.
export function validateGraph(graph, effect = false) {
  const { version, kind, nodes, edges, output } = graph
  if (version !== 1 || kind !== 'graph' || Object.keys(graph).length !== 5 ||
      !Array.isArray(nodes) || !nodes.length || nodes.length > 16 ||
      !indexOf(output,nodes) || !Array.isArray(edges) || edges.length > 32) fail()
  if (effect && (nodes.length !== 1 || edges.length)) throw Error('A custom chain effect must return one processing node.')
  let sources = 0
  for (const node of nodes) {
    if (!plain(node) || typeof node.kind !== 'string' || !Object.hasOwn(fields,node.kind)) fail()
    if (types[node.kind] && !types[node.kind].includes(node.type)) fail()
    const count = 1 + Object.keys(fields[node.kind]).length + Number(!!types[node.kind]) + (isSource(node.kind) ? 2 : 0)
    if (Object.keys(node).length !== count) fail()
    if (isSource(node.kind)) {
      if (!inRange(node.start,0,600) || !inRange(node.stop,node.start,660)) fail()
      sources++
    }
    for (const name of Object.keys(fields[node.kind])) {
      const automation = node[name]
      const valid = value => inRange(value,-ranges[name],ranges[name])
      if (!Array.isArray(automation) || automation.length > 17 || !valid(automation[0])) fail()
      for (let i = 1; i < automation.length; i++) {
        const point = automation[i]
        if (!Array.isArray(point) || point.length !== 3 || !ramps.includes(point[0]) ||
            !valid(point[1]) || !inRange(point[2],0,660) ||
            (point[0] === ramps[2] && point[1] <= 0)) fail()
      }
    }
  }
  if (effect ? sources !== 0 : !sources) fail()
  const incoming = nodes.map(()=>[])
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 3) fail()
    const [a,b,field] = edge
    if (!indexOf(a,nodes) || !indexOf(b,nodes) || (field === null ? isSource(nodes[b].kind) :
      typeof field !== 'string' || !Object.hasOwn(fields[nodes[b].kind],field))) fail()
    incoming[b].push(a)
  }
  const seen = new Set(), path = new Set()
  function visit(i) {
    if (path.has(i)) throw Error('Feedback loops are unavailable in custom Web Audio graphs.')
    if (seen.has(i)) return
    path.add(i)
    for (const input of incoming[i]) visit(input)
    path.delete(i)
    seen.add(i)
  }
  visit(output)
  if (seen.size !== nodes.length) throw Error('Connect every custom node to its output.')
  return {cost:nodes.length*4,delays:0}
}

export function validateExtension(descriptor, effect = false) {
  if (!plain(descriptor)) fail()
  if (descriptor.kind === 'program') return validateProgram(descriptor)
  return validateGraph(descriptor,effect)
}

// Inside the isolated pattern worker these constructors only record a
// recipe. User callbacks never receive a real AudioContext or AudioNode.
export function virtualAudio(worklets) {
  let active
  class Parameter {
    constructor(node,name,initial) {
      this.node = node
      this.name = name
      this.values = node.recipe[name] = [Number(initial)]
    }
    get value() { return this.values[0] }
    set value(v) { this.values[0] = Number(v) }
  }
  for (const method of ramps) Parameter.prototype[method] = function(value,time) {
    if (this.values.length > 16) throw Error('Use up to 16 ramps per custom audio parameter.')
    this.values.push([method,Number(value),Number(time)-active.start])
    return this
  }
  class Node {
    constructor(context,kind,options = {}) {
      if (context !== ctx || !active) throw Error('Create custom nodes inside a sound or effect callback.')
      if (active.nodes.length >= 16) throw Error('Use up to 16 nodes per custom sound.')
      this.context = context
      this.recipe = {kind}
      this.id = active.nodes.push(this.recipe)-1
      if (types[kind]) this.type = options.type ?? types[kind][0]
      for (const [name,value] of Object.entries(fields[kind])) this[name] = new Parameter(this,name,options[name] ?? value)
      Object.seal(this)
    }
    set type(value) { this.recipe.type = value }
    get type() { return this.recipe.type }
    start(at = active.start) { this.recipe.start = Math.max(0,Number(at)-active.start) }
    stop(at = active.end) { this.recipe.stop = Number(at)-active.start }
    connect(target) {
      const to = target instanceof Parameter ? target.node : target
      if (!(to instanceof Node) || active.nodes[to.id] !== to.recipe || active.edges.length >= 32)
        throw Error('Use up to 32 local connections per sound.')
      active.edges.push([this.id,to.id,target instanceof Parameter ? target.name : null])
      return target
    }
    addEventListener(event,fn) {
      if (event !== 'ended' || typeof fn !== 'function') throw Error('Only the ended cleanup hook is supported.')
      this.recipe.cleanup = fn
    }
    set onended(fn) { this.addEventListener('ended',fn) }
    disconnect() { throw Error('The custom graph disconnects automatically at the end of the note.') }
  }
  const make = kind => class extends Node {
    constructor(context,options) { super(context,kind,options) }
  }
  const OscillatorNode = make('oscillator'), GainNode = make('gain'), BiquadFilterNode = make('filter')
  const StereoPannerNode = make('stereo'), ConstantSourceNode = make('constant')
  class AudioWorkletNode {
    constructor(context,name,config) {
      if (context !== ctx || !active || !worklets.has(name))
        throw Error('Missing local worklet “' + name + '”. Register a numeric expression in this project.')
      this.program = worklets.get(name)(config?.parameterData?.frequency ?? active.frequency)
    }
  }
  const ctx = Object.freeze({
    get currentTime() { return active?.start ?? 0 },
    createOscillator:()=>new OscillatorNode(ctx),
    createGain:()=>new GainNode(ctx),
    createBiquadFilter:()=>new BiquadFilterNode(ctx),
    createStereoPanner:()=>new StereoPannerNode(ctx),
    createConstantSource:()=>new ConstantSourceNode(ctx),
  })
  function capture(callback, value, start, cps, frequency, effect) {
    const end = start + value.duration + Number(value.release ?? 0)
    const nodes = [], edges = []
    active = {start,end,nodes,edges,frequency}
    try {
      const handle = effect
        ? callback({audioContext:ctx,fx:effect,value,start,gateEnd:start+value.duration,releaseEnd:end})
        : callback(start,value,() => { throw Error('A custom sound ended before returning its graph.') },cps)
      const output = effect ? handle : handle?.node
      if (output instanceof AudioWorkletNode && !nodes.length) return output.program
      if (!(output instanceof Node) || nodes[output.id] !== output.recipe)
        throw Error('Return a local audio node from a synchronous custom sound or chain effect.')
      if (handle.stop && !effect) handle.stop(end)
      // Ended listeners from the Web Audio API manage connection lifetimes.
      // Phase owns that cleanup on the real graph. Never transfer callbacks.
      for (const node of nodes) {
        delete node.cleanup
        if (isSource(node.kind)) node.stop ??= end-start
      }
      const graph = {version:1,kind:'graph',nodes,edges,output:output.id}
      validateGraph(graph,!!effect)
      return graph
    } finally { active = undefined }
  }
  return {
    bindings:{
      getAudioContext:()=>ctx,OscillatorNode,GainNode,BiquadFilterNode,StereoPannerNode,ConstantSourceNode,AudioWorkletNode,
      gainNode:gain=>new GainNode(ctx,{gain}),
      getWorklet:(context,name,parameterData)=>new AudioWorkletNode(context,name,{parameterData}),
    },
    capture,
  }
}

export function buildGraph(ctx, graph, start, end, elapsed, onEnded) {
  const effect = !onEnded
  validateGraph(graph,effect)
  const sources = []
  const nodes = graph.nodes.map(recipe => {
    const node = recipe.kind === 'oscillator' ? ctx.createOscillator() :
      recipe.kind === 'filter' ? ctx.createBiquadFilter() :
      recipe.kind === 'stereo' ? ctx.createStereoPanner() :
      recipe.kind === 'constant' ? ctx.createConstantSource() : ctx.createGain()
    if (types[recipe.kind]) node.type = recipe.type
    for (const name of Object.keys(fields[recipe.kind])) {
      const [initial,...points] = recipe[name]
      node[name].value = initial
      for (const [method,value,at] of points) node[name][method](value,start + Math.max(0,at-elapsed))
    }
    if (isSource(recipe.kind)) sources.push({node,recipe})
    return node
  })
  for (const [a,b,field] of graph.edges) nodes[a].connect(field === null ? nodes[b] : nodes[b][field])
  const output = nodes[graph.output]
  if (effect) return output
  let remaining = sources.length
  for (const {node,recipe} of sources) {
    node.onended = () => {
      if (--remaining === 0) {
        nodes.forEach(n => n.disconnect())
        onEnded()
      }
    }
    node.start(start + Math.max(0,recipe.start-elapsed))
    node.stop(Math.min(end,start + Math.max(0,recipe.stop-elapsed)))
  }
  return { node:output, nodes:{source:sources.map(s=>s.node)}, end,
    stop:when=>sources.forEach(({node})=>node.stop(Math.min(end,when))) }
}
