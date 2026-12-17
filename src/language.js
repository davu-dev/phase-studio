// A four-bar instrumental arrangement of Porter Robinson's "Language".
// Everything is synthesized in Phase. Each row inside the <> is one bar.
import { factoryPatches, newPatch, validatePatch } from './synth.js'

export const starterTitle = 'Language'
export const starterVersion = 'language-drop-1'
export const starterBpm = 128

export const starterParts = [
  [
    'main.strudel',
    `// Porter Robinson — Language
// Drop · 4 bars · one row per bar
setcpm(${starterBpm} / 4)

$: note(\`<
  [e5 f#5 e5 f#5 e5 f#5 e5 f#5]
  [e5 a5  e5 a5  e5 a5  e5 a5 ]
  [e5 a5  e5 g#5 e5 g#5 e5 g#5]
  [e5 c#6 e5 f#5 e5 f#5 e5 f#5]
>\`)
  .s("sky_lead")
  .clip(0.91)
  .gain("[0.55 0.79]*4")
`,
  ],
  [
    'piano.strudel',
    `// High piano answers · @ extends a note
$: note(\`<
  [e6@3 a5@5]
  [~@6 f#6@2]
  [e6@3 c#6@5]
  [e6@2 f#6 a5@5]
>\`)
  .s("clear_keys")
  .clip(0.78)
  .gain(0.59)
`,
  ],
  [
    'chords.strudel',
    `// Open voicings · swell behind the kick
const D = note("[d3,a3,e4,f#4]")
const A = note("[d3,a3,e4,a4]")
const Fsm = note("[f#3,a3,c#4,f#4]")
const E = note("[e3,b3,e4,g#4]")
const Csm = note("[c#3,g#3,c#4,e4]")

$: cat(
  D.fast(4),
  A.fast(4),
  seq(Fsm, seq(Fsm, E), E, E),
  seq(Csm, seq(Csm, D), D, D)
).s("wide_saw").gain(0.31)
`,
  ],
  [
    'bass.strudel',
    `// Leave space for the kick on each downbeat
$: note(\`<
  [d2*8]
  [d2*8]
  [f#2 f#2 f#2 e2 e2 e2 e2 e2]
  [c#2 c#2 c#2 d2 d2 d2 d2 d2]
>\`)
  .s("sub_drift")
  .gain("[0.36 0.76]*4")
  .clip(0.91)
`,
  ],
  [
    'drums.strudel',
    `// Four on the floor · offbeat hats
$: stack(
  s("bd*4").gain(0.91),
  s("~ cp ~ cp").gain(0.43),
  s("[~ oh]*4").gain(0.22),
  s("hh*8").gain("[0.08 0.16]*4"),
  s("<crash ~ ~ ~>").gain(0.24)
).bank("tr909")
`,
  ],
]

export function starterPatches() {
  const saw = newPatch('Sky Lead')
  const keys = newPatch('Clear Keys')
  const wide = newPatch('Wide Saw')
  return [
    validatePatch({
      ...saw,
      oscA: { ...saw.oscA, position: 0.62, level: 0.76, fine: 3 },
      oscB: { ...saw.oscB, position: 0.7, level: 0.67, fine: -5 },
      cutoff: 3750,
      resonance: 0.13,
      envAmount: 0.17,
      attack: 0.009,
      decay: 0.18,
      sustain: 0.78,
      release: 0.095,
      lfoTarget: 'pitch',
      lfoRate: 5.2,
      lfoAmount: 0.037,
      width: 0.68,
      drive: 0.17,
      delay: 0.13,
      reverb: 0.2,
      volume: 0.8,
    }),
    validatePatch({
      ...keys,
      oscA: { ...keys.oscA, position: 0.28, level: 0.86 },
      oscB: { ...keys.oscB, table: 'Reed', octave: 0, position: 0.22, level: 0.32, fine: -4 },
      cutoff: 3900,
      envAmount: 0.38,
      attack: 0.004,
      decay: 0.67,
      sustain: 0.13,
      release: 0.59,
      width: 0.33,
      delay: 0.16,
      reverb: 0.47,
      volume: 0.8,
    }),
    validatePatch({
      ...wide,
      oscA: { ...wide.oscA, position: 0.67, level: 0.74, fine: 9 },
      oscB: { ...wide.oscB, position: 0.65, octave: 0, level: 0.66, fine: -10 },
      cutoff: 2180,
      envAmount: 0.14,
      attack: 0.095,
      decay: 0.24,
      sustain: 0.78,
      release: 0.12,
      width: 0.94,
      drive: 0.16,
      reverb: 0.28,
      volume: 0.71,
    }),
    validatePatch({ ...factoryPatches[1], id: crypto.randomUUID(), release: 0.065, sustain: 0.7 }),
  ]
}
