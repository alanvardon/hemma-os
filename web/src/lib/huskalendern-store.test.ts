import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
const mock = () => holder.current

const mem = new Map<string, string>()
let store: typeof import('./huskalendern-store')
let sync: typeof import('./sync')
let status: typeof import('./read-status')
let full: (key: string) => boolean

const draft = {
  type: 'log' as const,
  title: 'Nytt tak',
  category: 'underhåll',
  date: '2026-07-13',
  cost: 125_000,
  vendor: 'Tak AB',
  interval_years: 30,
  remind_days: 60,
  notes: null,
}

beforeEach(async () => {
  mem.clear()
  full = () => false
  vi.stubGlobal('localStorage', {
    get length() { return mem.size },
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full(key)) throw new Error('QuotaExceededError')
      mem.set(key, value)
    },
    removeItem: (key: string) => { mem.delete(key) },
    key: (index: number) => [...mem.keys()][index] ?? null,
    clear: () => mem.clear(),
  })
  vi.resetModules()
  store = await import('./huskalendern-store')
  sync = await import('./sync')
  status = await import('./read-status')
  sync.activateSyncIdentity({ userId: 'user-a', householdId: 'house-a' })
  Object.keys(mock().tables).forEach((key) => delete mock().tables[key])
  mock().control.fail = false
  mock().control.failing.clear()
  mock().control.inTransit = null
})

describe('house items durable persistence', () => {
  it('upserts successfully and patches the scoped cache', async () => {
    const saved = await store.addItem(draft)
    expect(mock().tables.house_items).toMatchObject([{ id: saved.id, title: 'Nytt tak' }])
    expect(store.cachedSnapshot().items).toMatchObject([{ id: saved.id, title: 'Nytt tak' }])
    expect(sync.syncCoordinator.isDirty('house_items')).toBe(false)
  })

  it('keeps a resolved cloud error dirty across reload, then replays it', async () => {
    mock().control.failing.add('house_items')
    const promise = store.addItem(draft)
    await expect(promise).rejects.toBeTruthy()
    const local = store.cachedSnapshot().items[0]
    expect(local.title).toBe('Nytt tak')
    expect(sync.syncCoordinator.isDirty('house_items')).toBe(true)

    mock().control.failing.delete('house_items')
    expect(await store.listItems()).toMatchObject([{ id: local.id, title: 'Nytt tak' }])
    expect(mock().tables.house_items ?? []).toEqual([])
    await sync.syncCoordinator.replay()
    expect(mock().tables.house_items).toMatchObject([{ id: local.id }])
    expect(sync.syncCoordinator.isDirty('house_items')).toBe(false)
  })

  it('keeps a failed delete tombstone until replay succeeds', async () => {
    const saved = await store.addItem(draft)
    mock().control.failing.add('house_items')
    await expect(store.removeItem(saved.id)).rejects.toBeTruthy()
    expect(store.cachedSnapshot().items).toEqual([])
    expect(mock().tables.house_items).toHaveLength(1)
    expect(await store.listItems()).toEqual([])

    mock().control.failing.delete('house_items')
    await sync.syncCoordinator.replay()
    expect(mock().tables.house_items).toEqual([])
  })

  it('does not expose household A cache after activating household B', async () => {
    mock().control.failing.add('house_items')
    await expect(store.addItem(draft)).rejects.toBeTruthy()
    sync.activateSyncIdentity({ userId: 'user-b', householdId: 'house-b' })
    expect(store.cachedSnapshot().items).toEqual([])
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
  })
})

// `auto` marks a row calculated from another tool (plan 210), which must never be saved.
describe('the mark on calculated rows', () => {
  const auto = { source: 'rate-end', path: '/bolanekoll' } as const
  let sent: string[]
  beforeEach(() => {
    sent = []
    mock().control.onRpc = (_name, args) => { sent.push(JSON.stringify(args)) }
  })
  afterEach(() => { mock().control.onRpc = null })

  /** The row is in what was written, so a missing mark is not a missing write; the mark is not. */
  function expectOnlyTheRow(written: string[], title: string) {
    expect(written.filter((text) => text.includes(title))).not.toEqual([])
    expect(written.filter((text) => /"auto"|rate-end|bolanekoll/.test(text))).toEqual([])
  }

  it('is neither sent nor kept on the device by addItem or updateItem', async () => {
    const saved = await store.addItem({ ...draft, title: 'Ny rad', auto })
    expect(saved).not.toHaveProperty('auto')
    expectOnlyTheRow(sent, 'Ny rad')
    expectOnlyTheRow([...mem.values()], 'Ny rad')

    expect(await store.updateItem(saved.id, { title: 'Ändrad rad', auto })).not.toHaveProperty('auto')
    expectOnlyTheRow(sent, 'Ändrad rad')
    expectOnlyTheRow([...mem.values()], 'Ändrad rad')
    expect(mock().tables.house_items).toHaveLength(1)
    expect(mock().tables.house_items[0]).not.toHaveProperty('auto')
  })

  it('is not in the queue either, when the writes have to wait for the cloud', async () => {
    const saved = await store.addItem(draft)
    mock().control.failing.add('house_items')
    await expect(store.addItem({ ...draft, title: 'Ny rad', auto })).rejects.toBeTruthy()
    await expect(store.updateItem(saved.id, { title: 'Ändrad rad', auto })).rejects.toBeTruthy()
    const queue = sync.syncCoordinator.getOutbox().map((operation) => JSON.stringify(operation))
    expectOnlyTheRow(queue, 'Ny rad')
    expectOnlyTheRow(queue, 'Ändrad rad')
    expectOnlyTheRow([...mem.values()], 'Ändrad rad')
  })
})

describe('reading house items from the cloud', () => {
  const CACHE = 'bostadskalkyl_house_items_cache_v1'
  const cloudRow = (n: number) => ({
    ...draft, id: `item-${String(n).padStart(5, '0')}`, revision: 1,
    created_at: '2026-01-01T00:00:00+00:00', title: `Post ${n}`,
    date: new Date(Date.UTC(2020, 0, 1 + ((n * 7) % 2000))).toISOString().slice(0, 10),
  })
  const seed = (count: number) => { mock().tables.house_items = Array.from({ length: count }, (_, n) => cloudRow(n)) }
  const localCopy = () => sync.syncCoordinator.readScoped(CACHE)
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id)

  it('returns and saves all 1001 rows, though the server cuts a list at 1000', async () => {
    seed(1001)
    const items = await store.listItems()
    expect(new Set(ids(items)).size).toBe(1001)
    expect(JSON.parse(localCopy()!).items).toEqual(items)
    expect(store.cachedSnapshot().items).toEqual(items)
    expect(status.failedReads().size).toBe(0)
  })

  it.each([
    ['the only page', 3, 1], ['the second page', 1001, 2],
  ])('leaves the local copy as it was, and says so, when %s fails', async (_name, count, page) => {
    seed(2)
    const before = await store.listItems()
    const copy = localCopy()
    seed(count)
    let pages = 0
    const failOn = (next: number) => { if (next === page) mock().control.failing.add('house_items') }
    mock().control.inTransit = (table) => { if (table === 'house_items') failOn(++pages + 1) }
    failOn(1)
    expect(await store.listItems()).toEqual(before)
    expect(pages).toBe(page)
    expect(localCopy()).toBe(copy)
    expect([...status.failedReads()]).toEqual(['house_items'])
  })

  it('does not overwrite an edit that is made and saved while the rows are on their way', async () => {
    seed(3)
    await store.listItems()
    let edited = false
    mock().control.inTransit = async (table) => {
      if (table !== 'house_items' || edited) return
      edited = true
      await store.updateItem('item-00001', { cost: 99_000 })
    }
    const items = await store.listItems()
    expect(sync.syncCoordinator.isDirty('house_items')).toBe(false)
    expect(items.find((item) => item.id === 'item-00001')).toMatchObject({ cost: 99_000 })
    expect(store.cachedSnapshot().items).toEqual(items)
    // The edit's revision is still the known one, so the next edit is no conflict.
    await store.updateItem('item-00001', { notes: 'klart' })
    expect(mock().tables.house_items[1]).toMatchObject({ cost: 99_000, notes: 'klart', revision: 3 })
  })

  it('keeps the order: undated first, then by date, then by when it was added', async () => {
    const at = (id: string, date: string | null, created_at: string) => ({ ...cloudRow(1), id, date, created_at })
    mock().tables.house_items = [
      at('a', '2027-05-01', '2026-01-01T00:00:00+00:00'),
      at('b', '2025-05-01', '2026-01-03T00:00:00+00:00'),
      at('c', '2025-05-01', '2026-01-02T00:00:00+00:00'),
      at('d', null, '2026-01-04T00:00:00+00:00'),
    ]
    expect(ids(await store.listItems())).toEqual(['d', 'c', 'b', 'a'])
    expect(ids(store.cachedSnapshot().items)).toEqual(['d', 'c', 'b', 'a'])
  })

  it("never undoes the partner's change after a read that could not be saved on this device", async () => {
    seed(1)
    await store.listItems()
    Object.assign(mock().tables.house_items[0], { cost: 250_000, revision: 2 }) // the partner's edit
    full = (key) => key.endsWith(CACHE)
    expect(await store.listItems()).toMatchObject([{ cost: 250_000 }])

    // The next edit starts from the old local copy, which still says 125 000.
    await expect(store.updateItem('item-00000', { notes: 'ring dem' })).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables.house_items).toMatchObject([{ cost: 250_000, revision: 2 }])
  })
})

describe('how often something comes back', () => {
  const job = { ...draft, type: 'contract' as const, title: 'Radonmätning', category: 'besiktning', date: '2027-02-01', cost: null, vendor: null, interval_years: 10 }

  it('is kept for something to do, in the cloud and on the device', async () => {
    const saved = await store.addItem(job)
    expect(saved.interval_years).toBe(10)
    expect(mock().tables.house_items).toMatchObject([{ type: 'contract', interval_years: 10 }])
    expect(store.cachedSnapshot().items).toMatchObject([{ interval_years: 10 }])
    expect((await store.updateItem(saved.id, { title: 'Mäta radon' }))?.interval_years).toBe(10)
  })

  it('is cleared when it is or becomes a contract', async () => {
    expect((await store.addItem({ ...job, category: 'avtal' })).interval_years).toBeNull()
    const saved = await store.addItem(job)
    expect((await store.updateItem(saved.id, { category: 'avtal' }))?.interval_years).toBeNull()
    expect(mock().tables.house_items.every((row) => row.interval_years === null)).toBe(true)
  })
})

describe('markDone', () => {
  const sweep = { ...draft, title: 'Sotning', category: 'besiktning', date: '2024-11-20', cost: 900, vendor: 'Sotarn', interval_years: 2, notes: 'Stegen är hal' }
  const rows = () => mock().tables.house_items.map(({ id, type, date, interval_years, cost, notes, vendor }) => ({ id, type, date, interval_years, cost, notes, vendor }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))

  it('keeps the last time as history and counts the next from the new date', async () => {
    const before = await store.addItem(sweep)
    const receipt = await store.markDone(before.id, '2026-12-28')
    expect(rows()).toEqual([
      { id: before.id, type: 'log', date: '2024-11-20', interval_years: null, cost: 900, notes: 'Stegen är hal', vendor: 'Sotarn' },
      // What it cost this time isn't known.
      { id: receipt!.added!.id, type: 'log', date: '2026-12-28', interval_years: 2, cost: null, notes: null, vendor: 'Sotarn' },
    ])
    expect(store.cachedSnapshot().items).toHaveLength(2)

    await store.undoDone(receipt!)
    expect(rows()).toEqual([{ id: before.id, type: 'log', date: '2024-11-20', interval_years: 2, cost: 900, notes: 'Stegen är hal', vendor: 'Sotarn' }])
    expect(store.cachedSnapshot().items).toEqual([before])
  })

  it('makes a job that had not been done before into something done', async () => {
    const before = await store.addItem({ ...sweep, type: 'contract', date: '2027-01-10', cost: 1_200 })
    const receipt = await store.markDone(before.id, '2026-12-28')
    expect(receipt!.added).toBeNull()
    expect(rows()).toEqual([{ id: before.id, type: 'log', date: '2026-12-28', interval_years: 2, cost: 1_200, notes: 'Stegen är hal', vendor: 'Sotarn' }])
    await store.undoDone(receipt!)
    expect(rows()).toMatchObject([{ type: 'contract', date: '2027-01-10' }])
  })

  it('does nothing to a row that is gone', async () => {
    expect(await store.markDone('gone', '2026-12-28')).toBeNull()
    expect(mock().tables.house_items ?? []).toEqual([])
  })

  it('says that the cloud refused, keeps both rows on the device and sends them later', async () => {
    const before = await store.addItem(sweep)
    mock().control.failing.add('house_items')
    await expect(store.markDone(before.id, '2026-12-28')).rejects.toBeTruthy()
    expect(rows()).toMatchObject([{ date: '2024-11-20', interval_years: 2 }]) // never half of it
    expect(store.cachedSnapshot().items.map((item) => [item.date, item.interval_years])).toEqual([['2024-11-20', null], ['2026-12-28', 2]])

    mock().control.failing.delete('house_items')
    await sync.syncCoordinator.replay()
    expect(rows()).toMatchObject([{ date: '2024-11-20', interval_years: null }, { date: '2026-12-28', interval_years: 2 }])
  })

  it('leaves the job listed twice, never gone, when the second half of an undo fails', async () => {
    const before = await store.addItem(sweep)
    const receipt = await store.markDone(before.id, '2026-12-28')
    mock().control.failing.add('house_items')
    await expect(store.undoDone(receipt!)).rejects.toBeTruthy()
    expect(store.cachedSnapshot().items.find((item) => item.id === before.id)?.interval_years).toBe(2)
  })
})
