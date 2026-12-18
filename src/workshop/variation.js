import { clamp, randomSequence, engineSpecs } from './model.js'

export function snapshot(patch) {
  const { snapshots, generations, ...program } = patch.design
  return { ...patch, design: program }
}
export function restore(patch, item) {
  return {
    ...item.patch,
    id: patch.id,
    name: patch.name,
    slug: patch.slug,
    design: {
      ...item.patch.design,
      snapshots: patch.design.snapshots ?? [],
      generations: patch.design.generations ?? [],
    },
  }
}
export function variationFields(patch) {
  const e = patch.design.engine
  const fields = {
    cutoff: ['Cutoff', 60, 16000],
    resonance: ['Resonance', 0, 1],
    attack: ['Attack', 0, 0.6],
    release: ['Release', 0.02, 2],
    drive: ['Drive', 0, 1],
    width: ['Width', 0, 1],
    reverb: ['Reverb', 0, 0.8],
  }
  if (e) {
    for (const [k, s] of Object.entries(engineSpecs[e.type][1]))
      fields['engine.' + k] = [s.label, s.min, s.max, s.step]
    fields['engine.seed'] = ['Engine seed', 1, 2147483647, 1]
  } else {
    for (const key of ['oscA', 'oscB']) {
      fields[key + '.position'] = [key[3] + ' morph', 0, 1]
      fields[key + '.fine'] = [key[3] + ' fine', -35, 35]
      fields[key + '.level'] = [key[3] + ' level', 0, 1]
    }
  }
  return fields
}
export function vary(patch, { seed, amount, locks = [], other, blend = 0.5 }) {
  const rand = randomSequence(seed),
    result = snapshot(patch)
  const engine = patch.design.engine
  if (engine) result.design.engine = { ...engine }
  for (const [field, [, min, max, step]] of Object.entries(variationFields(patch))) {
    const [section, sub] = field.split('.'),
      key = sub ?? field
    const delta = (rand() * 2 - 1) * (max - min) * amount
    if (locks.includes(field)) continue
    const target =
      section === 'engine' ? result.design.engine : sub ? (result[section] = { ...result[section] }) : result
    const donor = section === 'engine' ? other?.design?.engine : sub ? other?.[section] : other
    const old = target[key],
      parent = donor?.[key]
    const base = parent == null ? old : old + (parent - old) * blend
    const value = clamp(base + delta, min, max)
    target[key] = step === 1 ? Math.round(value) : +value.toFixed(4)
  }
  return result
}
