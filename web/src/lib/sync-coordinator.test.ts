import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSyncCoordinator,
  type KeyValueStorage,
  type SyncOperation,
  type SyncStatus,
} from './sync-coordinator'

class MemoryStorage implements KeyValueStorage {
  readonly values = new Map<string, string>()
  failSetKey: string | null = null
  /** The most characters that fit, as in a browser. */
  quota = Infinity
  get length(): number { return this.values.size }
  clear(): void { this.values.clear() }
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null }
  removeItem(key: string): void { this.values.delete(key) }
  setItem(key: string, value: string): void {
    if (key === this.failSetKey) throw new Error('storage write failed')
    let used = key.length + value.length
    for (const [name, stored] of this.values) if (name !== key) used += name.length + stored.length
    if (used > this.quota) throw new Error('storage is full')
    this.values.set(key, value)
  }
}

const A = { userId: 'user-a', householdId: 'house-a' }
const B = { userId: 'user-b', householdId: 'house-b' }

describe('sync coordinator', () => {
  let storage: MemoryStorage
  let statuses: SyncStatus[]
  let sequence: number

  beforeEach(() => {
    storage = new MemoryStorage()
    statuses = []
    sequence = 0
  })

  function make() {
    return createSyncCoordinator({
      storage,
      now: () => `2026-07-13T12:00:0${sequence}.000Z`,
      createId: () => `op-${++sequence}`,
      publishStatus: (status) => statuses.push(status),
    })
  }

  it('durably queues before replay and clears the entry only after success', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const seen: SyncOperation[] = []
    coordinator.register('tool_state:test', async (operation) => {
      expect(coordinator.getOutbox()).toHaveLength(1)
      seen.push(operation)
    })

    await coordinator.mutate({
      resource: 'tool_state:test',
      operation: 'upsert',
      payload: { tool: 'test', data: { value: 2 } },
      entityIds: ['test'],
    })

    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      id: 'op-1', userId: A.userId, householdId: A.householdId,
      localRevision: 1, operation: 'upsert',
    })
    expect(coordinator.getOutbox()).toEqual([])
    expect(statuses.map((status) => status.state)).toEqual(['saving', 'saved'])
  })

  it('counts accepted changes per resource, and never counts back when they are saved', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => {})
    coordinator.register('house_items', async () => { throw new TypeError('Failed to fetch') })
    const change = (resource: string, applyLocal?: () => void) =>
      ({ resource, operation: 'upsert' as const, payload: {}, entityIds: ['1'], applyLocal })
    expect(coordinator.changeCount('scenarios')).toBe(0)

    // Accepted means: before anything that waits for the change can look.
    await coordinator.mutate(change('scenarios', () => expect(coordinator.changeCount('scenarios')).toBe(1)))
    expect(coordinator.isDirty('scenarios')).toBe(false)
    expect(coordinator.changeCount('scenarios')).toBe(1)

    await expect(coordinator.mutateBatch([change('scenarios'), change('scenarios'), change('house_items')]))
      .rejects.toMatchObject({ category: 'offline' })
    expect(coordinator.changeCount('scenarios')).toBe(3)
    expect(coordinator.changeCount('house_items')).toBe(1)
  })

  it('counts no change that could not be queued, and stores nothing about the count', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => {})
    const change = { resource: 'scenarios', operation: 'upsert' as const, payload: {}, entityIds: ['1'] }
    storage.failSetKey = coordinator.outboxStorageKey()
    await expect(coordinator.mutate(change)).rejects.toBeTruthy()
    expect(coordinator.changeCount('scenarios')).toBe(0)

    storage.failSetKey = null
    await coordinator.mutate(change)
    expect(coordinator.changeCount('scenarios')).toBe(1)
    expect([...storage.values]).toEqual([[coordinator.outboxStorageKey(), '[]']])
    expect(make().changeCount('scenarios')).toBe(0)
  })

  it('says of every failed change whether it is kept in the queue', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => { throw new TypeError('Failed to fetch') })
    const input = { resource: 'scenarios', operation: 'upsert' as const, payload: {}, entityIds: ['s1'] }

    storage.failSetKey = coordinator.outboxStorageKey()
    await expect(coordinator.mutate(input)).rejects.toMatchObject({ queued: false })
    expect(coordinator.getOutbox()).toEqual([])
    storage.failSetKey = null

    // Queued, though the local copy could not be written.
    const applyLocal = () => { throw new Error('storage write failed') }
    await expect(coordinator.mutate({ ...input, applyLocal })).rejects.toMatchObject({ queued: true })
    expect(coordinator.getOutbox()).toHaveLength(1)

    await expect(coordinator.mutate(input)).rejects.toMatchObject({ category: 'offline', queued: true })
    expect(coordinator.getOutbox()).toHaveLength(2)
  })

  it('keeps a failed write dirty across a coordinator reload, then retries and clears it', async () => {
    const first = make()
    first.activate(A)
    first.register('tool_state:test', async () => { throw new TypeError('Failed to fetch') })

    await expect(first.mutate({
      resource: 'tool_state:test', operation: 'upsert', payload: { value: 9 }, entityIds: ['test'],
    })).rejects.toMatchObject({ category: 'offline' })
    expect(first.isDirty('tool_state:test')).toBe(true)

    const second = make()
    second.activate(A)
    const replay = vi.fn(async () => {})
    second.register('tool_state:test', replay)
    await second.replay()

    expect(replay).toHaveBeenCalledTimes(1)
    expect(second.isDirty('tool_state:test')).toBe(false)
  })

  it('propagates an acknowledged revision through chained offline edits', async () => {
    const coordinator = make()
    coordinator.activate(A)
    let offline = true
    const expected: Array<number | null | undefined> = []
    coordinator.register('scenarios', async (operation) => {
      expected.push(operation.expectedRevisions?.['scenarios:s1'])
      if (offline) throw new TypeError('Failed to fetch')
      return { revisions: { 'scenarios:s1': expected.length === 2 ? 8 : 9 } }
    })

    await expect(coordinator.mutate({
      resource: 'scenarios', operation: 'upsert', payload: { value: 1 }, entityIds: ['s1'],
      expectedRevisions: { 'scenarios:s1': 7 },
    })).rejects.toMatchObject({ category: 'offline' })

    offline = false
    await coordinator.mutate({
      resource: 'scenarios', operation: 'upsert', payload: { value: 2 }, entityIds: ['s1'],
      expectedRevisions: { 'scenarios:s1': 7 },
    })

    expect(expected).toEqual([7, 7, 8])
    expect(coordinator.getRevision('scenarios:s1')).toBe(9)
    expect(coordinator.getOutbox()).toEqual([])
  })

  // The server's rules for one row. `forget` = the receipts are gone, so a
  // repeated request is answered with the row's revision of today.
  function serverRow(coordinator: ReturnType<typeof make>) {
    const server = {
      online: true,
      loseNextReply: false,
      row: null as { value: unknown; revision: number } | null,
      receipts: new Map<string, number>(),
      partnerSaves(value: unknown) { server.row = { value, revision: (server.row?.revision ?? 0) + 1 } },
      forget() { server.receipts.clear() },
    }
    coordinator.register('scenarios', async (operation) => {
      if (!server.online) throw new TypeError('Failed to fetch')
      const { value, seed } = operation.payload as { value: unknown; seed?: boolean }
      let revision = server.receipts.get(operation.id)
      if (revision === undefined) {
        const current = server.row?.revision ?? null
        if (!seed && operation.expectedRevisions?.['scenarios:s1'] !== current) {
          throw { status: 409, currentRevisions: { 'scenarios:s1': current } }
        }
        if (!seed || !server.row) server.partnerSaves(value)
        revision = server.row!.revision
        server.receipts.set(operation.id, revision)
      }
      if (server.loseNextReply) { server.loseNextReply = false; server.online = false; throw new TypeError('Failed to fetch') }
      return { revisions: { 'scenarios:s1': revision } }
    })
    const save = (value: unknown, seed = false) => coordinator.mutate({
      resource: 'scenarios', operation: 'upsert', payload: seed ? { value, seed } : { value }, entityIds: ['s1'],
      expectedRevisions: { 'scenarios:s1': coordinator.getRevision('scenarios:s1') },
    })
    return { server, save }
  }

  it('lets edits follow an import whose reply was lost', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const { server, save } = serverRow(coordinator)
    server.loseNextReply = true
    await expect(save('imported', true)).rejects.toMatchObject({ category: 'offline' })
    await expect(save('my edit')).rejects.toMatchObject({ category: 'offline' })

    server.forget()
    server.online = true
    await coordinator.replay()

    expect(server.row).toEqual({ value: 'my edit', revision: 2 })
    expect(coordinator.getOutbox()).toEqual([])
    expect(coordinator.getRevision('scenarios:s1')).toBe(2)
  })

  it('shows a conflict instead of overwriting what the partner saved after an import', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const { server, save } = serverRow(coordinator)
    server.loseNextReply = true
    await expect(save('imported', true)).rejects.toMatchObject({ category: 'offline' })
    await expect(save('my edit')).rejects.toMatchObject({ category: 'offline' })
    server.partnerSaves('partner edit')

    server.forget()
    server.online = true
    await coordinator.replay()

    expect(server.row).toEqual({ value: 'partner edit', revision: 2 })
    expect(coordinator.getConflicts()).toHaveLength(1)
    await coordinator.keepConflict(coordinator.getConflicts()[0].id) // the user can still choose their own
    expect(server.row).toEqual({ value: 'my edit', revision: 3 })
  })

  it('does not take over the revision of a row that an import left alone', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const { server, save } = serverRow(coordinator)
    coordinator.recordRevisions({ 'scenarios:s1': 5 }) // last seen here
    server.row = { value: 'partner edit', revision: 6 } // looks like 5 + 1, but an import only adds

    await save('imported', true)
    expect(coordinator.getRevision('scenarios:s1')).toBe(5)
    await expect(save('my edit')).rejects.toMatchObject({ category: 'conflict' })
    expect(server.row).toEqual({ value: 'partner edit', revision: 6 })
  })

  it('checks each row of a save by itself', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.recordRevisions({ 'mortgages:old': 3 })
    // Repeated without a receipt: the partner has changed one of the new parts.
    coordinator.register('bank-change', async () => ({
      revisions: { 'mortgages:old': 4, 'mortgages:new': 1, 'parts:p1': 1, 'parts:p2': 2, 'parts:gone': null },
    }))
    await coordinator.mutate({
      resource: 'bank-change', operation: 'upsert', payload: {}, entityIds: ['new'],
      expectedRevisions: { 'mortgages:old': 3 },
    })

    const known = ['mortgages:old', 'mortgages:new', 'parts:p1', 'parts:p2', 'parts:gone']
    expect(known.map(coordinator.getRevision)).toEqual([4, 1, 1, null, null])
  })

  describe('when the device is too full for the revisions of a save', () => {
    const row = (id: string) => ({
      resource: 'table:rows', operation: 'upsert' as const, payload: { rows: [{ id, note: 'x'.repeat(200) }] },
      entityIds: [id], expectedRevisions: { [`table:rows:${id}`]: null },
    })

    it('takes the finished save out of the queue, which makes room for them', async () => {
      const coordinator = make()
      coordinator.activate(A)
      const sent: string[] = []
      coordinator.register('table:rows', async (operation) => {
        sent.push(operation.entityIds[0])
        // Full from the first answer on, to the last character.
        if (sent.length === 1) {
          storage.quota = [...storage.values].reduce((sum, [key, value]) => sum + key.length + value.length, 0)
        }
        return { revisions: { [`table:rows:${operation.entityIds[0]}`]: 1 } }
      })

      await coordinator.mutateBatch([row('one'), row('two'), row('three')])

      expect(sent).toEqual(['one', 'two', 'three'])
      expect(coordinator.getOutbox()).toEqual([])
      for (const id of sent) expect(coordinator.getRevision(`table:rows:${id}`)).toBe(1)
      expect(statuses.at(-1)).toEqual({ state: 'saved', pending: 0 })
    })

    it('sends the rest, and later saves, also when they never fit', async () => {
      const coordinator = make()
      coordinator.activate(A)
      storage.failSetKey = coordinator.revisionsStorageKey()
      const sent: SyncOperation[] = []
      coordinator.register('table:rows', async (operation) => {
        sent.push(operation)
        const key = `table:rows:${operation.entityIds[0]}`
        return { revisions: { [key]: (operation.expectedRevisions?.[key] ?? 0) + 1 } }
      })

      await coordinator.mutateBatch([row('one'), row('two'), row('one')])
      await coordinator.mutate(row('three'))

      expect(sent.map((operation) => operation.entityIds[0])).toEqual(['one', 'two', 'one', 'three'])
      // The queued edit of the same row still follows on the first one.
      expect(sent[2].expectedRevisions).toEqual({ 'table:rows:one': 1 })
      expect(coordinator.getOutbox()).toEqual([])
    })
  })

  it('retains a legacy revisionless operation as a visible conflict', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async (operation) => {
      if (!operation.expectedRevisions) {
        throw { status: 409, currentRevisions: { 'scenarios:s1': 4 } }
      }
    })
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([{
      version: 1, id: 'legacy', operation: 'upsert', resource: 'scenarios', payload: { rows: [] },
      entityIds: ['s1'], userId: A.userId, householdId: A.householdId, localRevision: 1,
      createdAt: '2026-07-13T12:00:00.000Z', state: 'pending', attempts: 0,
    }]))

    await coordinator.replay()

    expect(coordinator.getConflicts()).toMatchObject([{
      id: 'legacy', state: 'failed', lastErrorCategory: 'conflict',
      conflictRevisions: { 'scenarios:s1': 4 },
    }])
    await coordinator.keepConflict('legacy')
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('uses a legacy conflict revision to keep its connected newer edits', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const seen: Array<number | null | undefined> = []
    coordinator.register('scenarios', async (operation) => {
      const expected = operation.expectedRevisions?.['scenarios:s1']
      seen.push(expected)
      if (expected === undefined) throw { status: 409, currentRevisions: { 'scenarios:s1': 4 } }
      if (expected === 3) throw { status: 409, currentRevisions: { 'scenarios:s1': 4 } }
      return { revisions: { 'scenarios:s1': Number(expected) + 1 } }
    })
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      {
        version: 1, id: 'legacy-chain', operation: 'upsert', resource: 'scenarios', payload: { step: 1 },
        entityIds: ['s1'], userId: A.userId, householdId: A.householdId, localRevision: 1,
        createdAt: '2026-07-13T12:00:00.000Z', state: 'pending', attempts: 0,
      },
      {
        version: 2, id: 'newer-chain', operation: 'upsert', resource: 'scenarios', payload: { step: 2 },
        entityIds: ['s1'], userId: A.userId, householdId: A.householdId, localRevision: 2,
        createdAt: '2026-07-13T12:01:00.000Z', state: 'pending', attempts: 0,
        expectedRevisions: { 'scenarios:s1': 3 },
      },
    ]))

    await coordinator.replay()
    await coordinator.keepConflict('legacy-chain')

    expect(seen).toEqual([undefined, 3, 4, 5])
    expect(coordinator.getRevision('scenarios:s1')).toBe(6)
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('can keep the local conflict against the current cloud revision', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const seen: Array<number | null | undefined> = []
    coordinator.register('tool_state:test', async (operation) => {
      const expected = operation.expectedRevisions?.['tool_state:test']
      seen.push(expected)
      if (expected === 2) throw { status: 409, currentRevisions: { 'tool_state:test': 3 } }
      return { revisions: { 'tool_state:test': 4 } }
    })

    await expect(coordinator.mutate({
      resource: 'tool_state:test', operation: 'upsert', payload: { value: 'mine' }, entityIds: ['test'],
      expectedRevisions: { 'tool_state:test': 2 },
    })).rejects.toMatchObject({ category: 'conflict' })
    await coordinator.keepConflict(coordinator.getConflicts()[0].id)

    expect(seen).toEqual([2, 3])
    expect(coordinator.getRevision('tool_state:test')).toBe(4)
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('a later saved edit does not let an older conflict overwrite the row', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const { server, save } = serverRow(coordinator)
    await save('first')
    server.partnerSaves('partner')
    await expect(save('stale')).rejects.toMatchObject({ category: 'conflict' })

    // The page reads the partner's version, and the next edit builds on it.
    coordinator.recordRevisions({ 'scenarios:s1': server.row!.revision })
    await save('newest')
    expect(server.row).toEqual({ value: 'newest', revision: 3 })
    expect(coordinator.getConflicts()).toMatchObject([{ expectedRevisions: { 'scenarios:s1': 1 } }])

    await coordinator.retryFailed()
    expect(server.row).toEqual({ value: 'newest', revision: 3 })
    expect(coordinator.getConflicts()).toHaveLength(1)
  })

  it('keeps and replays every later edit in the connected conflict chain', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const seen: Array<[number, number | null | undefined]> = []
    coordinator.register('scenarios', async (operation) => {
      const expected = operation.expectedRevisions?.['scenarios:s1']
      seen.push([(operation.payload as { step: number }).step, expected])
      if (expected === 1) throw { status: 409, currentRevisions: { 'scenarios:s1': 2 } }
      return { revisions: { 'scenarios:s1': Number(expected) + 1 } }
    })

    await expect(coordinator.mutateBatch([
      { resource: 'scenarios', operation: 'upsert', payload: { step: 1 }, entityIds: ['s1'], expectedRevisions: { 'scenarios:s1': 1 } },
      { resource: 'scenarios', operation: 'upsert', payload: { step: 2 }, entityIds: ['s1'], expectedRevisions: { 'scenarios:s1': 1 } },
    ])).rejects.toMatchObject({ category: 'conflict' })

    await coordinator.keepConflict(coordinator.getConflicts()[0].id)

    expect(seen).toEqual([[1, 1], [2, 1], [1, 2], [2, 3]])
    expect(coordinator.getRevision('scenarios:s1')).toBe(4)
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('reload resolution removes only the connected entity chain', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('test', async () => { throw { status: 409, currentRevisions: { 'rows:a': 2 } } })
    await expect(coordinator.mutateBatch([
      { resource: 'test', operation: 'upsert', payload: {}, entityIds: ['a'], expectedRevisions: { 'rows:a': 1 } },
      { resource: 'test', operation: 'upsert', payload: {}, entityIds: ['a'], expectedRevisions: { 'rows:a': 1 } },
      { resource: 'test', operation: 'upsert', payload: {}, entityIds: ['b'], expectedRevisions: { 'rows:b': 1 } },
    ])).rejects.toMatchObject({ category: 'conflict' })

    const conflict = coordinator.getConflicts()[0]
    expect(coordinator.reloadConflict(conflict.id)).toBe(2)
    expect(coordinator.getOutbox()).toMatchObject([{ entityIds: ['b'] }])
  })

  it('discardOperation drops exactly one entry, keeping later edits of the same entity', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('test', async () => { throw new TypeError('fetch failed') })
    await expect(coordinator.mutateBatch([
      { resource: 'test', operation: 'delete', payload: {}, entityIds: ['a'], expectedRevisions: { 'rows:a': 1 } },
      { resource: 'test', operation: 'upsert', payload: {}, entityIds: ['a'], expectedRevisions: { 'rows:a': 1 } },
    ])).rejects.toMatchObject({ category: 'offline' })

    const [first, second] = coordinator.getOutbox()
    statuses.length = 0
    expect(coordinator.discardOperation(first.id)).toBe(true)
    expect(coordinator.getOutbox()).toEqual([second])
    expect(statuses.at(-1)).toMatchObject({ state: 'waiting', pending: 1 })
    expect(coordinator.discardOperation(first.id)).toBe(false)
    expect(coordinator.discardOperation(second.id)).toBe(true)
    expect(coordinator.getOutbox()).toEqual([])
    expect(statuses.at(-1)).toMatchObject({ state: 'idle', pending: 0 })
  })

  it('rejects new mutations while a namespace transition is paused', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('test', async () => {})

    coordinator.pauseMutations()
    await expect(coordinator.mutate({
      resource: 'test', operation: 'upsert', payload: { value: 1 }, entityIds: ['one'],
    })).rejects.toMatchObject({ category: 'auth' })
    expect(coordinator.getOutbox()).toEqual([])

    coordinator.resumeMutations()
    await coordinator.mutate({
      resource: 'test', operation: 'upsert', payload: { value: 2 }, entityIds: ['two'],
    })
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('drains an older pending operation before a newer mutation reaches cloud', async () => {
    const coordinator = make()
    coordinator.activate(A)
    let offline = true
    let cloud = 0
    coordinator.register('ordered', async (operation) => {
      if (offline) throw new TypeError('Failed to fetch')
      cloud = (operation.payload as { value: number }).value
    })
    await expect(coordinator.mutate({
      resource: 'ordered', operation: 'upsert', payload: { value: 1 }, entityIds: ['one'],
    })).rejects.toMatchObject({ category: 'offline' })

    offline = false
    await coordinator.mutate({
      resource: 'ordered', operation: 'upsert', payload: { value: 2 }, entityIds: ['two'],
    })

    expect(cloud).toBe(2)
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('never exposes or replays household A operations while household B is active', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => { throw new TypeError('offline') })
    await expect(coordinator.mutate({
      resource: 'scenarios', operation: 'delete', payload: { ids: ['s1'] }, entityIds: ['s1'],
    })).rejects.toBeTruthy()

    coordinator.activate(B)
    const replay = vi.fn(async () => {})
    coordinator.register('scenarios', replay)
    await coordinator.replay()

    expect(replay).not.toHaveBeenCalled()
    expect(coordinator.getOutbox()).toEqual([])
    coordinator.activate(A)
    expect(coordinator.getOutbox()).toHaveLength(1)
  })

  it('keeps a delete tombstone until the delete succeeds', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => { throw new TypeError('offline') })
    await expect(coordinator.mutate({
      resource: 'scenarios', operation: 'delete', payload: { ids: ['s1'] }, entityIds: ['s1'],
    })).rejects.toBeTruthy()

    expect(coordinator.getOutbox()[0]).toMatchObject({ operation: 'delete', entityIds: ['s1'] })
    expect(coordinator.isDirty('scenarios')).toBe(true)
  })

  it('isolates malformed entries and still replays later valid entries', async () => {
    const coordinator = make()
    coordinator.activate(A)
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      { nope: true },
      {
        version: 1, id: 'valid', operation: 'upsert', resource: 'test', payload: { ok: true },
        entityIds: ['x'], userId: A.userId, householdId: A.householdId,
        localRevision: 2, createdAt: '2026-07-13T12:00:00.000Z', state: 'pending', attempts: 0,
      },
    ]))
    const replay = vi.fn(async () => {})
    coordinator.register('test', replay)

    await coordinator.replay()

    expect(replay).toHaveBeenCalledTimes(1)
    expect(coordinator.getOutbox()).toEqual([])
    expect(JSON.parse(storage.getItem(coordinator.quarantineStorageKey())!)).toHaveLength(1)
  })

  it('preserves the original outbox until malformed entries are durably quarantined', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const replay = vi.fn(async () => {})
    coordinator.register('test', replay)
    const raw = JSON.stringify([
      { nope: true },
      {
        version: 1, id: 'valid', operation: 'upsert', resource: 'test', payload: { ok: true },
        entityIds: ['x'], userId: A.userId, householdId: A.householdId,
        localRevision: 2, createdAt: '2026-07-13T12:00:00.000Z', state: 'pending', attempts: 0,
      },
    ])
    storage.setItem(coordinator.outboxStorageKey(), raw)
    storage.failSetKey = coordinator.quarantineStorageKey()

    await coordinator.replay()

    expect(storage.getItem(coordinator.outboxStorageKey())).toBe(raw)
    expect(replay).not.toHaveBeenCalled()

    storage.failSetKey = null
    await coordinator.replay()
    expect(replay).toHaveBeenCalledTimes(1)
    expect(coordinator.getOutbox()).toEqual([])
    expect(JSON.parse(storage.getItem(coordinator.quarantineStorageKey())!)).toHaveLength(1)
  })

  it('quarantines wrong-identity entries without blocking valid work', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const replay = vi.fn(async () => {})
    coordinator.register('test', replay)
    const base = {
      version: 1 as const, operation: 'upsert' as const, resource: 'test', payload: { ok: true },
      entityIds: ['x'], householdId: A.householdId,
      createdAt: '2026-07-13T12:00:00.000Z', state: 'pending' as const, attempts: 0,
    }
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      { ...base, id: 'wrong-user', userId: B.userId, localRevision: 1 },
      { ...base, id: 'valid', userId: A.userId, localRevision: 2 },
    ]))

    await coordinator.replay()

    expect(replay).toHaveBeenCalledTimes(1)
    expect(coordinator.getOutbox()).toEqual([])
    expect(JSON.parse(storage.getItem(coordinator.quarantineStorageKey())!)).toMatchObject([
      { id: 'wrong-user' },
    ])
  })

  it('quarantines unknown resources and invalid payloads before later valid work', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const replay = vi.fn(async () => {})
    coordinator.register(
      'test',
      replay,
      (operation) => (operation.payload as { ok?: unknown })?.ok === true,
    )
    const base = {
      version: 1 as const, operation: 'upsert' as const, entityIds: ['x'],
      userId: A.userId, householdId: A.householdId,
      createdAt: '2026-07-13T12:00:00.000Z', state: 'pending' as const, attempts: 0,
    }
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      { ...base, id: 'unknown', resource: 'obsolete:v0', payload: {}, localRevision: 1 },
      { ...base, id: 'invalid', resource: 'test', payload: { ok: false }, localRevision: 2 },
      { ...base, id: 'valid', resource: 'test', payload: { ok: true }, localRevision: 3 },
    ]))

    await coordinator.replay()

    expect(replay).toHaveBeenCalledTimes(1)
    expect(coordinator.getOutbox()).toEqual([])
    expect(JSON.parse(storage.getItem(coordinator.quarantineStorageKey())!)).toMatchObject([
      { id: 'unknown', quarantineReason: 'unknown-resource' },
      { id: 'invalid', quarantineReason: 'malformed-payload' },
    ])
  })

  it('retains unknown entries when their quarantine cannot be written', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const raw = JSON.stringify([{
      version: 1, id: 'unknown', operation: 'upsert', resource: 'obsolete:v0', payload: {},
      entityIds: ['x'], userId: A.userId, householdId: A.householdId,
      localRevision: 1, createdAt: '2026-07-13T12:00:00.000Z', state: 'pending', attempts: 0,
    }])
    storage.setItem(coordinator.outboxStorageKey(), raw)
    storage.failSetKey = coordinator.quarantineStorageKey()

    await coordinator.replay()

    expect(storage.getItem(coordinator.outboxStorageKey())).toBe(raw)
    storage.failSetKey = null
    await coordinator.replay()
    expect(coordinator.getOutbox()).toEqual([])
  })

  it('quarantines invalid outbox JSON instead of silently discarding it', () => {
    const coordinator = make()
    coordinator.activate(A)
    storage.setItem(coordinator.outboxStorageKey(), '{broken')
    expect(coordinator.getOutbox()).toEqual([])
    expect(JSON.parse(storage.getItem(coordinator.quarantineStorageKey())!)).toMatchObject([
      { raw: '{broken', reason: 'invalid-json' },
    ])
  })

  it('replays deterministically by revision and operation id', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const calls: string[] = []
    coordinator.register('test', async (operation) => { calls.push(operation.id) })
    const base = {
      version: 1 as const, operation: 'upsert' as const, resource: 'test', payload: {}, entityIds: ['x'],
      userId: A.userId, householdId: A.householdId, createdAt: '2026-07-13T12:00:00.000Z',
      state: 'pending' as const, attempts: 0,
    }
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      { ...base, id: 'b', localRevision: 2 },
      { ...base, id: 'c', localRevision: 1 },
      { ...base, id: 'a', localRevision: 2 },
    ]))

    await coordinator.replay()
    expect(calls).toEqual(['c', 'a', 'b'])
  })

  it('reads the saved revisions once for a whole list', () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.recordRevisions({ 'scenarios:s1': 7, 'scenarios:s2': 3 })
    const read = vi.spyOn(storage, 'getItem')

    expect(coordinator.getRevisionsFor(['scenarios:s1', 'scenarios:unknown', 'scenarios:s2']))
      .toEqual({ 'scenarios:s1': 7, 'scenarios:unknown': null, 'scenarios:s2': 3 })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps the answer to a save out of the household that became active meanwhile', async () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.register('scenarios', async () => {
      coordinator.activate(B)
      return { revisions: { 'scenarios:s1': 8 } }
    })

    await coordinator.mutate({
      resource: 'scenarios', operation: 'upsert', payload: { value: 1 }, entityIds: ['s1'],
      expectedRevisions: { 'scenarios:s1': 7 },
    })

    expect(coordinator.getRevision('scenarios:s1')).toBeNull()
    expect(statuses.at(-1)?.state).toBe('waiting')
    // Still queued for A, whose replay is answered from the server's receipt.
    coordinator.activate(A)
    expect(coordinator.getOutbox().map((entry) => entry.id)).toEqual(['op-1'])
  })

  it('stops replay immediately when the active identity changes mid-loop', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const calls: string[] = []
    coordinator.register('test', async (operation) => {
      calls.push(operation.id)
      if (operation.id === 'first') coordinator.activate(B)
    })
    const base = {
      version: 1 as const, operation: 'upsert' as const, resource: 'test', payload: {}, entityIds: ['x'],
      userId: A.userId, householdId: A.householdId, createdAt: '2026-07-13T12:00:00.000Z',
      state: 'pending' as const, attempts: 0,
    }
    storage.setItem(coordinator.outboxStorageKey(), JSON.stringify([
      { ...base, id: 'first', localRevision: 1 },
      { ...base, id: 'second', localRevision: 2 },
    ]))

    await coordinator.replay()

    expect(calls).toEqual(['first'])
    coordinator.activate(A)
    expect(coordinator.getOutbox().map((entry) => entry.id)).toEqual(['first', 'second'])
  })

  it('marks permanent failures without blocking a later valid operation', async () => {
    const coordinator = make()
    coordinator.activate(A)
    const calls: string[] = []
    coordinator.register('test', async (operation) => {
      calls.push(operation.id)
      if (operation.id === 'op-1') throw { status: 400, message: 'bad input' }
    })

    await expect(coordinator.mutate({
      resource: 'test', operation: 'upsert', payload: { bad: true }, entityIds: ['bad'],
    })).rejects.toMatchObject({ category: 'validation' })
    await coordinator.mutate({
      resource: 'test', operation: 'upsert', payload: { good: true }, entityIds: ['good'],
    })

    expect(calls).toEqual(['op-1', 'op-2'])
    expect(coordinator.getOutbox()).toMatchObject([{ id: 'op-1', state: 'failed' }])
  })

  it('removes only the active namespace from this device', () => {
    const coordinator = make()
    coordinator.activate(A)
    coordinator.writeScoped('cache', 'A')
    coordinator.activate(B)
    coordinator.writeScoped('cache', 'B')

    coordinator.removeActiveNamespace()

    coordinator.activate(B)
    expect(coordinator.readScoped('cache')).toBeNull()
    coordinator.activate(A)
    expect(coordinator.readScoped('cache')).toBe('A')
  })
})
