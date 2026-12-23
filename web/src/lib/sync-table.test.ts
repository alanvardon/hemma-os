import { beforeEach, describe, expect, it, vi } from 'vitest'
import { syncCoordinator } from './sync'
import { cachedTombstoneIds, loadTombstoneIds } from './sync-table'
import { createSupabaseMock } from './testSupabaseMock'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => ({ supabase: { from: (table: string) => holder.current.supabase.from(table) } }))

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
