import { decodeWav } from '../platform/media.js'
import { ahRecording } from '../sampler/vowels.js'
import { defaultOscillator, newPatch } from '../synthPatches.js'
import { extractCycle, normalize } from './waves.js'

export const glasswingExample = {
  title:'Glasswing',
  group:'Sound Lab · Synth and wave editor',
  by:'Phase Studio',
  tags:'wavetable, oscillator, voice, FM, unison, morph, harmonics, cycle extraction',
  detail:'Hear a vowel turn into a bell. Draw a new frame, tune a stack of voices or change the melody’s motion in code.',
  name:'Glasswing.strudel',
  code:`// Glasswing · Play, then open Sound Lab.
// A scans three frames. B adds body. C adds the chime.
note("<[e5 ~ b4 d5 ~ a4 g4 ~] [~ e4 g4 b4 d5 ~ ~ b4] [d5 ~ a4 ~ b4 e5 ~ g5] [~ d5 b4 g4 a4 ~ d4 ~]>")
  .s("glasswing").wt("<0 .2 .43 .1>")
  .wtsync(2).wtdepth(.4)
  .gain(.72).room(.3).delay(.17)

// Choose a path. Use Update to hear your edits.
// A · Wave editor A → Frame 2 → Extract. Find a
//     cycle of Ah.wav. Use cycle, draw over one peak
//     or lift harmonic 5, then Save wavetable.
// B · Open oscillator C. Raise FM index to 2,
//     then try Sync ratio 1.5. Switch C off to compare.
// C · Set .wt(0) and .wtdepth(1) to sweep the
//     entire table. Try .wtsync(4) for faster motion.`,
  layers:[
    { name:'Undercurrent.strudel', code:`$: note("<[c2 ~ g2 ~] [a1 ~ e2 g2] [g1 ~ d2 ~] [d2 ~ ~ a1]>")
  .s("triangle").lpf(480).attack(.01)
  .decay(.3).sustain(.28).gain(.42)
$: note("<[e3,g3,b3] [e3,g3,c4] [d3,g3,b3] [d3,g3,a3]>")
  .s("sine").attack(.12).release(.5).gain(.115).room(.4)` },
    { name:'Pulse.strudel', code:`$: s("bd ~ ~ [~ bd] ~ ~ bd ~").gain(.43)
$: s("~ sd ~ sd").gain(.14)
$: s("<hh*8 [hh*6 hh ~]>").gain("0.05 0.11").pan(.62)` },
  ],
}

export async function glasswingKit(id) {
  const source = await ahRecording()
  const { sampleRate, frames, channelData } = decodeWav(source.bytes)
  const vowel = extractCycle({
    sampleRate, length:frames, numberOfChannels:channelData.length, getChannelData:i => channelData[i],
  })
  const frame = fn => normalize(Array.from({ length:256 }, (_, i) => fn(i * Math.PI / 128)))
  const patch = newPatch('Glasswing')
  Object.assign(patch, {
    id, width:.56, cutoff:4900, envAmount:.1, attack:.008, decay:.26, sustain:.34, release:.48, reverb:.16,
    oscA:{ ...patch.oscA, table:'Custom', position:.25, voices:3, spread:7, lfo:.19,
      frames:[frame(Math.sin), vowel, frame(t => Math.sin(t) + .48 * Math.sin(3*t) + .31 * Math.sin(7*t))] },
    oscB:{ ...patch.oscB, voices:1, level:.42 },
    oscC:{ ...defaultOscillator('oscC'), table:'Basic', enabled:true, voices:1, fm:.55, ratio:3, level:.18 },
  })
  return { media:[source], assets:[source.asset], patches:[patch], sound:id }
}
