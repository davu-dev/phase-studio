// Both live outputs belong to one music session. On iOS an "auto" session
// can advance the Web Audio clock normally while the Ring/Silent switch
// silences the speakers. Request playback before creating the first context.
let context
const outputs = new Map()

function setSessionType(type) {
  try {
    const session = navigator.audioSession
    if (session && session.type !== type) session.type = type
  } catch {
    // Some embedded browsers expose the property but disallow changing it.
  }
}

export function liveContext(output) {
  setSessionType('playback')
  if (!context || context.state === 'closed') {
    context = new AudioContext({ latencyHint: 'interactive' })
  }
  clearTimeout(outputs.get(output))
  outputs.set(output, null)
  return context
}

// Release the playback category after the last output fades. Previewing a
// patch and playing a project can overlap and either one may stop first.
export function releaseAudio(output, fadeMs = 100) {
  if (!outputs.has(output)) return
  clearTimeout(outputs.get(output))
  const timer = setTimeout(() => {
    outputs.delete(output)
    if (!outputs.size) setSessionType('auto')
  }, fadeMs)
  outputs.set(output, timer)
}

// A touch may only grant permission on release. Also retry on returning to
// the tab after an interruption, without ever starting audio in an idle tab.
export function recoverAudio() {
  if (!outputs.size || document.hidden || context.state === 'closed') return
  setSessionType('playback')
  if (context.state !== 'running') context.resume().catch(() => {})
}

export async function startTransport(ctx, signal) {
  signal.throwIfAborted()
  if (ctx.state === 'running') return
  // Safari may leave resume() pending until another gesture. Allow Stop to
  // cancel startup and give the musician another chance to press Play.
  return new Promise((resolve, reject) => {
    const cancel = () => finish(signal.reason)
    const check = () => {
      if (ctx.state === 'running') finish()
    }
    const timer = setTimeout(() => finish(new Error('Audio is paused. Tap Play to try again.')), 3000)
    function finish(error) {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      ctx.removeEventListener('statechange', check)
      if (error) reject(error)
      else resolve()
    }
    signal.addEventListener('abort', cancel, { once: true })
    ctx.addEventListener('statechange', check)
    ctx.resume().then(check, finish)
  })
}
