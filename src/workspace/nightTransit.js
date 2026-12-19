import { checkLive, createAudioProject, uid } from '../project.js'
import { newClip } from '../arrange/placements.js'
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

export function nightTransit(name = 'Night Transit') {
  const song = createAudioProject(name)
  song.bpm = 124
  song.markers = sections.map((name, i) => ({ id: uid(), name, tick: i * 4 * bar }))
  const rhythm = { id: uid(), name: 'Rhythm', collapsed: false }
  song.folders = [rhythm]

  function part(channel, source, color, db, phrase, placements, mix = {}) {
    const track = { id: uid(), name: channel, color, outputId: 'master', volume: 10 ** (db / 20),
      muted: false, solo: false, pan: 0, ...mix }
    const pattern = { id: uid(), name: source + '.strudel', kind: phrase.kit ? 'drums' : 'notes',
      phrase, homeTrackId: track.id }
    song.tracks.push(track)
    song.patterns.push(pattern)
    for (const [startBar, offset = 0, length = 4] of placements) {
      const clip = newClip(uid(), pattern.id, track.id, (startBar - 1) * bar, length * bar)
      song.clips.push({ ...clip, offset: offset * bar })
    }
    return pattern.id
  }

  const pulse = part('Pulse Drums', 'Pulse groove', '#ffcb69', -6, drums(),
    [[1, 4], [5], [9], [13, 8]], { folderId: rhythm.id })
  const sub = part('Sub Bass', 'Sub ostinato', '#ed96ad', -9, bass(),
    [[5], [9], [13]], { folderId: rhythm.id })
  // The first placement of the active phrase is the Verse at bar 5.
  song.active = part('Glass Keys', 'Glass chords', '#73deca', -11.5, keys(),
    [[5], [9], [1], [13]], { pan: -.12, reverbSend: .28 })
  part('Air Lead', 'Air motif', '#b49efb', -13, lead(), [[9], [13, 4]], { pan: .14 })
  // Use local synth voices for the two texture lanes so the demo remains
  // editable and a plain project backup contains everything needed to play.
  part('Vocal Texture', 'Vox phrases', '#87b9ff', -14, notes('flute', [
    [[2, 6, .66, 67], [10, 5, .76, 70]], [[0, 7, .7, 72]],
    [[5, 5, .64, 65], [11, 4, .66, 68]], [[0, 8, .78, 67]],
    [[0, 9, .65, 72]], [[5, 3, .74, 70], [9, 6, .78, 67]],
    [[0, 8, .76, 63]], [[8, 4, .68, 67], [12, 4, .63, 65]],
  ]), [[5], [9, 4]], { pan: .28, reverbSend: .43 })
  const air = [48, 55, 51, 53, 48, 55, 58, 53, 60, 63, 67, 68, 67, 63, 60, 48]
  part('Atmosphere', 'Room air', '#a1b0c6', -17,
    notes('pad', air.map(pitch => [[0, 16, .68, pitch]])),
    [[1, 0, 8], [9, 8, 8]], { pan: -.24, reverbSend: .36 })
  song.open = [song.active, pulse, sub]
  validateSong(song)
  checkBackupLimits(song)
  return checkLive(song)
}
