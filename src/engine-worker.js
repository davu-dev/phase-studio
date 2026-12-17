import { exportScore, exportPlayed } from './visual/exportScore.js'
import { compileSources, compilePatterns } from './engine-patterns.js'
import { serve } from './worker-port.js'

self.onmessage = ({ ports: [port] }) => {
  self.onmessage = null
  serve(port, {compileSources, compilePatterns, exportScore, exportPlayed})
}
