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
  let program, samples, requestId = 0
  const waiting = new Map()
  function samplePort(run) {
    let closed = false
    const registrations = []
    function request(spec, base, reset = false) {
      if (closed) throw Error('Register samples during evaluation, before querying the pattern.')
      if (registrations.length >= 128) throw Error('Too many sample registrations.')
      const id = ++requestId
      const pending = new Promise((resolve, reject) => {
        if (waiting.size >= 16) throw Error('Too many concurrent sample registrations.')
        if (JSON.stringify([spec,base]).length > 4_000_000) throw Error('Sample registration is too large.')
        port.postMessage({ sampleRequest: { run, id, spec, base, reset } })
        waiting.set(id, { run, resolve, reject })
      })
      // Aliases and callbacks bypass the transpiler's automatic await.
      // Observe rejections even for promises that user code discards.
      registrations.push(pending.catch(error => error))
      return pending
    }
    async function finish() {
      for (const pending of registrations) {
        const failure = await pending
        if (failure) throw failure
      }
      closed = true
    }
    return { registerSamples: request, resetLoadedSounds: () => request(null,null,true), finish }
  }
  port.onmessage = async ({ data }) => {
    if (data.sampleResponse) {
      const { id, run, error } = data.sampleResponse
      const slot = waiting.get(id)
      if (slot?.run !== run) return
      waiting.delete(id)
      if (error) slot.reject(Error(error))
      else slot.resolve()
      return
    }
    try {
      if (data.composition) {
        const { song, trace, range } = data.composition
        const result = trace ? await exportPlayed(trace, range, song) : await exportScore(song, range)
        port.postMessage({ result })
      } else if (data.song) {
        samples = samplePort(data.run)
        program = await compileScore(data.song, logTarget, samples)
        await samples.finish()
        port.postMessage({ result: { bpm: program.bpm, tempoFileId: program.tempoFileId } })
      } else if (data.sampleNames) {
        samples.registry = new Set(data.sampleNames)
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
