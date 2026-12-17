import { compilePatterns } from './engine-patterns.js'

// Evaluate only following an explicit playback or export action. The worker
// keeps accidental infinite loops out of the UI and has no access to the DOM.
// Like the Strudel REPL, this runs JavaScript. Use trusted source code only.
self.onmessage = ({ ports: [port] }) => {
  self.onmessage = null
  // Strudel publishes diagnostics by dispatching events on "document".
  // Supply just an event sink, with no browser DOM or main thread references.
  const logTarget = (self.document = new EventTarget())
  let program
  port.onmessage = async ({ data }) => {
    try {
      if (data.files) {
        program = await compilePatterns(data.files, data.bpm, logTarget)
        port.postMessage({ result: program.bpm })
      } else {
        port.postMessage({ result: program.query(data.from, data.to, data.resume) })
      }
    } catch (error) {
      port.postMessage({ error: error?.message || String(error), fileId: error?.fileId, line: error?.line })
    }
  }
}
