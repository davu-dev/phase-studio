import { addWindowEvent } from './query-program.js'
import { buildScore } from './studio/buildScore.js'

export function serve(port, { createClock, compileSources, compilePatterns, exportScore, exportPlayed }) {
  // Strudel publishes diagnostics by dispatching events on "document".
  // Supply just an event sink, with no browser DOM or main thread references.
  const logTarget = (globalThis.document = new EventTarget())
  let program, clock, samples, requestId = 0
  const waiting = new Map()
  function samplePort(run) {
    let closed = false
    const registrations = []
    function request(spec, base, kind = 'samples') {
      if (closed) throw Error('Register samples during evaluation, before querying the pattern.')
      if (registrations.length >= 128) throw Error('Too many sample registrations.')
      const id = ++requestId
      const pending = new Promise((resolve, reject) => {
        if (waiting.size >= 16) throw Error('Too many concurrent sample registrations.')
        if (JSON.stringify([spec,base]).length > 4_000_000) throw Error('Sample registration is too large.')
        port.postMessage({ sampleRequest: {
          run, id, spec, base, reset: kind === 'reset', orchestra: kind === 'orchestra',
        } })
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
    return {
      registerSamples: (spec, base) => request(spec, base),
      resetLoadedSounds: () => request(null, null, 'reset'),
      loadOrc: url => request(url, null, 'orchestra'),
      finish,
    }
  }
  port.onmessage = async ({ data }) => {
    if (data.commit) {
      clock?.dispatch(data.commit)
      // Preflight discards use one-way messages. Only transport requests
      // need confirmation, after all synchronous onSchedule calls return.
      if (data.acknowledge) port.postMessage({ result: true })
      return
    }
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
        program = await buildScore(data.song, logTarget, samples, compileSources)
        await samples.finish()
        if (program.language && data.song.mode === 'live')
          clock = createClock(program.language, data.song, samples, data.run)
        const language = program.language
        port.postMessage({ result: {
          bpm: program.bpm, tempoFileId: program.tempoFileId,
          ...(language && { layers:language.layers }),
          ...(clock && language?.interactive && { interactive:language.interactive }),
          ...(language?.csound && {csound:language.csound}),
          ...(clock && language?.hydra && { hydra:language.hydra }),
        } })
      } else if (data.paint && clock) {
        const result = program.language.paint(data.paint)
        port.postMessage({ result }, [result])
      } else if (data.hydraFrame && clock) {
        port.postMessage({ result: program.language.hydraFrame(data.hydraFrame) })
      } else if (data.timing) {
        port.postMessage({ result: clock.query(data.timing) })
      } else if (data.arc) {
        port.postMessage({ result:program.language.query(data.arc) })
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
      port.postMessage({ error: error?.message || String(error), fileId: error?.fileId, line: error?.line, ...(error?.diagnostic && {diagnostic:error.diagnostic}) })
    }
  }
}
