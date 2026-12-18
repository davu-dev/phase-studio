import { getFrequencyFromValue } from '../dsp/helpers.mjs'
import { sampleKey } from '../sampleRegistry.js'
import { bytebeat, kabel, workletFormula, processorFormula } from './expressions.js'
import { virtualAudio } from './graphs.js'
import { localLibraries } from './libraries.js'
import { doughRecipe } from './dough/recipe.js'

function usesInput(program) {
  const input = []
  for (const op of program.ops)
    input.push(op[0] === 'input' || (op[0] !== 'constant' && op.slice(1).some(i => input[i])))
  return input[program.output]
}

// A new table is created for each candidate, never inherited by a restored
// song. Only events that actually reach a scheduling window run callbacks.
export function installExtensions(core, locals) {
  const sounds = new Map(), effects = new Map(), worklets = new Map()
  const audio = virtualAudio(worklets)
  const libraries = localLibraries()

  function register(table,name,callback) {
    if (typeof name !== 'string' || !/^[\w .-]{1,128}$/.test(name) || typeof callback !== 'function' ||
        table.size >= 64) throw Error('Use up to 64 named, synchronous audio extensions of each kind.')
    table.set(name,callback)
  }

  const bindings = {
    ...audio.bindings,
    getFrequencyFromValue,
    registerLibrary:libraries.registerLibrary,
    registerSound(name,callback) {
      if (typeof name !== 'string') throw Error('Give the custom sound a name in single quotes.')
      register(sounds,sampleKey(name),callback)
    },
    registerChainEffect:(name,callback) => register(effects,name,callback),
    // A class can be declared in the Strudel set or a local ES module.
    // Its constructor never runs. Only the stateless sample loop is read.
    AudioWorkletProcessor:class AudioWorkletProcessor {
      constructor() { throw Error('Register the processor class instead of constructing it.') }
    },
    registerProcessor:(name,Processor) => register(worklets,name,processorFormula(Processor)),
    registerWorklet(name,callback) {
      if (typeof name === 'string' && name.startsWith('local:') && callback == null) {
        const id = name.slice(6)
        return register(worklets,id,processorFormula(libraries.load(id).default))
      }
      if (typeof callback !== 'function')
        throw Error('Remote worklets are unavailable. Use registerWorklet(name, (input, time, frequency, gate) => sample).')
      register(worklets,name,workletFormula(callback))
    },
    initDough() { return Promise.resolve('dough-synth@0.4.1') },
    doughsamples() { throw Error('Dough sample imports are unavailable. Use a project sample outside .dough().') },
    dough:pat => pat.dough(),
  }
  core.Pattern.prototype.dough = function () {
    return this.withContext(context => ({...context,phaseDough:true}))
  }

  function prepare(hap, value, duration, cps, start) {
    const [name,index] = sampleKey(value.s ?? value.sound ?? '').split(':')
    const custom = !value.bank && !locals.has(name) && sounds.get(name)
    const beat = !value.bank && !locals.has(name) && name === 'bytebeat'
    const isDough = hap.context.phaseDough
    if (!custom && !beat && !isDough && !effects.size && value.workletSrc == null &&
        !(Array.isArray(value.FX) && value.FX.some(fx=>fx?.workletSrc != null))) return value
    if (!Number.isFinite(duration) || duration <= 0 || duration > 600)
      throw Error('Use custom sound durations up to 10 minutes.')
    const frequency = getFrequencyFromValue(value)
    if (!Number.isFinite(frequency) || frequency <= 0 || frequency > 48000)
      throw Error('Use a positive custom oscillator frequency up to 48 kHz.')
    const result = {...value}
    if (isDough) {
      if (value.workletSrc || value.FX || value.bank || custom || beat || value.dough)
        throw Error('Use a built-in Dough oscillator without external processing or group updates.')
      result._phaseExtension = doughRecipe(value,frequency)
      return result
    }
    if (custom) result._phaseExtension = audio.capture(custom,{...value,duration},start,cps,frequency)
    else if (beat) result._phaseExtension = bytebeat({...value,n:value.n ?? index},frequency,start)
    function stage(fx, main) {
      if (fx.workletSrc != null) {
        // _asArrayPattern([]) emits one curried helper in the pinned build.
        // It means zero controls and cannot cross a structured-clone boundary.
        if (fx.workletInputs?.length === 1 && typeof fx.workletInputs[0] === 'function') fx.workletInputs = []
        const generate = worklets.get(fx.workletSrc)
        if (generate && fx.workletInputs?.some(x=>x != null)) throw Error('Numeric worklets take input, time, frequency and gate.')
        const program = generate ? generate(frequency) : kabel(fx.workletSrc,fx.workletInputs ?? [],frequency)
        if (usesInput(program)) fx._phaseEffect = program
        else {
          if (!main || result._phaseExtension) throw Error('Use a single source per sound. Start effects with audioin().')
          result._phaseExtension = program
        }
      }
      for (const [key,callback] of effects) {
        if (!Object.hasOwn(fx,key)) continue
        if (fx._phaseEffect) throw Error('Use one custom effect per effects stage.')
        fx._phaseEffect = audio.capture(callback,{...value,duration},start,cps,frequency,fx)
      }
      return fx
    }
    if (Array.isArray(value.FX)) result.FX = value.FX.map(fx=>stage({...fx},false))
    return stage(result,true)
  }
  return {bindings,prepare,load:libraries.load}
}
