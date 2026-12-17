import { createClock } from './clock.js'
// Test runner for trusted fixtures only. Node workers have filesystem access.
import { parentPort, workerData } from 'node:worker_threads'
import { serve } from '../worker-port.js'

const compileSources =
  workerData === 'phase'
    ? (await import('../engine-patterns.js')).compileSources
    : (await import('./modules.js')).compileSet
parentPort.once('message', ({ port }) => serve(port, { createClock, compileSources }))
