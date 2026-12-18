// A node may never move from its originating Web Audio context. Avoid
// upstream's process-wide pool and retire each node with its note.
import { releaseAudioNode } from './helpers.mjs'
export const getNodeFromPool = (_key, factory) => factory()
export const releaseNodeToPool = node => releaseAudioNode(node)
