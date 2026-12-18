import { buildScore } from './buildScore.js'
import { checkProfile } from '../strudel/profile.js'

export async function compileScore(song, logTarget, samples) {
  // Generated composition checks can supply a bare score. A saved project's
  // explicit pin must match the bundled language before any code runs.
  if ('profile' in song || 'runtimePin' in song) checkProfile(song.profile, song.runtimePin)
  return buildScore(song, logTarget, samples)
}
