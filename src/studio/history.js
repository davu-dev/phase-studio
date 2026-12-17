import { applyBatch, select } from './edits.js'

export function historyFor(song) {
  const past = [], future = []
  let current = song, gesture
  function travel(from, to) {
    gesture = undefined
    if (!from.length) return current
    const snapshot = from.at(-1)
    const revision = current.revision + 1
    if (!Number.isSafeInteger(revision)) throw Error('Invalid revision.')
    // Keep the current editor and sound selection on non-structural edits.
    const sameIds = group => snapshot[group].length === current[group].length &&
      snapshot[group].every((row, i) => row.id === current[group][i].id)
    const next = { ...snapshot, revision }
    if (sameIds('patterns')) {
      next.open = current.open
      next.active = current.active
    }
    if (sameIds('patches') && sameIds('instruments')) next.sound = current.sound
    from.pop()
    to.push(current)
    current = next
    return current
  }
  return {
    get current() { return current },
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    select(selection) {
      current = select(current, selection)
      gesture = undefined
      return current
    },
    dispatch(batch) {
      const next = applyBatch(current, batch)
      if (batch.gesture == null || gesture !== batch.gesture) {
        // Repair writes immutable bytes, so undo must remember the observed
        // missing state locally, even if the document once had a valid link.
        const repair = batch.edits.find(e=>e.type==='sampleLocks' && e.relinkId)
        const locks = current.sampleLocks
        if (repair && locks?.hits.some(h=>h.digest===repair.relinkId) && !locks.detached.includes(repair.relinkId)) {
          past.push({...current,sampleLocks:{...locks,detached:[...locks.detached,repair.relinkId]}})
        } else past.push(current)
        if (past.length > 100) past.shift()
      }
      gesture = batch.gesture
      future.length = 0
      current = next
      return current
    },
    endGesture() { gesture = undefined },
    undo: () => travel(past, future),
    redo: () => travel(future, past),
  }
}
