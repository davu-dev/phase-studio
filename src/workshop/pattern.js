// Local editor hints stay separate from the pinned upstream Strudel catalog.
export const soundHints = [
  [
    'labMacro',
    'name:value',
    'Set a named Sound Lab macro from 0 to 1. Connect it to a destination in FX rack.',
    'labMacro("heat:0.2 heat:0.8")',
  ],
  ['labX', 'position', 'Blend hybrid layers horizontally from left (0) to right (1).', 'labX("0 .5 1 .5")'],
  ['labY', 'position', 'Blend hybrid layers vertically from top (0) to bottom (1).', 'labY("<0 1>")'],
  [
    'labParam',
    'parameter:value',
    'Set one numeric engine parameter per note. The editor shows the available names and limits.',
    'labParam("size:75 size:150")',
  ],
  ['labSeed', 'seed', 'Choose a repeatable seed for generated sound engines.', 'labSeed("<17 31>")'],
  ['labGlide', 'seconds', 'Slide between successive notes on this synth for up to two seconds.', 'labGlide(.08)'],
  ...[1, 2, 3, 4].map(i => [
    'macro' + i,
    'value',
    'Set Sound Lab macro ' + i + ' from 0 to 1.',
    'macro' + i + '(".2 1")',
  ]),
].map(([name, param, detail, code]) => ({
  id: 'Pattern#' + name,
  name,
  params: [param],
  aliases: [],
  detail,
  examples: ['.' + code],
}))

// Use the same compact phrase for the preview and the editable pattern.
// Select a connected macro first so that a renamed second or third macro
// is just as easy to sequence as the first one.
export function motionCode({ slug, design: d }) {
  const lines = ['note("a3 c4 e4 g4").s("' + slug + '")']
  const i = d.macros.findIndex((_, i) => d.routes.some(r => r.source === 'm' + i))
  const macro = d.macros[Math.max(0, i)].name
  lines.push('.labMacro("' + macro + ':0.3 ' + macro + ':1")')
  if (d.layers.length) lines.push('.labX("0 .5 1 .5").labY("<.2 .8>")')
  else {
    const gestures = {
      granular: 'size:75 size:180',
      spectral: 'blur:0.05 blur:0.7',
      additive: 'stretch:0 stretch:0.015',
      physical: 'strike:0.12 strike:0.55',
      drum: 'drop:24 drop:12',
      texture: 'density:10 density:48',
    }
    const motion = gestures[d.engine?.type]
    if (motion) lines.push('.labParam("' + motion + '")')
  }
  return lines.join('\n  ')
}
