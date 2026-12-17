// Only phase and speed cross tabs. No project data or device context is
// exposed to the shared worker. Joining never starts an additional timer
// that can trigger notes in this page.
export function joinClock(signal) {
  if (typeof SharedWorker === 'undefined') throw Error('Tab sync requires SharedWorker in this browser.')
  const worker = new SharedWorker(new URL('./tab-clock-worker.js', import.meta.url), { type: 'module' })
  const { port } = worker
  return new Promise((resolve, reject) => {
    let last = performance.now(),
      state,
      failed
    const fail = () => {
      failed = Error('Shared clock disconnected. Stop and rejoin tab sync.')
      reject(failed)
    }
    const timeout = setTimeout(fail, 3000)
    const close = () => {
      clearTimeout(timeout)
      port.postMessage({ leave: true })
      port.close()
      reject(signal.reason)
    }
    signal.addEventListener('abort', close, { once: true })
    worker.onerror = port.onmessageerror = fail
    port.onmessage = ({ data }) => {
      clearTimeout(timeout)
      state = data
      last = performance.now()
      resolve({
        get state() {
          return state
        },
        commit(anchor) {
          port.postMessage({ anchor })
        },
        check() {
          if (failed || performance.now() - last > 3000) throw failed ?? Error('Shared clock lost. Rejoin tab sync.')
          port.postMessage({ alive: true })
        },
      })
    }
    port.postMessage({ join: true })
  })
}
