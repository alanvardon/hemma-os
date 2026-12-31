// A user-owned browser copy of a prepared model pack, separate from the
// household plan, its exports and the sync queue. Never store file paths.
import { demoMode } from '../../lib/demo/mode'
import { syncCoordinator } from '../../lib/sync'

// A demo never opens the household's own photos and models.
const DATABASE = demoMode ? 'hemma-bedroom-demo' : 'hemma-bedroom'
const STORE = 'packs'

function transact(user: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    let blocked = false
    open.onblocked = () => {
      blocked = true
      reject(new Error('Bedroom storage blocked'))
    }
    open.onsuccess = () => {
      const db = open.result
      try {
        if (blocked) return
        if (!user || syncCoordinator.getActiveIdentity()?.userId !== user) throw new Error('Account changed')
        const tx = db.transaction(STORE, mode)
        const request = run(tx.objectStore(STORE))
        // In particular, quota errors may abort a transaction *after* put succeeds.
        tx.oncomplete = () => resolve(request.result)
        tx.onabort = () => reject(tx.error)
      } catch (error) {
        reject(error)
      } finally {
        db.close() // lets the current transaction finish
      }
    }
  })
}

export const readPack = (user: string) => transact(user, 'readonly', (store) => store.get(user))

// The realistic room (plan-specific, much larger) sits beside it under its own key.
const roomKey = (user: string) => `room:${user}`
export const hasRoom = async (user: string) => (await transact(user, 'readonly', (store) => store.count(roomKey(user)))) !== 0
export const readRoom = (user: string) => transact(user, 'readonly', (store) => store.get(roomKey(user)))
export const writeRoom = async (user: string, room: ArrayBuffer) => {
  await transact(user, 'readwrite', (store) => store.put(room, roomKey(user)))
}
export const removeRoom = async (user: string) => {
  await transact(user, 'readwrite', (store) => store.delete(roomKey(user)))
}
export const writePack = async (user: string, pack: ArrayBuffer) => {
  await transact(user, 'readwrite', (store) => store.put(pack, user))
}
export const removePack = async (user: string) => {
  await transact(user, 'readwrite', (store) => store.delete(user))
}
