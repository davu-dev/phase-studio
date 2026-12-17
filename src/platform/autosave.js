import { materialize, originals } from '../sampler/dependencies.js'

// Compare immutable snapshots from this tab only. Another tab's additions
// never appear as deletes, and selection changes don't create checkpoints.
function changesSince(before, after) {
  const changes = []
  const old = new Map(before.studio.projects.map(p => [p.id, p]))
  const drafts = new Map(before.drafts.map(d => [d.projectId, d]))
  const pending = new Map(after.drafts.map(d => [d.projectId, d]))
  for (const song of after.studio.projects) {
    const id = song.id
    const previous = old.get(id), draft = pending.get(id), prior = drafts.get(id)
    old.delete(id)
    if (previous === song && draft === prior) continue
    const change = { id, previousRevision: previous?.revision, previousToken: prior?.token }
    if (song.revision !== previous?.revision) change.song = song
    else if (previous !== song) change.selection = song
    if (draft !== prior) change.draft = draft || null
    changes.push(change)
  }
  for (const [id, song] of old)
    changes.push({ id, previousRevision: song.revision, previousToken: drafts.get(id)?.token, remove: true })
  return changes
}

export function autosave(store, initial, report) {
  let written = initial, latest = initial, running, timer, error
  // Keep media outside history snapshots. Stage by immutable hash so a
  // conflict fork, retry or redo can still reach an uncommitted recording.
  const pending = new Map()
  async function readAsset(id) {
    return pending.has(id) ? materialize(pending.get(id).bytes.slice()) : store?.readAsset(id)
  }
  async function drain() {
    try {
      while (latest !== written && !timer) {
        const next = latest
        const current = next.studio.current
        const changes = changesSince(written, next)
        const batch = new Set()
        for (const { song, selection } of changes) {
          for (const id of originals(song || selection).keys())
            if (pending.has(id)) batch.add(pending.get(id))
        }
        await store.write(changes, written.studio.current === current ? undefined : current, [...batch])
        for (const entry of batch) if (pending.get(entry.id) === entry) pending.delete(entry.id)
        written = next
      }
      if (written === latest) report({ saved: true })
    } catch (e) {
      error = e
      report({ error })
    } finally {
      running = null
    }
  }

  function flush() {
    clearTimeout(timer)
    timer = null
    if (!store || error || latest === written) return
    return running || (running = drain())
  }
  return {
    flush, readAsset,
    pendingSongs() {
      return new Set(changesSince(written, latest)
        .filter(change => change.song || change.draft !== undefined ||
          [...originals(change.selection).keys()].some(id => pending.has(id)))
        .map(change => change.id))
    },
    stage(studio, drafts, manual, dragging, media = []) {
      for (const { asset, bytes } of media)
        pending.set(asset.id, { id: asset.id, bytes })
      latest = { studio, drafts }
      if (manual) error = null
      if (!store || error) return
      report({ saved: false })
      clearTimeout(timer)
      if (!manual && dragging) timer = setTimeout(flush, 400)
      else flush()
    },
    // Called only after a failed compare-and-swap, when the user explicitly
    // chooses a fork. Keep every other project's unacknowledged changes.
    leaveOriginal(id) {
      if (error?.conflict !== id) throw Error('No conflict to resolve.')
      written = {
        studio: { ...written.studio, projects: written.studio.projects.filter(p => p.id !== id) },
        drafts: written.drafts.filter(d => d.projectId !== id),
      }
      error = null
    },
  }
}
