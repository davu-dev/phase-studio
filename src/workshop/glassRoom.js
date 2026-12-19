import { effect, newDesign } from './model.js'

// A complete, portable starting rack. All references are stable effect IDs,
// so moving an insert leaves its modulation connections intact.
export function glassRoom() {
  const design = newDesign()
  design.rack = [
    { ...effect('saturation', 1), drive: 2.3, mix: .18 },
    { ...effect('chorus', 2), rate: .46, depth: .55, mix: .16 },
    { ...effect('bandpass', 3), frequency: 1490, Q: 2.2, mix: .18 },
    { ...effect('delay', 4), time: .29, feedback: .22, mix: .09 },
    { ...effect('reverb', 5), decay: 1.35, mix: .11 },
  ]
  design.macros = design.macros.map((macro, i) => ({ ...macro, value: [.31, .44, .18, .21][i] }))
  design.routes = [
    { source: 'lfo', target: 'cutoff', amount: .12 },
    { source: 'env', target: '3.frequency', amount: .08 },
    { source: 'm0', target: '3.mix', amount: .35 },
    { source: 'm1', target: '5.mix', amount: .28 },
    { source: 'm2', target: '1.drive', amount: .14 },
    { source: 'm3', target: '2.depth', amount: .4 },
    { source: 'velocity', target: '4.mix', amount: .06 },
  ]
  return design
}
