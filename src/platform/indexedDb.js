const tables = ['projects', 'assets', 'revisions', 'drafts', 'metadata']

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function indexedDb() {
  const opening = indexedDB.open('phase-studio', 1)
  opening.onupgradeneeded = () => {
    for (const name of tables) opening.result.createObjectStore(name)
  }
  const db = await request(opening)
  db.onversionchange = () => db.close()

  // Only await IndexedDB requests inside a transaction. A request succeeding
  // is not a commit, e.g. quota checks can still abort the whole transaction.
  async function transact(mode, run, scope = tables) {
    const tx = db.transaction(scope, mode)
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error || Error('Storage transaction interrupted.'))
    })
    const table = name => tx.objectStore(name)
    async function put(name,key,value) {
      const store = table(name)
      if (value instanceof Blob) {
        // WebKit can reject Blob storage outright. Materialize only this
        // immutable original, keeping a native request pending until ready.
        // Continue in a request's success task, where IDB permits writes.
        let bytes, error
        value.arrayBuffer().then(buffer=>{bytes = new Uint8Array(buffer)},cause=>{error = cause})
        while (!bytes && !error) await request(store.getKey(key))
        if (error) throw error
        value = bytes
      }
      return request(store.put(value,key))
    }
    try {
      const result = await run({
        get: (name, key) => request(table(name).get(key)),
        all: name => request(table(name).getAll()),
        keys: name => request(table(name).getAllKeys()),
        put,
        remove: (name, key) => request(table(name).delete(key)),
        revisions: id => request(table('revisions').getAllKeys(IDBKeyRange.bound([id, 0], [id, Infinity]))),
      })
      await done
      return result
    } catch (error) {
      try { tx.abort() } catch {}
      await done.catch(() => {})
      throw error
    }
  }
  return {
    read: run => transact('readonly', run),
    readAsset: hash => transact('readonly', tx => tx.get('assets', hash), ['assets']),
    write: run => transact('readwrite', run),
    close: () => db.close(),
  }
}
