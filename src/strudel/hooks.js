// A monotonically advancing live frontier. The id includes a stack ordinal
// because two identical haps at the same rational onset are two outputs.
export function commitWindow(run, { events, start, end, speculative }) {
  if (speculative || run.signal?.aborted || run.offline) return
  start = Math.max(start, run.committed ?? -Infinity)
  if (start >= end) return
  const seen = new Set()
  for (const event of events) {
    if (
      event.start < start - 1e-9 ||
      event.start >= end - 1e-9 ||
      event.generation !== run.generation ||
      event.elapsed ||
      seen.has(event.id)
    )
      continue
    seen.add(event.id)
    run.send(event)
  }
  run.committed = end
}

// Closures and Hap instances never leave the owning worker. Delivery is
// separate from queries and never posts on the request/reply channel.
export function hooks(language) {
  const pending = new Map()
  return {
    keep(id, hap, cps) {
      if (pending.size >= 65536) throw Error('More than 65,536 pending Strudel callbacks.')
      pending.set(id, { hap, cps })
    },
    dispatch({ ids, now, origin }) {
      for (const [id, start] of ids) {
        const entry = pending.get(id)
        pending.delete(id)
        if (!entry || start == null) continue
        const { hap, cps } = entry
        language.setClock(+hap.part.begin, cps, now)
        try {
          hap.context.onSchedule(hap, origin + start, cps)
        } catch (error) {
          console.error('Strudel scheduler callback:', error)
        }
      }
    },
  }
}
