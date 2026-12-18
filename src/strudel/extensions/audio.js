import { getADSRValues, getParamADSR, webAudioTimeout } from '../dsp/helpers.mjs'
import { validateExtension, buildGraph } from './graphs.js'
import { doughLibrary } from './dough/host.js'
import { doughEvent } from './dough/recipe.js'
import { extensionDescriptors, hasExtension } from './metadata.js'

const loading = new WeakMap()
function prepareProcessor(ctx) {
  if (!ctx.audioWorklet) throw Error('This audio expression needs AudioWorklet. Use a supported browser on HTTPS or localhost.')
  if (!loading.has(ctx)) {
    const url = new URL('./processor.js?no-inline',import.meta.url)
    loading.set(ctx,ctx.audioWorklet.addModule(url.href).catch(error => {
      loading.delete(ctx)
      throw Error('Unable to load the bundled expression processor. ' + error.message)
    }))
  }
  return loading.get(ctx)
}

export function extensionLibrary(ctx, signal, reserve) {
  const dough = doughLibrary(ctx,signal,reserve)
  return async event => {
    for (const [item,effect] of extensionDescriptors(event.value)) {
      if (item.kind === 'dough' && !effect) await dough(event)
      else {
        validateExtension(item,effect)
        if (item.kind === 'program') await prepareProcessor(ctx)
      }
      signal?.throwIfAborted()
    }
  }
}

// A private command list alone is insufficient. Limit the aggregate work
// across simultaneous voices and tracks, including imported performances.
const budgets = new WeakMap()
export function reserveExtensions(ctx,event,start) {
  if (!hasExtension(event.value)) return
  const items = extensionDescriptors(event.value)
  const elapsed = event.elapsed ?? 0
  const release = Math.max(event.value.release ?? .01,event.value.FXrelease ?? 0)
  if (!Number.isFinite(event.duration) || event.duration < 0 || event.duration > 600 ||
      !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 600 || !Number.isFinite(release) || release > 60)
    throw Error('Invalid extension timing.')
  const entry = {cost:0,delays:0,end:start+event.duration+release+.01}
  for (const [item,effect] of items) {
    if (item.kind === 'dough' && !effect) {
      doughEvent(item,event.duration + elapsed)
      if (!event.extensionBuffer) throw Error('The Dough sound must finish loading before playback.')
      entry.cost++
    } else {
      const {cost,delays} = validateExtension(item,effect)
      entry.cost += cost
      entry.delays += delays
    }
  }
  const current = (budgets.get(ctx) ?? []).filter(e => e.end > start)
  const total = key => current.reduce((sum,e) => sum + e[key],entry[key])
  if (current.length >= 128 || total('cost') > 1024 || total('delays') > 32)
    throw Error('Too many simultaneous audio extensions. Reduce voices, expression complexity or delays.')
  current.push(entry)
  budgets.set(ctx,current)
  return entry
}

function processor(ctx,recipe,start,end,gate,elapsed,effect) {
  validateExtension(recipe,effect)
  const {kind,version,output,ops} = recipe
  return new AudioWorkletNode(ctx,'phase-expression-v1',{
    numberOfInputs: effect ? 1 : 0,
    outputChannelCount:[2],
    // Send just the dense numeric instructions, without custom properties
    // a trusted script might have attached to an array.
    processorOptions:{program:{kind,version,output,ops:ops.map(op=>[...op])},start,end,gate:gate+elapsed,elapsed},
  })
}

export function extensionEffect(ctx,recipe,start,gateEnd,end,elapsed) {
  if (recipe.kind === 'graph') return buildGraph(ctx,recipe,start,end,elapsed)
  return processor(ctx,recipe,start,end,gateEnd-start,elapsed,true)
}

export function extensionSource(ctx,event) {
  const {value,duration,elapsed=0} = event
  const recipe = value._phaseExtension
  return (start,onEnded) => {
    const end = start + duration + Math.max(Number(value.release ?? .01),Number(value.FXrelease ?? 0))
    if (recipe.kind === 'graph') return buildGraph(ctx,recipe,start,end,elapsed,onEnded)
    if (recipe.kind === 'dough') {
      const node = ctx.createBufferSource()
      node.buffer = event.extensionBuffer
      node.onended = onEnded
      node.start(start,elapsed)
      const stop = Math.min(start+node.buffer.duration-elapsed,end+.02)
      node.stop(stop)
      return {node,end:stop,stop:t=>node.stop(Math.min(stop,t))}
    }
    const source = processor(ctx,recipe,start,end,duration,elapsed,false)
    const node = source.connect(ctx.createGain())
    if (recipe.bytebeat) {
      const adsr = getADSRValues([value.attack,value.decay,value.sustain,value.release],
        'linear',[.001,.05,.6,.01])
      getParamADSR(node.gain,...adsr,0,1,start,start+duration,'linear')
    }
    const timer = webAudioTimeout(ctx,() => {
      source.port.postMessage('dispose')
      source.disconnect()
      onEnded()
    },start,end)
    return {node,end,stop(time) {
      const at = Math.min(time,end)
      node.gain.cancelScheduledValues(at)
      node.gain.setValueAtTime(0,at)
      timer.stop(at)
    }}
  }
}

// Dough renders its own oscillator controls and envelope. Keep gain, pan,
// sends and analyser routing on the common Phase graph exactly once.
export function removeDoughControls(value) {
  const params = value._phaseExtension.params
  for (const key of Object.keys(params)) if (key !== 's' && key !== 'release') delete value[key]
}
