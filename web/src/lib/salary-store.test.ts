import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'
import { paymentId } from './persistence-schema'

// See mortgage-store.test.ts for why this shape (vi.hoisted holder + a fresh
// module import + manual mock-state clearing) is needed every test.
const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
const mock = () => holder.current

const PREFIX = 'hemma-sync-v1:test-user:test-house:'
const scoped = (key: string) => PREFIX + key
const CACHE_KEY = scoped('bostadskalkyl_salary_cache_v1')
const IMPORT_FLAG = scoped('bostadskalkyl_salary_supabase_imported')
const TABLE = 'salary_submissions'

const mem = new Map<string, string>()
let store: typeof import('./salary-store')
let full: (key: string) => boolean
beforeEach(async () => {
  mem.clear()
  full = () => false
  vi.stubGlobal('localStorage', {
    get length() { return mem.size },
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (full(k)) throw new Error('QuotaExceededError')
      mem.set(k, v)
    },
    removeItem: (k: string) => { mem.delete(k) },
    clear: () => mem.clear(),
    key: (index: number) => [...mem.keys()][index] ?? null,
  })
  vi.resetModules()
  store = await import('./salary-store')
  const { activateSyncIdentity } = await import('./sync')
  activateSyncIdentity({ userId: 'test-user', householdId: 'test-house' })
  Object.keys(mock().tables).forEach((k) => delete mock().tables[k])
  mock().control.fail = false
  mock().control.failing.clear()
  mock().control.lostResponseOnce.clear()
  mock().control.inTransit = null
  mock().control.onRpc = null
})

function cache(): { submissions?: unknown[] } {
  return JSON.parse(mem.get(CACHE_KEY) || '{}')
}

const sub = (over: Partial<Record<string, unknown>> = {}) => ({
  month: '2024-01', income_a: 30000, income_b: 25000, person_a_name: 'A', person_b_name: 'B',
  transfer_amount: 0, transfer_from: 'a', transfer_to: 'b', equal_share: 0, note: null, ...over,
})

describe('read path', () => {
  it('parses a persisted salary month as YearMonth and rejects malformed months', () => {
    const parsed = store.parseSubmission(sub())
    expect(parsed?.month).toBe('2024-01')
    if (!parsed) return
    // @ts-expect-error A parsed salary month is not a payment id.
    const wrongMonth: typeof parsed.month = paymentId('payment-1')
    expect(wrongMonth).toBe('payment-1')
    expect(store.parseSubmission(sub({ month: '2024-13' }))).toBeNull()
  })

  it('cloud ok: list writes through to the cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    const rows = await store.list()
    expect(rows).toHaveLength(1)
    expect((cache().submissions || [])).toHaveLength(1)
  })

  it('cloud error: list falls back to the cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 2, submissions: [{ id: 'cached', ...sub(), income_items: [] }] }))
    mock().control.failing.add(TABLE)
    const rows = await store.list()
    expect(rows.map((r) => r.id)).toEqual(['cached'])
  })

  it('cloud read salvages a valid submission and excludes its malformed sibling', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables[TABLE] = [{ id: 'valid', created_at: '2026-07-15T10:00:00.000Z', ...sub() }, { id: 'bad', created_at: '2026-07-15T10:00:00.000Z', ...sub({ month: '2024-13' }) }]
    expect((await store.list()).map((row) => row.id)).toEqual(['valid'])
    expect((cache().submissions as { id: string }[]).map((row) => row.id)).toEqual(['valid'])
  })
})

describe('write path', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('add: success patches the cache and resolves the saved row', async () => {
    const saved = await store.add(sub() as never)
    expect(mock().tables[TABLE]).toHaveLength(1)
    expect((cache().submissions as { id: string }[])[0].id).toBe(saved.id)
  })

  it('add: cloud error throws', async () => {
    mock().control.failing.add(TABLE)
    await expect(store.add(sub() as never)).rejects.toBeTruthy()
  })

  it('add: cloud error keeps the local row dirty for replay', async () => {
    mock().control.failing.add(TABLE)
    await expect(store.add(sub() as never)).rejects.toBeTruthy()
    expect((cache().submissions || [])).toHaveLength(1)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(true)
  })

  it('add: a lost response reuses the durable receipt instead of inserting twice', async () => {
    mock().control.lostResponseOnce.add('sync_apply_rows')
    await expect(store.add(sub() as never)).resolves.toBeTruthy()
    expect(mock().tables[TABLE]).toHaveLength(1)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(false)
  })

  it('remove: success patches the cache', async () => {
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    await store.list()
    const n = await store.remove('s1')
    expect(n).toBe(0)
    expect(mock().tables[TABLE]).toHaveLength(0)
  })

  it('remove: rejects a stale revision after another client changed the row', async () => {
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    await store.list()
    mock().tables[TABLE][0].revision = 2

    await expect(store.remove('s1')).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables[TABLE]).toHaveLength(1)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.getConflicts()).toHaveLength(1)
  })

  it('update: requires an id and queues nothing without one', async () => {
    await expect(store.update(sub() as never)).rejects.toThrow(/id/)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(false)
  })

  it('update: success sends the remembered revision, bumps it, and patches the cache in place', async () => {
    mock().tables[TABLE] = [
      { id: 's2', created_at: '2026-07-16T10:00:00.000Z', revision: 1, ...sub({ month: '2024-02' }) },
      { id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 3, ...sub() },
      { id: 's0', created_at: '2026-07-14T10:00:00.000Z', revision: 1, ...sub({ month: '2023-12' }) },
    ]
    const [, listed] = await store.list()
    const edited = { ...listed, income_b: 34250, transfer_amount: 2725, equal_share: 36975 }
    await expect(store.update(edited)).resolves.toMatchObject({ id: 's1', income_b: 34250 })

    const cloud = mock().tables[TABLE].find((r) => r.id === 's1')!
    expect(cloud).toMatchObject({ income_b: 34250, transfer_amount: 2725, equal_share: 36975, created_at: '2026-07-15T10:00:00.000Z', revision: 4 })
    expect(mock().tables[TABLE]).toHaveLength(3)
    const cached = cache().submissions as { id: string; income_b: number }[]
    expect(cached.map((r) => r.id)).toEqual(['s2', 's1', 's0']) // same position
    expect(cached[1].income_b).toBe(34250)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(false)
    expect(syncCoordinator.getRevision(`${TABLE}:s1`)).toBe(4)
  })

  it('updated_at: read from the server for display, stamped on the optimistic cache copy, never sent, never exported', async () => {
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', updated_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    const [listed] = await store.list()
    expect(listed.updated_at).toBe('2026-07-15T10:00:00.000Z')

    const saved = await store.update({ ...listed, income_b: 26000 })
    expect(Date.parse(saved.updated_at!)).toBeGreaterThan(Date.parse('2026-07-15T10:00:00.000Z'))
    expect((cache().submissions as { updated_at?: string }[])[0].updated_at).toBe(saved.updated_at)
    // The write payload omits it (the server trigger owns updated_at).
    expect(mock().tables[TABLE][0].updated_at).not.toBe(saved.updated_at)
    // The backup format is unchanged.
    const exported = JSON.parse(await store.exportJSON()) as { submissions: Record<string, unknown>[] }
    expect(exported.submissions[0]).not.toHaveProperty('updated_at')
  })

  it('update: a stale revision (the other person edited first) rejects as a conflict and stays dirty', async () => {
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    const [listed] = await store.list()
    mock().tables[TABLE][0] = { ...mock().tables[TABLE][0], income_b: 99999, revision: 2 }

    await expect(store.update({ ...listed, income_b: 34250 })).rejects.toMatchObject({ category: 'conflict' })
    // The server row is untouched — nothing was silently overwritten.
    expect(mock().tables[TABLE][0]).toMatchObject({ income_b: 99999, revision: 2 })
    // Outbox semantics: the optimistic local patch stays visible and the
    // operation is retained as a failed conflict (dirty) until resolved.
    expect((cache().submissions as { income_b: number }[])[0].income_b).toBe(34250)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(true)
    expect(syncCoordinator.getConflicts()).toHaveLength(1)
    expect(await store.list()).toEqual([expect.objectContaining({ id: 's1', income_b: 34250 })]) // dirty log wins reads
  })

  it('update: cloud error rejects and keeps the edit dirty for replay', async () => {
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', revision: 1, ...sub() }]
    const [listed] = await store.list()
    mock().control.failing.add(TABLE)
    await expect(store.update({ ...listed, income_b: 1 })).rejects.toBeTruthy()
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty(TABLE)).toBe(true)
    expect(syncCoordinator.getConflicts()).toHaveLength(0)
  })

  it('remove: cloud error throws', async () => {
    mock().control.failing.add(TABLE)
    await expect(store.remove('s1')).rejects.toBeTruthy()
  })

  it('does not expose household A cache or outbox in household B', async () => {
    mock().control.failing.add(TABLE)
    await expect(store.add(sub() as never)).rejects.toBeTruthy()
    const sync = await import('./sync')
    sync.activateSyncIdentity({ userId: 'test-user', householdId: 'house-b' })
    expect(sync.syncCoordinator.readScoped('bostadskalkyl_salary_cache_v1')).toBeNull()
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
  })
})

describe('one-time legacy import', () => {
  beforeEach(() => { mem.set(scoped('legacy-import-complete'), '1') })
  it('legacy present + no cloud row: seeded once and the flag is set', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify([{ id: 'legacy-1', ...sub() }]))
    await store.list()
    expect(mock().tables[TABLE].some((r) => r.id === 'legacy-1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('import error: flag stays unset so it retries next call', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify([{ id: 'legacy-1', ...sub() }]))
    mock().control.failing.add(TABLE)
    await store.list()
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()
  })

  it('invalid assigned legacy data neither mutates nor sets the flag, then retries after correction', async () => {
    const key = scoped(store.STORAGE_KEY)
    mem.set(key, JSON.stringify([{ id: 'legacy-1', ...sub({ month: '2024-13' }) }]))
    await store.list()
    expect(mock().tables[TABLE] || []).toHaveLength(0)
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()

    mem.set(key, JSON.stringify([{ id: 'legacy-1', ...sub() }]))
    await store.list()
    expect(mock().tables[TABLE].some((row) => row.id === 'legacy-1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('flag already set: legacy data is not re-imported', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify([{ id: 'legacy-1', ...sub() }]))
    await store.list()
    expect(mock().tables[TABLE]).toHaveLength(0)
  })
})

describe('store-specific: v1 -> v2 migration (income_items synthesis)', () => {
  it('a v1 row (scalar income_a/income_b, no income_items) gets one item per person on read', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', ...sub({ income_a: 30000, income_b: 25000 }) }]
    delete (mock().tables[TABLE][0] as Record<string, unknown>).income_items
    const rows = await store.list()
    expect(rows[0].income_items).toEqual([
      { owner: 'a', label: 'Lön / Salary', amount: 30000 },
      { owner: 'b', label: 'Lön / Salary', amount: 25000 },
    ])
  })

  it('uses the domain-neutral submission defaults for missing legacy names', () => {
    expect(store.parseSubmission({ month: '2024-01', income_a: 1, income_b: 2 })?.person_a_name).toBe('')
    expect(store.parseSubmission({ month: '2024-01', income_a: 1, income_b: 2 })?.person_b_name).toBe('')
  })

  it('a v2 row (income_items already present) is returned untouched', async () => {
    mem.set(IMPORT_FLAG, '1')
    const items = [{ owner: 'a', label: 'Bonus', amount: 5000 }]
    mock().tables[TABLE] = [{ id: 's1', created_at: '2026-07-15T10:00:00.000Z', ...sub(), income_items: items }]
    const rows = await store.list()
    expect(rows[0].income_items).toEqual(items)
  })
})

describe('import validation boundary', () => {
  it('rejects a malformed backup before mutating Supabase', async () => {
    await expect(store.importJSON(JSON.stringify([{ ...sub(), id: '', created_at: 'not-a-timestamp' }]))).rejects.toThrow()
    expect(mock().tables[TABLE] || []).toHaveLength(0)
  })
})

describe('reading salary submissions from the cloud', () => {
  const cloudRow = (n: number, over: Record<string, unknown> = {}) => ({
    ...sub(), id: `sub-${String(n).padStart(5, '0')}`, revision: 1,
    created_at: new Date(Date.UTC(2020, 0, 1) + ((n * 7) % 2000) * 86_400_000).toISOString(), ...over,
  })
  const seed = (count: number) => { mock().tables[TABLE] = Array.from({ length: count }, (_, n) => cloudRow(n)) }
  const ids = (rows: { id?: string }[]) => rows.map((row) => row.id)
  const failed = async () => [...(await import('./read-status')).failedReads()]
  const sync = () => import('./sync')

  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('returns, saves and backs up all 1001 rows, though the server cuts a list at 1000', async () => {
    seed(1001)
    const rows = await store.list()
    expect(new Set(ids(rows)).size).toBe(1001)
    expect(cache().submissions).toEqual(rows)
    expect(JSON.parse(await store.exportJSON()).submissions).toHaveLength(1001)
    expect(await failed()).toEqual([])
  })

  it.each([
    ['the only page', 3, 1], ['the second page', 1001, 2],
  ])('leaves the local copy as it was, and says so, when %s fails', async (_name, count, page) => {
    seed(2)
    const before = await store.list()
    const copy = mem.get(CACHE_KEY)
    seed(count)
    let pages = 0
    const failOn = (next: number) => { if (next === page) mock().control.failing.add(TABLE) }
    mock().control.inTransit = (table) => { if (table === TABLE) failOn(++pages + 1) }
    failOn(1)
    expect(await store.list()).toEqual(before)
    expect(pages).toBe(page)
    expect(mem.get(CACHE_KEY)).toBe(copy)
    expect(await failed()).toEqual([TABLE])
  })

  it('keeps the local copy when every row in the cloud is unreadable', async () => {
    seed(2)
    const before = await store.list()
    const copy = mem.get(CACHE_KEY)
    mock().tables[TABLE] = [cloudRow(0, { month: 'x' }), cloudRow(1, { month: 'y' })]
    expect(await store.list()).toEqual(before)
    expect(mem.get(CACHE_KEY)).toBe(copy)
    expect(await failed()).toEqual([TABLE])
  })

  it('does not overwrite a change that is made and saved while the rows are on their way', async () => {
    seed(3)
    await store.list()
    let added = false
    mock().control.inTransit = async (table) => {
      if (table !== TABLE || added) return
      added = true
      await store.add(sub({ id: 'mid', created_at: '2030-01-01T00:00:00.000Z' }) as never)
    }
    const rows = await store.list()
    expect((await sync()).syncCoordinator.isDirty(TABLE)).toBe(false)
    expect(rows[0].id).toBe('mid')
    expect(ids(cache().submissions as { id: string }[])).toEqual(ids(rows))
  })

  it('keeps the order: newest first by the time itself, however it is written, then by id', async () => {
    const at = (id: string, created_at: string) => ({ ...cloudRow(1), id, created_at })
    mock().tables[TABLE] = [
      at('a', '2026-01-01T10:00:00+00:00'),
      at('b', '2026-01-01T10:00:00.5+00:00'),
      at('c', '2026-01-01T10:00:00.000001Z'),
      at('d', '2026-01-01T11:00:00+02:00'),
      at('e', '2026-02-01T10:00:00+00:00'),
      at('f', '2026-02-01T10:00:00+00:00'),
    ]
    const order = ['f', 'e', 'b', 'c', 'a', 'd']
    expect(ids(await store.list())).toEqual(order)
    mock().control.failing.add(TABLE)
    expect(ids(await store.list())).toEqual(order)
  })

  it("shows the rows when they cannot be saved here, and never undoes the partner's change", async () => {
    seed(1)
    const [old] = await store.list()
    Object.assign(mock().tables[TABLE][0], { income_a: 99_000, revision: 2 }) // the partner's edit
    full = (key) => key.endsWith('bostadskalkyl_salary_cache_v1')
    expect(await store.list()).toMatchObject([{ income_a: 99_000 }])
    // The next edit starts from the old local copy, with its old amount.
    await expect(store.update({ ...old, note: 'ny' })).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables[TABLE]).toMatchObject([{ income_a: 99_000, revision: 2 }])
  })
})

describe('more submissions than one call takes (plan 204)', () => {
  const rows = Array.from({ length: 1001 }, (_, n) => ({ id: `sub-${String(n).padStart(4, '0')}`, created_at: '2026-07-15T10:00:00.000Z', ...sub() }))
  const cloudIds = () => (mock().tables[TABLE] ?? []).map((row) => row.id)

  it('a backup is imported in parts, once', async () => {
    mem.set(IMPORT_FLAG, '1')
    const backup = JSON.stringify({ version: 1, submissions: rows })
    await expect(store.importJSON(backup)).resolves.toBe(1001)
    expect(cloudIds()).toEqual(rows.map((row) => row.id))
    expect(await store.list()).toHaveLength(1001)
    await expect(store.importJSON(backup)).resolves.toBe(0)
    expect(cloudIds()).toHaveLength(1001)
  })

  it('so is the history from before the cloud', async () => {
    mem.set(scoped('legacy-import-complete'), '1')
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({ submissions: rows }))
    expect(await store.list()).toHaveLength(1001)
    expect(cloudIds()).toEqual(rows.map((row) => row.id))
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })
})
