// Exercise the same transactions against an isolated copy-on-write map.
export function memoryStore() {
  let data = new Map(), tail = Promise.resolve(), interrupt = false
  function transact(run, writing) {
    const result = tail.then(async () => {
      const next = structuredClone(data)
      function table(name) {
        if (!next.has(name)) next.set(name, new Map())
        return next.get(name)
      }
      const keys = name => Array.from(table(name).keys(), key => JSON.parse(key))
      const value = await run({
        get: (name, key) => structuredClone(table(name).get(JSON.stringify(key))),
        all: name => structuredClone([...table(name).values()]),
        keys,
        put: (name, key, item) => table(name).set(JSON.stringify(key), structuredClone(item)),
        remove: (name, key) => table(name).delete(JSON.stringify(key)),
        revisions: id => keys('revisions').filter(([project]) => project === id).sort((a, b) => a[1] - b[1]),
      })
      if (writing && interrupt) {
        interrupt = false
        throw Error('Interrupted')
      }
      if (writing) data = next
      return value
    })
    tail = result.catch(() => {})
    return result
  }
  return {
    read: run => transact(run, false),
    write: run => transact(run, true),
    interrupt() { interrupt = true },
  }
}
