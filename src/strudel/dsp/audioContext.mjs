// Phase adapter. A transaction is synchronous: all samples and processors
// are ready before a note is scheduled. Ended handlers use captured nodes,
// never this scope. No new context is created or closed upon entry or exit.
let current
export function withController(controller, schedule) {
  const previous = current
  current = controller
  try {
    return schedule()
  } finally {
    current = previous
  }
}

export function getSuperdoughAudioController() {
  if (!current) throw Error('No active audio graph.')
  return current
}

export function getAudioContext() {
  return getSuperdoughAudioController().audioContext
}
