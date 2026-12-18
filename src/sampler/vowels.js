import { ingestWav } from '../platform/media.js'
import { asWave } from '../resample/edit.js'
import { newInstrument, sliceZones } from './instrument.js'
import { patternCode } from './chopper.js'

const steps = [1, 3, null, 2, 1, 4, null, 8].map(i => i && 'vox_' + i)

export const vowelExample = {
  title:'Vowel bounce',
  group:'Sound Lab · Chopper and velocity',
  by:'Phase Studio',
  tags:'vocal chops, sampler, key map, pitch, velocity, pads',
  detail:'Play an eight-pad rhythm and two velocity layers. Try moving a cut, then swap the soft and bright vowels.',
  name:'Chops.strudel',
  code:`// Vowel bounce · Start playback, then open Sound Lab.
// The three WAVs are synthesized here in Phase.
${patternCode(steps)}
  .gain(.72).room(.22).delay(.16)

// Choose a path.
// A · Chopper. Play pad 5 and place it on step 3.
//     Try Reverse and Play sequence. Save slices
//     keeps pad edits. Add pattern writes a new file.
//     Mute this track to hear the new rhythm alone.
// B · Key map. Click above and below the split.
//     Change the upper zone's recording. Save map,
//     then edit .velocity() in Keys.strudel.
// C · Pitch and time. Fit the phrase to eight beats.
//     Create instrument, then play s("vox_take").`,
  layers:[
    { name:'Keys.strudel', code:`// Soft notes use Oo. Hard notes use Ah.
note("<[a3 ~ c4 ~ e4 d4 ~ c4] [~ a3 ~ c4 f4 ~ e4 ~] [d4 ~ ~ a3 ~ f4 e4 d4] [~ e4 d4 ~ b3 ~ ~ e4]>")
  .s("vox").velocity("0.42 1 0.55 0.9")
  .gain(.51).room(.34).pan(.63)` },
    { name:'Groove.strudel', code:`$: s("bd ~ ~ bd ~ ~ bd ~").gain(.54)
$: s("~ sd ~ sd").gain(.19)
$: s("<hh*8 hh*8 hh*8 [hh*6 hh*2 ~]>").gain("0.08 0.16")
$: note("<[a2 ~ e2 ~] [f2 ~ a2 ~] [d2 ~ f2 a2] [e2 ~ b2 e2]>")
  .s("triangle").lpf(380).attack(.012)
  .decay(.33).sustain(.08).gain(.38)` },
  ],
}

// Synthesized source material. A harmonic series weighted around two
// vowel resonances gives each attack a distinct color without a download.
const rate = 24000
function vowel(hz, seconds, first, second, breath = .025) {
  const weights = Array.from({ length:18 }, (_, i) => {
    const f = (i + 1) * hz
    return .35 / (i + 1) + Math.exp(-(((f - first) / 145) ** 2)) +
      .45 * Math.exp(-(((f - second) / 220) ** 2))
  })
  const level = .81 / weights.reduce((a,b) => a + b)
  let phase = 0, seed = 17
  return Float32Array.from({ length:rate * seconds }, (_, frame) => {
    const t = frame / rate
    phase += 2 * Math.PI * hz / rate * (1 - .06 * Math.exp(-t * 90) + .004 * Math.sin(32 * t))
    let value = 0
    for (let i = 0; i < weights.length; i++) value += weights[i] * Math.sin(phase * (i + 1))
    seed = (seed * 16807) % 2147483647
    const noise = (seed / 1073741824 - 1) * breath * Math.exp(-60 * t)
    return (value * level + noise) * Math.min(1, t * 150, (seconds - t) * 10) * Math.exp(-1.5 * t)
  })
}

const wav = (samples, name) => ingestWav(asWave({ channels:[samples], rate }), name + '.wav')
export const ahRecording = () => wav(vowel(220,.45,820,1280),'Ah')

export async function vowelKit(id) {
  const phrase = new Float32Array(2 * rate)
  const notes = [[220,800,1200], [261.63,360,980], [329.63,440,2200], [293.66,550,940],
    [220,320,2300], [261.63,850,1450], [392,520,1800], [196,590,1000]]
  notes.forEach(([hz,a,b],i) => phrase.set(vowel(hz,.25,a,b,i % 2 ? .18 : .05), i * rate / 4))
  const media = await Promise.all([wav(phrase,'Vowels'), wav(vowel(220,.45,350,940),'Oo'), ahRecording()])
  const assets = media.map(m => m.asset)
  const voice = newInstrument(assets[0], 'Vowels', 'vox', 220, id)
  voice.zones = sliceZones(voice, 8, [])
  voice.zones[2].padFx = { semitones:-5, gain:.86, pan:-.42, lowpass:3200, reverse:false }
  voice.zones[7].padFx = { semitones:2, gain:.75, pan:.46, lowpass:4200, reverse:true }
  voice.steps = steps.slice()
  voice.keymap = assets.slice(1).map((asset, i) => ({
    assetId:asset.id, rootHz:220, low:0, high:127, minVelocity:i ? 81 : 1, maxVelocity:i ? 127 : 80,
  }))
  return { media, assets, instruments:[voice], sound:id }
}
