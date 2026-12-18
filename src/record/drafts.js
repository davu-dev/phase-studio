// A take is recoverable before there is a project revision or WAV hash.
// Keep PCM out of the studio's code drafts and autosave transactions.
let opening
export function openDrafts() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('phase-recordings', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('takes').createIndex('project', 'projectId')
      request.result.createObjectStore('chunks')
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); opening = undefined }
      db.onclose = () => { opening = undefined }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => {
    opening = undefined
    throw error
  })
  return opening
}

async function transact(mode, run) {
  const db = await openDrafts()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['takes', 'chunks'], mode)
    tx.onabort = () => reject(tx.error || Error('Could not save the take.'))
    try {
      const requests = run(tx.objectStore('takes'), tx.objectStore('chunks'))
      tx.oncomplete = () => resolve(requests.map(r => r.result))
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

const range = id => IDBKeyRange.bound([id, 0], [id, Infinity])

// A second tab may view the same project. Never let recovery delete a
// recording still being written. The browser releases this lock on a crash.
const lockName = id => 'phase-recording-' + id
export function protectDraft(id, done) {
  return navigator.locks?.request(lockName(id), () => done)
}

// The take length and audio it describes must commit together, even under
// quota pressure or a tab crash between two seconds of recording.
export function appendChunk(meta, block) {
  return transact('readwrite', (takes, chunks) => [
    takes.put(meta, meta.id),
    chunks.put(block, [meta.id, block.frame]),
  ])
}

export async function listDrafts(projectId) {
  const [rows] = await transact('readonly', takes => [takes.index('project').getAll(projectId)])
  const { held = [] } = await navigator.locks?.query?.() ?? {}
  const writing = new Set(held.map(lock => lock.name))
  return rows.filter(row => !writing.has(lockName(row.id))).sort((a, b) => b.created - a.created)
}

export const readDraft = id => transact('readonly', (takes, chunks) => [
  takes.get(id), chunks.getAll(range(id)),
])

export function discardTake(id) {
  const remove = () => transact('readwrite', (takes, chunks) => [
    takes.delete(id), chunks.delete(range(id)),
  ])
  if (!navigator.locks) return remove()
  return navigator.locks.request(lockName(id), { ifAvailable: true }, lock => {
    if (!lock) throw Error('Another tab is still recording this take.')
    return remove()
  })
}
