// Strudel prebake 507c85a9a1220dbd11574ce44e5c33785e6cb224 (AGPL-3.0-or-later).
// Path metadata only. See THIRD_PARTY_NOTICES.txt and tests/compat/reference.lock.json.
export const cdn = 'https://strudel.b-cdn.net/'
export const manifests = [
  ['piano.json', 'piano/', '635d7ca83500996eaf971db5e599008b730ea91f43bdeb040986806c3c04b824'],
  ['vcsl.json', 'VCSL/', 'e4b96ea8e57a94c9797a8251f166482ffa78b9ff9702e2716a97679069ab6e78'],
  ['tidal-drum-machines.json', 'tidal-drum-machines/machines/', '0651f9335be81b75347ef4392ad3e20520c9935681d91092927f41669f240c94'],
  ['uzu-drumkit.json', 'uzu-drumkit/', '212559ef6c856ab5e8b4357ca6ebc4085562885cccd407e259b7fd662a18ec04'],
  ['uzu-wavetables.json', 'uzu-wavetables/', 'c5c7ab0786ee1362c20ddfc944269a5bd427e9bcc7ff1c2bbd94a0f7a09f5add'],
  ['mridangam.json', 'mrid/', '1b73ffc8e25d15d841ae9fc06a0e4d14cf2d0bc5cf0fb0e4485264f4f896945c'],
  ['tidal-drum-machines-alias.json', '', '2de712d34fa998ab7a9bc0811175dfe8f77334ba5b5a1708b2c119c873c8797e'],
]

// Preserve the original text so bundled maps and downloaded maps pass
// through the same revision and backup checks.
export async function bundledManifest(url, revision) {
  const match = manifests.find(([file,,hash]) => url === cdn + file && hash === revision)
  if (!match) return
  const { default: maps } = await import('./defaultManifests.js')
  return maps[match[0]]
}

export const dirt = {
  casio: ['casio/high.wav', 'casio/low.wav', 'casio/noise.wav'],
  crow: ['crow/000_crow.wav', 'crow/001_crow2.wav', 'crow/002_crow3.wav', 'crow/003_crow4.wav'],
  insect: ['insect/000_everglades_conehead.wav', 'insect/001_robust_shieldback.wav', 'insect/002_seashore_meadow_katydid.wav'],
  wind: ['wind/000_wind1.wav', 'wind/001_wind10.wav', 'wind/002_wind2.wav', 'wind/003_wind3.wav', 'wind/004_wind4.wav', 'wind/005_wind5.wav', 'wind/006_wind6.wav', 'wind/007_wind7.wav', 'wind/008_wind8.wav', 'wind/009_wind9.wav'],
  jazz: ['jazz/000_BD.wav', 'jazz/001_CB.wav', 'jazz/002_FX.wav', 'jazz/003_HH.wav', 'jazz/004_OH.wav', 'jazz/005_P1.wav', 'jazz/006_P2.wav', 'jazz/007_SN.wav'],
  metal: ['metal/000_0.wav', 'metal/001_1.wav', 'metal/002_2.wav', 'metal/003_3.wav', 'metal/004_4.wav', 'metal/005_5.wav', 'metal/006_6.wav', 'metal/007_7.wav', 'metal/008_8.wav', 'metal/009_9.wav'],
  east: ['east/000_nipon_wood_block.wav', 'east/001_ohkawa_mute.wav', 'east/002_ohkawa_open.wav', 'east/003_shime_hi.wav', 'east/004_shime_hi_2.wav', 'east/005_shime_mute.wav', 'east/006_taiko_1.wav', 'east/007_taiko_2.wav', 'east/008_taiko_3.wav'],
  space: ['space/000_0.wav', 'space/001_1.wav', 'space/002_11.wav', 'space/003_12.wav', 'space/004_13.wav', 'space/005_14.wav', 'space/006_15.wav', 'space/007_16.wav', 'space/008_17.wav', 'space/009_18.wav', 'space/010_2.wav', 'space/011_3.wav', 'space/012_4.wav', 'space/013_5.wav', 'space/014_6.wav', 'space/015_7.wav', 'space/016_8.wav', 'space/017_9.wav'],
  numbers: ['numbers/0.wav', 'numbers/1.wav', 'numbers/2.wav', 'numbers/3.wav', 'numbers/4.wav', 'numbers/5.wav', 'numbers/6.wav', 'numbers/7.wav', 'numbers/8.wav'],
  num: ['num/00.wav', 'num/01.wav', 'num/02.wav', 'num/03.wav', 'num/04.wav', 'num/05.wav', 'num/06.wav', 'num/07.wav', 'num/08.wav', 'num/09.wav', 'num/10.wav', 'num/11.wav', 'num/12.wav', 'num/13.wav', 'num/14.wav', 'num/15.wav', 'num/16.wav', 'num/17.wav', 'num/18.wav', 'num/19.wav', 'num/20.wav'],
}
