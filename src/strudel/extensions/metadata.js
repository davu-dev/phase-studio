import { validateExtension } from './graphs.js'
import { doughEvent } from './dough/recipe.js'

export function extensionDescriptors(value) {
  const source = value._phaseExtension
  const effects = value.FX ?? []
  if (!Array.isArray(effects) || effects.length > 16) throw Error('Use up to 16 effect stages per note.')
  const result = []
  if (source != null) result.push([source,false])
  for (const fx of [value,...effects]) {
    if (fx._phaseEffect != null) result.push([fx._phaseEffect,true])
    else if (fx.workletSrc != null && !(fx === value && source?.kind === 'program'))
      throw Error('Missing audio expression. Re-evaluate this pattern before capturing it.')
  }
  return result
}

export function hasExtension(value) {
  return value._phaseExtension != null || value._phaseEffect != null || value.workletSrc != null ||
    Array.isArray(value.FX) && value.FX.some(fx=>fx?._phaseEffect != null || fx?.workletSrc != null)
}

// Capture contains only validated data. Reject malformed graphs at restore
// before opening a worker, allocating a delay line or asking a sample host.
export function checkCapturedExtensions({value,duration,elapsed=0}) {
  if (!hasExtension(value)) return
  for (const [item,effect] of extensionDescriptors(value)) {
    if (item?.kind === 'dough' && !effect) doughEvent(item,duration+elapsed)
    else validateExtension(item,effect)
  }
}
