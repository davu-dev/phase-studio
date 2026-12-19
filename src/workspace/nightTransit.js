import { checkLive, createAudioProject, uid } from '../project.js'
import { newClip } from '../arrange/placements.js'
import { newRegion } from '../sampler/regions.js'
import { glassRoom } from '../workshop/glassRoom.js'
import { defaultOscillator } from '../synthPatches.js'
import { nightRecordings } from './nightRecordings.js'
import { validateSong } from '../studio/references.js'
import { checkBackupLimits } from '../studio/song.js'
import { ticksPerCycle as bar } from '../studio/time.js'

const step = bar / 16
const sections = ['Intro', 'Verse', 'Lift', 'Outro']

// Store the groove, sparse opening and closing fill in one editable drum
// part. Offsets select each variation without adding unused mixer channels.
function drums() {
  const kit = ['bd', 'sd', 'hh', 'oh', 'rim']
  const events = []
  for (let i = 0; i < 12; i++) {
    function hit(sound, cell, velocity) {
      events.push({ sound, tick: i * bar + cell * step, duration: step, velocity })
    }
    const intro = i >= 4 && i < 8
    const fill = i === 11
    for (let beat = 0; beat < 4; beat++) {
      const cell = beat * 4
      if (fill && beat === 3) break
      if (!intro || beat % 2 === 0) hit('bd', cell, beat ? .78 : .89)
      if (beat % 2) hit(intro ? 'rim' : 'sd', cell, intro ? .38 : .6)
      if (!intro) hit('hh', cell, .19)
      hit(beat === 3 && !intro ? 'oh' : 'hh', cell + 2, .36)
    }
    if (fill) [12, 13, 14, 15].forEach((cell, n) => hit('sd', cell, .3 + n * .13))
    else if (i % 2) hit('rim', 15, .32)
  }
  return { length: 12 * bar, events, steps: 16, kit }
}

// A row is one bar. Write note starts and gates in sixteenths so the
// resulting phrases line up with the default drawing grid.
function notes(sound, rows) {
  const events = rows.flatMap((row, i) => row.flatMap(([cell, gate, velocity, ...pitches]) =>
    pitches.map(midi => ({ sound, midi, velocity, tick: i * bar + cell * step, duration: gate * step }))))
  return { length: rows.length * bar, events }
}

// C minor. Keep the common tones close as the bass moves beneath them.
const harmony = [
  [60, 63, 67, 70], [62, 65, 70], [63, 67, 70], [60, 65, 68],
]
const roots = [36, 34, 39, 29]
function keys() {
  return notes('velvet_keys', roots.map((_, i) => harmony.map((chord, beat) =>
    [beat * 4, i % 2 && beat === 1 ? 2 : 3, [.64, .51, .6, .54][beat], ...chord])))
}
function bass() {
  return notes('sub_drift', roots.map((_, i) => roots.flatMap((pitch, beat) =>
    i % 2 && beat === 3 ? [[12, 1, .55, pitch], [14, 2, .84, pitch + 12]]
      : [[beat * 4 + 1, 2, .85, pitch]])))
}
function lead() {
  const motif = [
    [[2, 2, .86, 79], [6, 1, .68, 77], [7, 3, .82, 75], [14, 2, .71, 72]],
    [[0, 3, .82, 75], [5, 2, .7, 74], [10, 3, .85, 79]],
    [[2, 2, .86, 79], [6, 2, .78, 82], [9, 3, .84, 79], [14, 2, .73, 80]],
    [[0, 3, .82, 79], [5, 2, .7, 77], [8, 4, .79, 75]],
  ]
  return notes('glass_pluck', [...motif, motif[0], motif[1],
    [[2, 3, .84, 79], [6, 2, .76, 77], [9, 3, .75, 75]],
    [[0, 3, .7, 75], [6, 2, .64, 74], [10, 6, .76, 72]]])
}

export async function nightTransit(name = 'Night Transit') {
  const song = createAudioProject(name)
  song.bpm = 124
  // This arrangement owns its instruments. Leave the factory presets and
  // every previously saved set unchanged.
  song.patches = song.patches.map(p=>p.slug==='velvet_keys' ? {
    ...p, name:'Glass Keys', design:glassRoom(),
    subEnabled:true, subShape:'sine', subOctave:-1, subLevel:.16,
    noiseEnabled:true, noiseColor:'pink', noiseLevel:.04,
    oscC:{...defaultOscillator('oscC'),enabled:true,octave:0,voices:1,level:.15,fm:1.45,ratio:2},
  } : p)
  song.markers = sections.map((name, i) => ({ id: uid(), name, tick: i * 4 * bar }))
  const rhythm = { id: uid(), name: 'Rhythm', collapsed: false }
  song.folders = [rhythm]
  const group = { id:uid(), name:'Rhythm bus', outputId:'master', volume:10 ** (-3/20), muted:false }
  song.buses = [group]
  Object.assign(song.master, {
    volume:10 ** (-2/20), reverbReturn:{volume:10 ** (-12/20)}, delayReturn:{volume:10 ** (-16/20)},
  })

  function channel(name, color, db, mix) {
    const track = { id: uid(), name, color, outputId: 'master', volume: 10 ** (db / 20),
      muted: false, solo: false, pan: 0, ...mix }
    song.tracks.push(track)
    return track
  }
  function part(name, source, color, db, phrase, placements, mix = {}) {
    const track = channel(name, color, db, mix)
    const pattern = { id: uid(), name: source + '.strudel', kind: phrase.kit ? 'drums' : 'notes',
      phrase, homeTrackId: track.id }
    song.patterns.push(pattern)
    for (const [startBar, offset = 0, length = 4] of placements) {
      const clip = newClip(uid(), pattern.id, track.id, (startBar - 1) * bar, length * bar)
      song.clips.push({ ...clip, offset: offset * bar })
    }
    return pattern.id
  }

  const pulse = part('Pulse Drums', 'Pulse groove', '#ffcb69', -6, drums(),
    [[1, 4], [5], [9], [13, 8]], { folderId: rhythm.id, outputId:group.id, eqGain:1.5, compression:.18 })
  const sub = part('Sub Bass', 'Sub ostinato', '#ed96ad', -9, bass(),
    [[5], [9], [13]], { folderId: rhythm.id, outputId:group.id, eqGain:1.5, compression:.18 })
  // The first placement of the active phrase is the Verse at bar 5.
  song.active = part('Glass Keys', 'Glass chords', '#73deca', -11.5, keys(),
    [[5], [9], [1], [13]], { pan: -.12, reverbSend: .28, delaySend:.12, eqGain:2.5, eqHz:1800, compression:.26 })
  song.lanes = [{
    id:uid(), targetId:song.tracks[2].id, parameter:'mixVolume',
    points:[.9,1.44,1.78,1.24,.76].map((value,i)=>({tick:4*i*bar,value,curve:i?'linear':'hold'})),
  }]
  part('Air Lead', 'Air motif', '#b49efb', -13, lead(), [[9], [13, 4]], { pan: .14 })
  const media = await nightRecordings(song.bpm)
  const vox = channel('Vocal Texture', '#87b9ff', -14, { pan: .28, reverbSend: .43 })
  const air = channel('Atmosphere', '#a1b0c6', -17, { pan: -.24, reverbSend: .36 })
  song.assets = media.map(m => m.asset)
  // Take 02 is the only one on the timeline. The others are available for
  // audition and comping without doubling the voice during playback.
  const [take2, phrases, room, rise, take1, take3] = media
  song.takes = [take1, take2, take3].map(({ asset }) => ({
    id: uid(), assetId: asset.id, trackId: vox.id, start: 4 * bar, offsetFrames: 0,
    frames: asset.frames, sampleRate: asset.sampleRate,
    tempoMap: [{ seconds: 0, cycle: 0, cps: song.bpm / 240 }],
  }))
  function place({ asset }, track, start, length, take) {
    const clip = newRegion(uid(), asset, track.id, (start - 1) * bar, song.bpm)
    if (take) clip.takeId = take.id
    // Keep bar boundaries exact when WAV duration rounds to a partial tick.
    song.clips.push({ ...clip, length: length * bar })
  }
  place(take2, vox, 5, 4, song.takes[1])
  place(phrases, vox, 9, 4)
  place(room, air, 1, 8)
  place(rise, air, 9, 8)
  song.open = [song.active, pulse, sub]
  validateSong(song)
  checkBackupLimits(song)
  return { song: checkLive(song), media }
}
