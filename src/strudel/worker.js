import { createClock } from './clock.js'
import { serve } from '../worker-port.js'
import { compileSet } from './modules.js'

export function start(port) {
  serve(port, { createClock, compileSources: compileSet })
}
