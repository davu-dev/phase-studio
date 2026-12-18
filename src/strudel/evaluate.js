import { checkProfile } from './profile.js'
import { checkCodeLimits } from '../studio/song.js'

export function connect(worker, signal, samples, code) {
  signal.throwIfAborted()
  const { port1: port, port2 } = new MessageChannel()
  worker.postMessage({ code, port: port2 }, [port2])
  let closed
  const close = (reason) => {
    if (closed) return
    closed = reason instanceof Error ? reason : new Error('Pattern worker closed.')
    port.close()
    worker.terminate()
  }
  signal.addEventListener('abort', close, { once: true })
  worker.on?.('error', (error) => worker.onerror?.(error))

  let serial = Promise.resolve()
  function request(data) {
    const response = serial.then(() => send(data))
    serial = response.catch(() => {})
    return response
  }

  function send(data) {
    signal.throwIfAborted()
    if (closed) throw closed
    return new Promise((resolve, reject) => {
      let approvedOrchestra
      const visual = data.paint || data.hydraFrame
      let remaining = visual ? 1000 : 8000,
        started,
        timeout,
        waiting = 0,
        finished = false
      function resume() {
        started = performance.now()
        timeout = setTimeout(
          () => {
            // The private channel is serial. A late bitmap must never be
            // interpreted as the response to a subsequent clock request.
            const error = new Error(visual
              ? 'Visual callback timed out. Check your drawing code and press Play again.'
              : 'Pattern timed out. Check for infinite loops or very dense sequences.')
            close(error)
            finish(reject, error)
          },
          remaining,
        )
      }
      resume()
      const abort = () => finish(reject, signal.reason)
      function finish(done, value) {
        finished = true
        signal.removeEventListener('abort', abort)
        clearTimeout(timeout)
        port.onmessage = worker.onerror = null
        done(value)
      }
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = (e) => finish(reject, new Error(e.message || 'Unable to load the Strudel engine.'))
      port.onmessage = async ({ data }) => {
        if (data.sampleRequest) {
          const { run, id, spec, base, reset, orchestra } = data.sampleRequest
          if (!samples || samples.generation !== run) {
            port.postMessage({ sampleResponse: { run, id, error: 'A matching sample host is required.' } })
            return
          }
          // Count JavaScript time separately from permission, I/O and decode.
          if (!waiting++) {
            clearTimeout(timeout)
            remaining -= performance.now() - started
          }
          let error
          try {
            if (orchestra) {
              if (!samples.loadOrc) throw Error('This session cannot review remote orchestras.')
              approvedOrchestra = await samples.loadOrc(spec)
            } else if (reset) samples.resetLoadedSounds()
            else await samples.registerSamples(spec, base)
          } catch (cause) {
            error = cause.message
          }
          if (finished || signal.aborted) return
          if (!--waiting) resume()
          port.postMessage({ sampleResponse: { run, id, error } })
          return
        }
        if (data.error != null) {
          finish(
            reject,
            Object.assign(new Error(data.error), { fileId: data.fileId, line: data.line, diagnostic: data.diagnostic }),
          )
        } else {
          // Grant only this compilation the reviewed bytes. The language
          // worker receives a success flag and cannot inspect or alter them.
          const config = data.result?.csound
          if (config && approvedOrchestra) {
            config.orchestra = approvedOrchestra + '\n' + config.orchestra
            if (new TextEncoder().encode(config.orchestra.trimEnd()).length > 65536)
              return finish(reject, Error('Keep all Csound orchestra text within 64 KiB.'))
          }
          finish(resolve, data.result)
        }
      }
      port.postMessage(data)
    })
  }

  return {
    request,
    port,
    close() {
      signal.removeEventListener('abort', close)
      close()
    },
  }
}

// Data URLs give each browser candidate a new opaque origin. Only the private
// channel carries replies. Direct postMessage calls from code are ignored.
const boot = `onmessage=async ({data:{code,port}})=>{
  onmessage=null
  try {
    const module=await import('data:text/javascript,'+encodeURIComponent(code+'\\n//# sourceURL=phase-strudel-runtime.mjs'))
    module.start(port)
  } catch(error) { port.postMessage({error:error.message}) }
}`
async function startNode(signal, samples, profile) {
  const threads = 'node:worker_threads'
  const { Worker } = await import(/* @vite-ignore */ threads)
  signal.throwIfAborted()
  const url = new URL('./node-worker.js', import.meta.url)
  return connect(new Worker(url, { workerData: profile }), signal, samples)
}

export async function startLanguage(signal, samples) {
  if (!import.meta.env) return startNode(signal, samples, 'strudel')
  const { default: code } = await import('virtual:strudel-language')
  signal.throwIfAborted()
  return connect(
    new Worker('data:text/javascript,' + encodeURIComponent(boot), { type: 'module' }),
    signal,
    samples,
    code,
  )
}

export function createRuntime(profile, pin, ports = {}) {
  checkProfile(profile, pin)
  let current,
    previous,
    pending,
    disposed = false
  return {
    async evaluate(source, run = {}) {
      if (disposed) throw Error('Runtime disposed.')
      pending?.abort()
      const controller = (pending = new AbortController())
      const signal = run.signal ? AbortSignal.any([controller.signal, run.signal]) : controller.signal
      const files = typeof source === 'string' ? [{ id: 'set', name: 'set.strudel', source }] : source
      const patterns = files.map(({ id, name, source, code }, index) => ({
        id: id ?? String(index),
        name: name ?? 'File ' + (index + 1),
        kind: 'code',
        source: source ?? code,
      }))
      try {
        checkCodeLimits(patterns.map((f) => f.source))
        signal.throwIfAborted()
        const session = !import.meta.env
          ? await startNode(signal, ports.samples, profile)
          : profile === 'strudel'
            ? await startLanguage(signal, ports.samples)
            : connect(
                new Worker(new URL('../engine-worker.js', import.meta.url), { type: 'module' }),
                signal,
                ports.samples,
              )
        const song = { profile, runtimePin: pin, patterns, mode: 'live', bpm: run.bpm ?? 120 }
        const result = await session.request({ song, run: run.generation ?? ports.samples?.generation })
        signal.throwIfAborted()
        if (current?.validated) previous = current
        else current?.controller.abort()
        pending = null
        current = { controller, session }
        return result
      } catch (error) {
        if (pending === controller) pending = null
        controller.abort()
        throw error
      }
    },
    async query(arc) {
      if (!current) throw Error('No evaluated set.')
      const active = current
      try {
        const result =
          profile === 'strudel'
            ? await active.session.request({ arc })
            : { events: await active.session.request({ range: { start: arc.start * 3840, end: arc.end * 3840 } }) }
        if (current === active) {
          active.validated = true
          previous?.controller.abort()
          previous = null
        }
        return result
      } catch (error) {
        if (current === active && !active.validated) {
          active.controller.abort()
          current = previous
          previous = null
        }
        throw error
      }
    },
    dispose() {
      disposed = true
      current?.controller.abort()
      pending?.abort()
      previous?.controller.abort()
      current = previous = pending = null
    },
  }
}
