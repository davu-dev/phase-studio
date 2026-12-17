import { buildScore } from './buildScore.js'
import { compileSources } from '../engine-patterns.js'

export const compileScore = (song, logTarget, samples) => buildScore(song, logTarget, samples, compileSources)
