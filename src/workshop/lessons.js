import { newPatch } from '../synthPatches.js'
import { vowelKit, ahRecording } from '../sampler/vowels.js'
import { decodeWav, ingestWav } from '../platform/media.js'
import { asWave } from '../resample/edit.js'
import { newDesign, effect, engine } from './model.js'
import { layer } from './layers.js'
import { snapshot } from './variation.js'
import { extractSignals } from './rack.js'
import { vocal } from './vocals.js'
import { embed } from './engines.js'

function lesson(title, topic, detail, pattern, paths, backing) {
  return {
    title,
    group: 'Sound Lab · ' + topic,
    tags: topic + ', ' + detail,
    by: 'Phase Studio',
    detail,
    name: title + '.strudel',
    code:
      '// ' +
      title +
      ' · Press Play and open Sound Lab.\n' +
      pattern +
      '\n\n// Choose a path. Save the sound, then press Update.\n' +
      paths.map((p, i) => '// ' + String.fromCharCode(65 + i) + ' · ' + p).join('\n'),
    layers: [{ name: 'Backing.strudel', code: backing }],
  }
}
const beat = `$: s("bd ~ ~ bd ~ ~ bd ~").gain(.4)
$: s("~ sd ~ sd").gain(.12)
$: s("hh*8").gain("0.06 0.11")`
export const labLessons = [
  lesson(
    'Pulse garden',
    'FX rack and modulation',
    'Make a filter follow a vowel, then change the order of distortion and delay.',
    `note("<[a2 ~ a3 e3] [f2 c3 ~ a3] [g2 ~ d3 g3] [e2 b2 d3 ~]>")
  .s("pulse_garden").labMacro("heat:0.1 heat:0.75").gain(.72)`,
    [
      'FX rack · Move Saturation after Delay and compare the echoes.',
      'Extract motion from Ah.wav. Drag Rhythm onto Wet mix.',
      'Change heat:0.75 to heat:0.25 in this pattern.',
    ],
    beat,
  ),
  lesson(
    'Four corners',
    'Hybrid instruments',
    'Blend a vowel, an oscillator, glass and a plucked string on the XY pad.',
    `note("<[a3 c4 e4 ~ g4 e4 ~ d4] [f3 a3 c4 ~ e4 c4 ~ a3] [g3 b3 d4 g4 ~ d4 b3 ~] [e3 b3 d4 g4 a4 ~ g4 e4]>")
  .s("four_corners").labX("0 .25 .6 .9")
  .labY("<0 .5 1 .4>").labMacro("shine:0.15 shine:0.8")`,
    [
      'Hybrid · Hold Play note and drag the pad. Save a snapshot.',
      'Choose Layer 2. Narrow its key range or add a phaser.',
      'Remove labX and labY to hear the saved pad position.',
    ],
    beat,
  ),
  lesson(
    'Choir cuts',
    'Vocals and syllables',
    'Transform a synthetic vocal phrase, map syllables to pads and play an answer.',
    `s("choir_1 choir_3 ~ choir_2 choir_1*2 choir_4 ~ choir_3")
  .gain(.72).cut(1).room(.33)`,
    [
      'Vocals · Pick Vowels.wav. Select one vowel, then try Freeze.',
      'Try Scale correction in A minor, then Harmony at +7.',
      'Detect syllables and map pads. In Chopper, make a new answer.',
    ],
    beat,
  ),
  lesson(
    'Cloud strings',
    'Granular, spectral, additive and physical modeling',
    'Turn a vowel into a moving grain cloud and trade it for a resonating string.',
    `$: note("<[a3,e4] [f3,c4] [g3,d4] [e3,b3]>")
  .s("cloud_strings").labParam("size:<100 180 60 250>").gain(.61).room(.31)
$: note("<[e5 ~ c5 ~] [a4 ~ e5 c5] [d5 ~ b4 ~] [~ b4 g4 e4]>")
  .s("copper").labParam("strike:0.25 strike:0.6").gain(.37).room(.24)`,
    [
      'Engines · Freeze position. Compare two different grain sizes.',
      'Choose Spectral and increase Blur, or draw partials in Additive.',
      'Select Copper. Swap its mallet for a bow and the bell for a tube.',
    ],
    'note("<a2 f2 g2 e2>").s("sine").gain(.24).attack(.07)',
  ),
  lesson(
    'Rain machine',
    'Drum Designer and variations',
    'Build a kick from three layers and evolve a seeded rain texture.',
    `$: note("c3 ~ ~ c3 ~ [~ c3] c3 ~").s("rain_machine").labParam("drop:30 drop:18").gain(.85)
$: note("<a3 e3 a3 c4>").s("rainfall").labSeed("<17 29 5 13>").gain(.44).pan(.67)`,
    [
      'Drums · Compare the noise, transient and body levels.',
      'Variations · Lock Body (Hz), try Next seed and revisit a generation.',
      'Select Rainfall. Switch Rain to Chimes and adjust the density.',
    ],
    `$: s("~ sd ~ sd").gain(.17)
$: s("hh*8").gain("0.05 0.14")
$: note("<[a3,c4,e4] [f3,a3,c4] [g3,b3,d4] [e3,g3,b3]>").s("triangle").lpf(700).gain(.13).room(.4)`,
  ),
  lesson(
    'Night steps',
    'Playing tools',
    'Use scale lock, one-key chords and rhythmic arpeggios. Capture an editable melody.',
    `note("<[a3 c4 ~ g4 e4 ~ a4 c5] [f3 a3 ~ e4 c4 ~ f4 a4] [g3 b3 ~ f4 d4 ~ g4 b4] [e3 g3 ~ d4 b3 ~ e4 g4]>")
  .s("night_steps").velocity("1 .62 .7 .9")
  .labGlide(.042).gain(.78)`,
    [
      'Playing tools · Hold A. Tap steps to add rests and accents.',
      'Turn Order and Chord mode off. Enable Legato and overlap two keys.',
      'Record notes, stop capture and add the result to Piano Roll.',
    ],
    beat,
  ),
]

const patch = (name, fields = {}) => ({ ...newPatch(name), design: newDesign(), ...fields })
function bufferOf(bytes) {
  const { sampleRate, frames, channelData } = decodeWav(bytes)
  return { length: frames, sampleRate, getChannelData: i => channelData[i] }
}
export async function lessonKit(example) {
  const i = labLessons.indexOf(example)
  if (i < 0) throw Error('Choose a Sound Lab lesson.')
  const p = patch(example.title),
    d = p.design,
    patches = [p],
    media = []
  if (i === 0 || i === 1 || i === 3) media.push(await ahRecording())
  const buf = media.length ? bufferOf(media[0].bytes) : null
  if (i === 0) {
    d.macros[0].name = 'heat'
    d.rack = [effect('saturation', 1), effect('lowpass', 2), effect('delay', 3)]
    d.rack[1].frequency = 450
    d.signals = extractSignals(buf)
    d.routes = [
      { source: 'm0', target: '1.drive', amount: 0.43 },
      { source: 'dynamics', target: '2.frequency', amount: 0.29 },
      { source: 'steps', target: 'pan', amount: 0.5 },
    ]
    p.decay = 0.11
    p.sustain = 0.18
  }
  if (i === 1) {
    const e = engine('physical')
    e.exciter = 'Pluck'
    d.layers = [
      layer('Vowel', { engine: engine('sample', embed(buf, 'Ah.wav')) }),
      layer('Triangle', { synth: newPatch('Triangle') }),
      layer('Glass', { engine: engine('additive') }),
      layer('String', { engine: e }),
    ]
    d.layers[1].synth.oscA.position = 1 / 3
    d.layers[1].rack = [effect('chorus', 1)]
    d.macros[0].name = 'shine'
    d.routes = [{ source: 'm0', target: 'cutoff', amount: 0.4 }]
    d.snapshots = [{ name: 'Center', patch: structuredClone(snapshot(p)) }]
  }
  if (i === 2) {
    const kit = await vowelKit(p.id)
    const original = kit.media[0],
      source = bufferOf(original.bytes)
    const choir = vocal({ rate: source.sampleRate, channels: [source.getChannelData(0)] }, { mode: 'choir' })
    const take = await ingestWav(asWave(choir), 'Choir.wav')
    take.asset.derivedFrom = original.asset.id
    const instrument = kit.instruments[0]
    instrument.name = 'Choir cuts'
    instrument.slug = 'choir'
    instrument.assetId = take.asset.id
    instrument.zones.forEach((z, j) => {
      z.assetId = take.asset.id
      z.slug = 'choir_' + (j + 1)
    })
    instrument.steps = instrument.zones.map(z => z.slug)
    delete instrument.keymap
    return {
      sound: p.id,
      instruments: [instrument],
      media: [original, take],
      assets: [original.asset, take.asset],
    }
  }
  if (i === 3) {
    d.engine = engine('granular', embed(buf, 'Ah.wav'))
    const bell = patch('Copper')
    bell.design.engine = engine('physical')
    bell.design.engine.resonator = 'Bell'
    patches.push(bell)
  }
  if (i === 4) {
    d.engine = engine('drum')
    p.attack = 0.001
    p.sustain = 1
    p.release = 0.34
    p.reverb = 0
    p.cutoff = 15000
    const rain = patch('Rainfall')
    rain.design.engine = engine('texture')
    rain.design.engine.texture = 'Rain'
    patches.push(rain)
  }
  if (i === 5) {
    Object.assign(d.play, {
      key: 9,
      scale: 'Minor',
      chord: 'Min7',
      order: 'Up',
      steps: 'Xx-xx-xx',
      octaves: 2,
      glide: 0.042,
    })
    p.oscA.table = 'Hollow'
    p.sustain = 0.28
    p.release = 0.21
    d.routes = [{ source: 'velocity', target: 'cutoff', amount: 0.45 }]
  }
  return { sound: p.id, patches, media, assets: media.map(m => m.asset) }
}
