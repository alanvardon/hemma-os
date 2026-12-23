import { beforeEach, describe, expect, it, vi } from 'vitest'
import { syncCoordinator } from './sync'
import type { MutationInput, SyncOperation } from './sync-coordinator'
import {
  cachedTombstoneIds, loadTombstoneIds, queueTableDelete, queueTableUpsert, registerTableSync, seedRows,
} from './sync-table'
import { createSupabaseMock } from './testSupabaseMock'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => holder.current.supabase.from(table),
    rpc: (name: string, args: unknown) => holder.current.supabase.rpc(name, args),
  },
}))

const A = { userId: 'user-a', householdId: 'house-a' }
const TABLES = ['scenarios', 'house_items', 'monthend_items', 'monthend_payments', 'mortgages', 'mortgage_banks', 'attic_plans']

let requests: number
const ledger = (resources: Record<string, string[]>) => {
  holder.current.tables.tool_state = [{
    tool: 'sync-tombstones-v1',
    data: {
      version: 1,
      resources: Object.fromEntries(Object.entries(resources)
        .map(([resource, ids]) => [resource, Object.fromEntries(ids.map((id) => [id, '2026-12-01']))])),
    },
  }]
}
const load = (resource: string) => loadTombstoneIds(syncCoordinator.captureScope(), resource)

beforeEach(() => {
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => { mem.set(key, value) },
  })
  holder.current = createSupabaseMock()
  requests = 0
  holder.current.control.inTransit = () => { requests += 1 }
  syncCoordinator.activate(A)
})

describe('the shared request for the deletion list', () => {
  it('answers seven tables at once with one request, each with its own ids', async () => {
    ledger(Object.fromEntries(TABLES.map((table) => [table, [`${table}-1`, `${table}-2`]])))
    const answers = await Promise.all(TABLES.map(load))
    expect(answers.map((ids) => [...ids])).toEqual(TABLES.map((table) => [`${table}-1`, `${table}-2`]))
    expect(requests).toBe(1)
  })

  it('asks again once the request has settled, so a later deletion is seen', async () => {
    ledger({ scenarios: ['s1'] })
    expect([...await load('scenarios')]).toEqual(['s1'])
    ledger({ scenarios: ['s1', 's2'] })
    expect([...await load('scenarios')]).toEqual(['s1', 's2'])
    expect(requests).toBe(2)
  })

  it('gives every caller its own saved ids when the request fails, and asks again after that', async () => {
    ledger({ scenarios: ['s1'], house_items: ['h1'] })
    await load('scenarios')
    holder.current.control.failing.add('tool_state')
    expect((await Promise.all([load('scenarios'), load('house_items')])).map((ids) => [...ids])).toEqual([['s1'], ['h1']])
    expect(requests).toBe(2)

    holder.current.control.failing.clear()
    ledger({ scenarios: ['s1', 's2'] })
    expect([...await load('scenarios')]).toEqual(['s1', 's2'])
    expect(requests).toBe(3)
  })

  it('asks again after a request that threw', async () => {
    ledger({ scenarios: ['s1'] })
    holder.current.control.inTransit = () => Promise.reject(new Error('no answer'))
    const thrown = await Promise.allSettled([load('scenarios'), load('house_items')])
    expect(thrown.map((result) => result.status)).toEqual(['rejected', 'rejected'])
    holder.current.control.inTransit = null
    expect([...await load('scenarios')]).toEqual(['s1'])
  })

  it.each([
    ['user', { userId: 'user-b', householdId: 'house-a' }],
    ['household', { userId: 'user-a', householdId: 'house-b' }],
  ])('never shares a request with another %s', async (_name, other) => {
    ledger({ scenarios: ['s1'] })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    holder.current.control.inTransit = () => { requests += 1; return requests === 1 ? held : undefined }
    const scopeA = syncCoordinator.captureScope()
    const first = loadTombstoneIds(scopeA, 'scenarios')
    await vi.waitFor(() => expect(requests).toBe(1))

    syncCoordinator.activate(other)
    ledger({ scenarios: ['s2'] })
    expect([...await load('scenarios')]).toEqual(['s2'])
    expect(requests).toBe(2)

    release()
    // No longer active: what this device had saved for A, which is nothing.
    expect([...await first]).toEqual([])
    expect(cachedTombstoneIds(scopeA, 'scenarios').size).toBe(0)
  })

  it('does not let a caller that is no longer active ask on behalf of others', async () => {
    const scopeA = syncCoordinator.captureScope()
    ledger({ scenarios: ['s1'] })
    await loadTombstoneIds(scopeA, 'scenarios')
    syncCoordinator.activate({ userId: 'user-b', householdId: 'house-b' })
    ledger({ scenarios: ['s2'] })
    expect([...await loadTombstoneIds(scopeA, 'scenarios')]).toEqual(['s1'])
    expect(requests).toBe(1)
  })
})

describe('a list that is too long for one call', () => {
  const RESOURCE = 'monthend_items'
  registerTableSync(RESOURCE, RESOURCE)
  let calls: Record<string, unknown>[]
  beforeEach(() => {
    calls = []
    holder.current.control.onRpc = (_name, args) => { calls.push(args) }
  })

  const rows = (count: number) => Array.from({ length: count }, (_, n) => ({ id: `row-${String(n).padStart(4, '0')}`, note: `n${n}` }))
  const idsOf = (list: { id: string }[]) => list.map((row) => row.id)
  const cloudIds = () => (holder.current.tables[RESOURCE] ?? []).map((row) => row.id)
  const keys = (ids: string[]) => ids.map((id) => `${RESOURCE}:${id}`)
  const upsert = (list: { id: string; note: string }[], applyLocal = () => {}) =>
    queueTableUpsert(RESOURCE, list, idsOf(list), applyLocal)
  const imported = (list: { id: string; note: string }[], applyLocal = () => {}) =>
    syncCoordinator.mutateBatch(seedRows(RESOURCE, list, applyLocal))

  it('up to 1000 rows make exactly the operation they always made', async () => {
    const batch = vi.spyOn(syncCoordinator, 'mutateBatch')
    const list = rows(1000)
    await upsert(list)
    await imported(list)
    await queueTableDelete(RESOURCE, idsOf(list), () => {})

    const inputs = batch.mock.calls.flatMap(([input]) => input.map(({ applyLocal: _applyLocal, ...rest }: MutationInput) => rest))
    batch.mockRestore()
    const revisions = (revision: number | null) => Object.fromEntries(keys(idsOf(list)).map((key) => [key, revision]))
    const same = { resource: RESOURCE, entityIds: idsOf(list) }
    expect(inputs).toEqual([
      { ...same, operation: 'upsert', payload: { rows: list }, expectedRevisions: revisions(null) },
      { ...same, operation: 'upsert', payload: { rows: list, seed: true }, expectedRevisions: revisions(null) },
      { ...same, operation: 'delete', payload: { ids: idsOf(list) }, expectedRevisions: revisions(1) },
    ])
    expect(calls).toHaveLength(3)
  })

  it.each([
    ['a save', upsert, false], ['an import', imported, true],
  ])('%s of 1001 or 2500 rows sends every row once and in order, with its own revisions', async (_name, send, seed) => {
    for (const count of [1001, 2500]) {
      holder.current.tables[RESOURCE] = []
      syncCoordinator.recordRevisions(Object.fromEntries(keys(idsOf(rows(count))).map((key) => [key, null])))
      calls.length = 0
      const applyLocal = vi.fn(() => {
        // Everything is queued by now, and nothing is sent.
        expect(syncCoordinator.getOutbox().flatMap((operation) => operation.entityIds)).toEqual(idsOf(rows(count)))
        expect(calls).toEqual([])
      })
      await send(rows(count), applyLocal)

      expect(calls.length).toBeGreaterThan(1)
      expect(calls.flatMap((args) => args.p_rows)).toEqual(rows(count))
      for (const args of calls) {
        const sent = args.p_rows as { id: string }[]
        expect(sent.length).toBeLessThanOrEqual(1000)
        expect(Object.keys(args.p_expected_revisions as object)).toEqual(keys(idsOf(sent)))
        expect(args.p_seed).toBe(seed)
      }
      expect(new Set(calls.map((args) => args.p_operation_id)).size).toBe(calls.length)
      expect(applyLocal).toHaveBeenCalledTimes(1)
      expect(cloudIds()).toEqual(idsOf(rows(count)))
      expect(syncCoordinator.getOutbox()).toEqual([])
    }
  })

  it('an edit of 1001 saved rows is checked against the revision of each', async () => {
    const list = rows(1001)
    await upsert(list)
    holder.current.tables[RESOURCE][1000].revision = 7
    syncCoordinator.recordRevisions({ [`${RESOURCE}:${list[1000].id}`]: 7 })
    await upsert(list.map((row) => ({ ...row, note: 'edited' })))
    expect(holder.current.tables[RESOURCE].map((row) => row.revision)).toEqual([...Array(1000).fill(2), 8])
    expect(syncCoordinator.getRevision(`${RESOURCE}:${list[1000].id}`)).toBe(8)
  })

  it('a delete of 2500 rows is sent in parts, and the caller gets every operation at once', async () => {
    const list = rows(2500)
    await upsert(list)
    calls.length = 0
    const applyLocal = vi.fn((operations: SyncOperation[]) => {
      expect(syncCoordinator.getOutbox()).toEqual(operations)
    })
    await queueTableDelete(RESOURCE, idsOf(list), applyLocal)
    expect(applyLocal).toHaveBeenCalledTimes(1)
    expect(calls.length).toBeGreaterThan(1)
    expect(calls.flatMap((args) => args.p_ids)).toEqual(idsOf(list))
    expect(cloudIds()).toEqual([])
  })

  it('refuses a list with the same row twice, before anything is queued', async () => {
    const list = [...rows(1500), { id: 'row-0000', note: 'another' }]
    const applyLocal = vi.fn()
    await expect(upsert(list, applyLocal)).rejects.toMatchObject({ category: 'validation', queued: false })
    expect(applyLocal).not.toHaveBeenCalled()
    expect(syncCoordinator.getOutbox()).toEqual([])
    expect(calls).toEqual([])
  })

  it('a part that is refused for good does not stop the others, and can be sent again', async () => {
    const list = rows(2500)
    const { control } = holder.current
    control.errors[RESOURCE] = { message: 'invalid row payload', code: '22023' }
    control.onRpc = (_name, args) => {
      const refused = idsOf(args.p_rows as { id: string }[]).includes(list[700].id)
      if (refused) control.failing.add(RESOURCE); else control.failing.delete(RESOURCE)
    }
    await expect(imported(list)).rejects.toMatchObject({ category: 'validation', queued: true })
    const [waiting, ...others] = syncCoordinator.getOutbox()
    expect(others).toEqual([])
    expect(waiting).toMatchObject({ state: 'failed', lastErrorCategory: 'validation' })
    expect([...cloudIds(), ...waiting.entityIds].sort()).toEqual(idsOf(list))

    control.onRpc = null
    control.failing.clear()
    await syncCoordinator.retryFailed()
    expect([...cloudIds()].sort()).toEqual(idsOf(list))
    expect(syncCoordinator.getOutbox()).toEqual([])
  })
})
