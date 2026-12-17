import { exportScore, exportPlayed } from './visual/exportScore.js'
import { compileScore } from './studio/score.js'
import { compilePatterns, addWindowEvent } from './engine-patterns.js'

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
      if (data.composition) {
        const { song, trace, range } = data.composition
        const result = trace ? await exportPlayed(trace, range) : await exportScore(song, range)
        port.postMessage({ result })
      } else if (data.song) {
        program = await compileScore(data.song, logTarget)
        port.postMessage({ result: { bpm: program.bpm, tempoFileId: program.tempoFileId } })
      } else if (data.windows) {
        // Batch rapid wraps in one trip with the same total density guard.
        const combined = []
        const batches = data.windows.map(({ range, resume }) => {
          const events = program.events(range, resume)
          for (const event of events) addWindowEvent(combined, event)
          return events
        })
        port.postMessage({ result: batches })
      } else if (data.range) {
        port.postMessage({ result: program.events(data.range, data.resume) })
      } else if (data.files) {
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
