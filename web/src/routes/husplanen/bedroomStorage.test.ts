import { afterEach, describe, expect, it, vi } from 'vitest'
import { syncCoordinator } from '../../lib/sync'
import { readPack, removePack, writePack } from './bedroomStorage'

// Simulate IndexedDB's two independent completion points without installing a
// database polyfill. The request can succeed even when a transaction aborts.
function database() {
  syncCoordinator.activate({ userId: 'owner', householdId: 'house' })
  const store = { get: vi.fn(), put: vi.fn(), delete: vi.fn() }
  const tx = { objectStore: () => store, error: new Error('quota'), onabort: () => {}, oncomplete: () => {} }
  const db = { transaction: vi.fn(() => tx), close: vi.fn() }
  const open = { result: db, onsuccess: () => {}, onblocked: () => {} }
  vi.stubGlobal('indexedDB', { open: () => open })
  return { store, tx, db, open }
}

afterEach(() => {
  syncCoordinator.quarantineActive()
  vi.unstubAllGlobals()
})

describe('Bedroom storage transactions', () => {
  it('keys reads and removals by the signed-in user', async () => {
    const { store, tx, open } = database()
    const bytes = new ArrayBuffer(16)
    store.get.mockReturnValue({ result: bytes })
    const read = readPack('owner')
    open.onsuccess()
    tx.oncomplete()
    expect(await read).toBe(bytes)
    expect(store.get).toHaveBeenCalledWith('owner')

    store.delete.mockReturnValue({ result: undefined })
    const removing = removePack('owner')
    open.onsuccess()
    tx.oncomplete()
    await removing
    expect(store.delete).toHaveBeenCalledWith('owner')
  })

  it('rejects a write when the transaction aborts after a successful put', async () => {
    const { store, tx, open } = database()
    store.put.mockReturnValue({ result: 'owner' })
    const bytes = new ArrayBuffer(16)
    const saving = writePack('owner', bytes)
    open.onsuccess()
    expect(store.put).toHaveBeenCalledWith(bytes, 'owner')
    tx.onabort()
    await expect(saving).rejects.toThrow('quota')
  })

  it('does not touch the previous account after a user switch during open', async () => {
    const { db, open } = database()
    const removing = removePack('owner')
    syncCoordinator.activate({ userId: 'other', householdId: 'house' })
    open.onsuccess()
    await expect(removing).rejects.toThrow('Account changed')
    expect(db.transaction).not.toHaveBeenCalled()
    expect(db.close).toHaveBeenCalled()
  })

  it('does not perform a delayed write after a blocked open was reported', async () => {
    const { db, open } = database()
    const saving = writePack('owner', new ArrayBuffer(16))
    open.onblocked()
    await expect(saving).rejects.toThrow('blocked')
    open.onsuccess()
    expect(db.transaction).not.toHaveBeenCalled()
    expect(db.close).toHaveBeenCalled()
  })
})
