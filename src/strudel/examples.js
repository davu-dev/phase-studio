import { labLessons } from '../workshop/lessons.js'
import { vowelExample } from '../sampler/vowels.js'
import { glasswingExample } from '../sound/glasswing.js'

// These examples use local instruments only. Opening one never evaluates it.
export const examples = [
  {
    title: 'Afterglow',
    group: 'Three tracks · Ducking · Csound',
    by: 'Phase Studio',
    tags: 'Hydra, steps, sidechain, organ',
    name: 'Rhythm.strudel',
    code: `// @title Afterglow
// Try the steps, then open Mixer → FX on Chords.
setcpm(28)
await initHydra({detectAudio:true})
osc(8,0.06,1.1).rotate(a.fft[0]).kaleid(5)
  .modulate(noise(3),0.15).out()

$: s("bd").struct("x ~ ~ ~ x ~ ~ x x ~ ~ ~ x ~ ~ ~").gain(.8)
$: s("sd").beat("4,12",16).gain(.36)
$: s("hh*8").gain(slider(.16,0,.5,.01))._meter()`,
    layers: [
      {
        name: 'Chords.strudel',
        duck: true,
        reverbSend: 0.28,
        code: `// The rhythm track ducks these chords.
note("<[d3,f3,a3,c4] [g2,bb2,d3,f3] [c3,e3,g3,b3] [a2,c3,e3,g3]>")
  .gain(.36).csound("organ")`,
      },
      {
        name: 'Glass.strudel',
        delaySend: 0.24,
        reverbSend: 0.18,
        code: `// Move the pointer to open the filter.
note("a4 [c5 a4] g4 ~ f4 [e4 d4] a3 ~")
  .s("triangle").lpf(mousex.range(320,3200))
  .attack(.01).decay(.2).sustain(.06).gain(.54)._spectrogram()`,
      },
    ],
  },
  {
    title: 'Glass steps',
    group: 'Slider · Pointer · Punchcard',
    code: `// Move the slider, then sweep the pointer across the studio.
setcpm(28)
lead: note("d4 a4 [c5 a4] f4 e4 a4 g4 [e4 c4]")
  .s("triangle").gain(slider(0.5, 0, 1, 0.01))
  .lpf(mousex.range(280, 3800)).delay(0.25)
  .color("gold").punchcard()
bass: note("<d2 f2 c2 g2>").s("sine").gain(0.4)`,
  },
  {
    title: 'Pocket beat',
    group: 'Step buttons · Kit · Scope',
    code: `setcpm(30)
kick: s("bd").beat("0,4,8,12",16)
snare: s("sd").beat("4,12",16)
hats: s("hh*8").gain(slider(0.25, 0, 1))._scope()`,
  },
  vowelExample,
  glasswingExample,
  ...labLessons,
  {
    title: 'Paper bells',
    group: 'Sound Lab · Resampling lesson',
    by: 'Phase Studio',
    tags: 'recording editor, waveform, sampler, pitch, warp',
    detail: 'Turn one bar into a new instrument. Choose a reversed bell or stretch the last two notes into a slower answer.',
    code: `// Paper bells · Play once, then stop.
// Choose Export → Resample to Sound Lab.
// Keep Pattern and 1 bar, then choose Render and edit.
setcpm(30)
note("a3 ~ e4 [c4 e4]").s("triangle")
  .attack(.004).decay(.2).sustain(.11).release(.12)
  .gain(.52)

// Choose a path in the recording editor.
// A · Swell. Select the first 0.5 s and choose Reverse.
// B · Echo. Select the final 0.5 s. In Warp, set
//     Duration to 200% and choose Apply to selection.
// Play the selection. Undo to try the other path.
// Choose Save and make instrument. Use A3 (220 Hz)
// for the first bell. Create instrument → Add pattern.
// Change the generated notes and listen again.`,
  },
  {
    title: 'Two returns',
    group: 'FM · Delay · Orbit pairs',
    code: `// Export a four-channel WAV to separate the two orbits.
setcpm(26)
left: note("e4 g4 a4 [b4 e5]").s("sine")
  .fm(2).fmh(3).decay(0.18).sustain(0).orbit(0)
right: note("<e2 c2>").s("saw")
  .lpf(420).delay(0.3).orbit(1).gain(0.25)._pianoroll()`,
  },
  {
    title: 'Prism',
    group: 'Hydra · WebGL · Pattern modulation',
    code: `await initHydra()
osc(9, 0.12, 0.7).rotate(0.4, 0.1)
  .modulate(noise(3), 0.22).kaleid(H("<3 5 7 5>")).out()
$: note("d4 f4 a4 c5").s("sine").decay(0.2).sustain(0)`,
  },
  {
    title: 'Tideglass',
    group: 'Custom shader · Drawing · Hydra',
    by: 'Phase Studio',
    code: `// Draw the melody, then bend its reflection in Hydra.
setcpm(24)
await initHydra({feedStrudel:true})
setFunction({
  name:'tideGlass', type:'coord',
  inputs:[{name:'swell', type:'float', default:0.03}],
  glsl:'return _st + vec2(0., swell * sin(16. * _st.x + time));'
})
src(s0).tideGlass(({time}) => .025 + .02 * Math.sin(time)).out()

note("d4 a4 f4 [c5 a4] e4 d4 a3 c4").s("triangle")
  .gain(.34).attack(.015).decay(.32).sustain(.1).delay(.22)
  .onPaint((ctx, time, haps) => {
    const {width:w, height:h} = ctx.canvas
    ctx.fillStyle = '#0b1326'
    ctx.fillRect(0, 0, w, h)
    for (const hap of haps) {
      const phase = +hap.whole.begin - time
      const x = w * (.5 + phase / 4)
      const y = h * (.5 + .19 * Math.sin(+hap.whole.begin * 13))
      ctx.strokeStyle = hap.isActive(time) ? '#ffce72' : '#60ddcf'
      ctx.lineWidth = hap.isActive(time) ? 4 : 1.4
      ctx.beginPath()
      ctx.ellipse(x, y, h * .12, h * (.08 + Math.abs(phase) * .1), 0, 0, 2*Math.PI)
      ctx.stroke()
    }
  })`,
  },
  {
    title: 'Small chapel',
    group: 'Csound · Organ · Live mix',
    code: `// Try Export audio or Record live mix.
setcpm(24)
organ: note("[d3,f3,a3] [f3,a3,c4] [e3,g3,b3] [c3,e3,g3]")
  .gain(0.45).csound('organ')`,
  },
  {
    title: 'Spectrum',
    group: 'Hydra · Csound · Live controls',
    code: `// Spectrum • A live Strudel project for Phase
// Move the slider, sweep the pointer, and try the kick steps.
setcpm(30)
await initHydra()
osc(10, 0.085, 0.9).rotate(0.3, 0.12)
  .modulate(noise(3), 0.18).kaleid(H("<4 6 8 6>")).out()

lead: note("d4 f4 a4 [e5 c5] d5 a4 f4 [c4 e4]")
  .s("triangle").gain(slider(0.5, 0, 1, 0.01))
  .lpf(mousex.range(240, 3400)).delay(0.22)
  .orbit(1).color("gold")._punchcard()
kick: s("bd").beat("0,4,8,12",16).gain(0.55)
bass: note("<d2 f2 c2 g2>").s("sine").gain(0.35)
chords: note("<[d3,f3] [a3,c4] [e3,g3] [b3,d4]>")
  .gain(0.25).csound('organ')`,
  },
]
