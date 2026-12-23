import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'

// See mortgage-store.test.ts for why this shape (vi.hoisted holder + a fresh
// module import + manual mock-state clearing) is needed every test.
const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
const mock = () => holder.current

import { errorsFor, type WarningMessages } from './i18n/errors'
const warnHolder = vi.hoisted(() => ({ spy: vi.fn() }))
vi.mock('./persistence-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persistence-error')>()
  return { ...actual, reportPersistenceWarning: (message: (w: WarningMessages) => string) => warnHolder.spy(message(errorsFor('sv').warnings)) }
})
const warnSpy = () => warnHolder.spy

const PREFIX = 'hemma-sync-v1:test-user:test-house:'
const scoped = (key: string) => PREFIX + key
const CACHE_KEY = scoped('bostadskalkyl_monthend_cache_v1')
const IMPORT_FLAG = scoped('bostadskalkyl_monthend_supabase_imported')

const mem = new Map<string, string>()
let full: (key: string) => boolean
let store: typeof import('./manadsavslut-store')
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
  warnSpy().mockClear()
  vi.resetModules()
  store = await import('./manadsavslut-store')
  const { activateSyncIdentity } = await import('./sync')
  activateSyncIdentity({ userId: 'test-user', householdId: 'test-house' })
  Object.keys(mock().tables).forEach((k) => delete mock().tables[k])
  mock().control.fail = false
  mock().control.failing.clear()
  mock().control.lostResponseOnce.clear()
  Object.keys(mock().control.errors).forEach((key) => delete mock().control.errors[key])
  Object.keys(mock().control.rpcHandlers).forEach((key) => delete mock().control.rpcHandlers[key])
  mock().control.inTransit = null
  mock().control.onRpc = null
})

function cache(): Record<string, unknown> {
  return JSON.parse(mem.get(CACHE_KEY) || '{}')
}

const itemDraft = (over: Partial<Record<string, unknown>> = {}) => ({
  date_purchased: '2024-01-01', description: 'Ica', enter_amount: 100, split: true, amount: 100,
  fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '',
  personal_items: [], personal_a: 0, personal_b: 0, source: '', ...over,
})
const CREATED = '2026-07-15T10:00:00.000Z'
const itemRow = (id: string, over: Partial<Record<string, unknown>> = {}) => ({ id, created_at: CREATED, ...itemDraft(), ...over })
const paymentRow = (id: string, over: Partial<Record<string, unknown>> = {}) => ({ id, created_at: CREATED, item_ids: [], from_person: null, to_person: null, amount: 0, period_label: '', note: '', ...over })

describe('read path', () => {
  it('distinguishes an authoritative empty cloud result from unavailable data', async () => {
    mem.set(IMPORT_FLAG, '1')

    await expect(store.listItemsDetailed()).resolves.toEqual({
      rows: [],
      source: 'cloud',
      degraded: false,
      rejectedRowCount: 0,
      diagnostics: [],
      allCloudRowsRejected: false,
    })
  })

  it('cloud ok: listItems writes through to the cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [itemRow('i1')]
    const result = await store.listItemsDetailed()
    expect(result).toMatchObject({
      source: 'cloud',
      degraded: false,
      rejectedRowCount: 0,
      allCloudRowsRejected: false,
    })
    expect(result.rows).toHaveLength(1)
    expect((cache().items as unknown[])).toHaveLength(1)
  })

  it('normalizes an exact day-first legacy cloud date without passively mutating cloud', async () => {
    mem.set(IMPORT_FLAG, '1')
    const cloudRow = itemRow('legacy-date', { date_purchased: '01/02/2026' })
    mock().tables.monthend_items = [cloudRow]

    const result = await store.listItemsDetailed()

    expect(result).toMatchObject({
      source: 'cloud',
      degraded: false,
      rejectedRowCount: 0,
      allCloudRowsRejected: false,
      rows: [expect.objectContaining({ id: 'legacy-date', date_purchased: '2026-02-01' })],
    })
    expect((cache().items as { date_purchased: string }[])[0].date_purchased).toBe('2026-02-01')
    expect(mock().tables.monthend_items).toEqual([cloudRow])
  })

  it('cloud error with a populated cache returns explicitly degraded cached rows', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [itemRow('cached', { description: 'X' })], payments: [], settings: {} }))
    mock().control.failing.add('monthend_items')
    const result = await store.listItemsDetailed()
    expect(result).toMatchObject({
      source: 'cache',
      degraded: true,
      rejectedRowCount: 0,
      allCloudRowsRejected: false,
    })
    expect(result.rows.map((r) => r.id)).toEqual(['cached'])
  })

  it('normalizes an exact day-first legacy cache date while cloud is unavailable', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('cached-legacy', { date_purchased: '01/02/2026' })],
      payments: [],
      settings: {},
    }))
    mock().control.failing.add('monthend_items')

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      source: 'cache',
      degraded: true,
      rejectedRowCount: 0,
      rows: [expect.objectContaining({ id: 'cached-legacy', date_purchased: '2026-02-01' })],
    })
  })

  it('cloud error with a cold cache is unavailable rather than authoritative empty', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().control.failing.add('monthend_items')

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      rows: [],
      source: 'unavailable',
      degraded: true,
      rejectedRowCount: 0,
      allCloudRowsRejected: false,
    })
  })

  it('partial cloud salvage keeps the valid sibling and reports structural diagnostics', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [itemRow('valid'), itemRow('bad', { enter_amount: 'not-a-number' })]
    const result = await store.listItemsDetailed()

    expect(result).toMatchObject({
      source: 'cloud',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[1].enter_amount', code: 'invalid_number' }],
      allCloudRowsRejected: false,
    })
    expect(result.rows.map((row) => row.id)).toEqual(['valid'])
    expect((cache().items as { id: string }[]).map((row) => row.id)).toEqual(['valid'])
  })

  it('distinguishes an invalid creation timestamp from an invalid purchase date', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [
      itemRow('bad-created', { created_at: 'not-a-timestamp' }),
      itemRow('bad-purchased', { date_purchased: '01/02/26' }),
    ]

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      source: 'unavailable',
      degraded: true,
      rejectedRowCount: 2,
      diagnostics: [
        { fieldPath: 'items[0].created_at', code: 'invalid_datetime', shape: 'AAA-A-AAAAAAAAA' },
        { fieldPath: 'items[1].date_purchased', code: 'invalid_date', shape: 'NN/NN/NN' },
      ],
      allCloudRowsRejected: true,
    })
  })

  it('all-rejected cloud rows preserve and return a populated last-known-good cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [itemRow('cached')], payments: [], settings: {} }))
    mock().tables.monthend_items = [itemRow('invalid', { date_purchased: '01/02/26' })]

    const result = await store.listItemsDetailed()

    expect(result).toMatchObject({
      source: 'cache',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[0].date_purchased', code: 'invalid_date' }],
      allCloudRowsRejected: true,
    })
    expect(result.rows.map((row) => row.id)).toEqual(['cached'])
    expect((cache().items as { id: string }[]).map((row) => row.id)).toEqual(['cached'])
    expect(mock().tables.monthend_items).toEqual([itemRow('invalid', { date_purchased: '01/02/26' })])
  })

  it('all-rejected cloud rows with a cold cache return the safe unavailable state', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [itemRow('invalid', { enter_amount: '100' })]

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      rows: [],
      source: 'unavailable',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[0].enter_amount', code: 'invalid_number' }],
      allCloudRowsRejected: true,
    })
    expect(mem.has(CACHE_KEY)).toBe(false)
  })

  it('cloud error with an all-invalid cache is unavailable and reports cache field paths', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('private-cache-id', { date_purchased: 'private-date-value' })],
      payments: [],
      settings: {},
    }))
    mock().control.failing.add('monthend_items')

    const result = await store.listItemsDetailed()

    expect(result).toMatchObject({
      rows: [],
      source: 'unavailable',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[0].date_purchased', code: 'invalid_date' }],
      allCloudRowsRejected: false,
    })
    expect(JSON.stringify(result.diagnostics)).not.toContain('private-cache-id')
    expect(JSON.stringify(result.diagnostics)).not.toContain('private-date-value')
  })

  it('cloud error with only a missing-payment cache item is unavailable with a structural diagnostic', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('private-item-id', { payment_id: 'private-missing-payment-id' })],
      payments: [],
      settings: {},
    }))
    mock().control.failing.add('monthend_items')

    const result = await store.listItemsDetailed()

    expect(result).toMatchObject({
      rows: [],
      source: 'unavailable',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[0].payment_id', code: 'invalid_reference' }],
      allCloudRowsRejected: false,
    })
    expect(JSON.stringify(result.diagnostics)).not.toContain('private-item-id')
    expect(JSON.stringify(result.diagnostics)).not.toContain('private-missing-payment-id')
  })

  it('cloud error with a partially readable cache keeps valid items and diagnoses rejected references', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [
        itemRow('valid-cache-item'),
        itemRow('rejected-cache-item', { payment_id: 'missing-payment' }),
      ],
      payments: [],
      settings: {},
    }))
    mock().control.failing.add('monthend_items')

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      rows: [expect.objectContaining({ id: 'valid-cache-item' })],
      source: 'cache',
      degraded: true,
      rejectedRowCount: 1,
      diagnostics: [{ fieldPath: 'items[1].payment_id', code: 'invalid_reference' }],
      allCloudRowsRejected: false,
    })
  })

  it('does not surface unrelated cache payment or settings rejections as item diagnostics', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('valid-cache-item')],
      payments: [paymentRow('invalid-payment', { amount: 'invalid' })],
      settings: { person_a_name: 123 },
    }))
    mock().control.failing.add('monthend_items')

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      rows: [expect.objectContaining({ id: 'valid-cache-item' })],
      source: 'cache',
      degraded: true,
      rejectedRowCount: 0,
      diagnostics: [],
      allCloudRowsRejected: false,
    })
  })

  it('cloud error with a valid empty cache remains a degraded cache result', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [], payments: [], settings: {} }))
    mock().control.failing.add('monthend_items')

    await expect(store.listItemsDetailed()).resolves.toMatchObject({
      rows: [],
      source: 'cache',
      degraded: true,
      rejectedRowCount: 0,
      diagnostics: [],
      allCloudRowsRejected: false,
    })
  })

  it('retains listItems as a rows-only compatibility wrapper', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [itemRow('visible')]

    expect((await store.listItems()).map((row) => row.id)).toEqual(['visible'])
  })
})

describe('write path', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('addItem: success patches the cache and resolves the saved row', async () => {
    const saved = await store.addItem(itemDraft() as never)
    expect(mock().tables.monthend_items).toHaveLength(1)
    expect((cache().items as { id: string }[])[0].id).toBe(saved.id)
  })

  it('addItem canonicalizes an exact day-first date in the saved row, cloud and cache', async () => {
    const saved = await store.addItem(itemDraft({ date_purchased: '01/02/2026' }) as never)

    expect(saved.date_purchased).toBe('2026-02-01')
    expect(mock().tables.monthend_items[0].date_purchased).toBe('2026-02-01')
    expect((cache().items as { date_purchased: string }[])[0].date_purchased).toBe('2026-02-01')
  })

  it('addItems canonicalizes CSV-style day-first dates atomically', async () => {
    const saved = await store.addItems([
      itemDraft({ description: 'First', date_purchased: '01/02/2026' }),
      itemDraft({ description: 'Second', date_purchased: '29/02/2024' }),
    ] as never)

    expect(saved.map((row) => row.date_purchased)).toEqual(['2026-02-01', '2024-02-29'])
    expect(mock().tables.monthend_items.map((row) => row.date_purchased)).toEqual(['2026-02-01', '2024-02-29'])
    expect((cache().items as { date_purchased: string }[]).map((row) => row.date_purchased)).toEqual(['2026-02-01', '2024-02-29'])
  })

  it.each(['01/02/26', '13/6/26', '02-01-2026', '31/04/2026'])(
    'rejects unsupported or impossible future item date %s before cloud/cache mutation',
    async (date_purchased) => {
      await expect(store.addItem(itemDraft({ date_purchased }) as never)).rejects.toThrow('Invalid item date')
      expect(mock().tables.monthend_items || []).toHaveLength(0)
      expect((cache().items as unknown[] | undefined) || []).toHaveLength(0)
      const { syncCoordinator } = await import('./sync')
      expect(syncCoordinator.isDirty('monthend_items')).toBe(false)
    },
  )

  it('rejects an addItems batch atomically when one future date is unsupported', async () => {
    await expect(store.addItems([
      itemDraft({ date_purchased: '01/02/2026' }),
      itemDraft({ date_purchased: '01/02/26' }),
    ] as never)).rejects.toThrow('Invalid item date')

    expect(mock().tables.monthend_items || []).toHaveLength(0)
    expect((cache().items as unknown[] | undefined) || []).toHaveLength(0)
  })

  it('addItem: cloud error throws', async () => {
    mock().control.failing.add('monthend_items')
    await expect(store.addItem(itemDraft() as never)).rejects.toBeTruthy()
  })

  it('addItem: cloud error keeps the local row dirty for replay', async () => {
    mock().control.failing.add('monthend_items')
    await expect(store.addItem(itemDraft() as never)).rejects.toBeTruthy()
    expect((cache().items as unknown[] | undefined) || []).toHaveLength(1)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty('monthend_items')).toBe(true)
  })

  // settle() is one atomic `sync_settle_items` RPC; removePayment() uses the
  // revision-aware `sync_unsettle_payment` mirror. The mock has no SQL engine, so each test wires a
  // handler that records the args and returns success — cache patching is what
  // these assert on (the DB transaction is exercised by the migration itself).
  it('settle: one RPC records the payment and flips settled items to paid', async () => {
    mock().tables.monthend_items = [itemRow('i1')]
    // Seed the cache so the post-success patch has the item to flip.
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [itemRow('i1')], payments: [], settings: {} }))
    await store.listItems()
    let seen: Record<string, unknown> | null = null
    mock().control.rpcHandlers.sync_settle_items = (raw) => {
      seen = raw as Record<string, unknown>
      const input = raw as { p_payment: { id: string }; p_expected_revisions: Record<string, number | null> }
      return { status: 'applied', revisions: Object.fromEntries(Object.keys(input.p_expected_revisions).map((key) => [key, key.startsWith('monthend_payments:') ? 1 : 2])) }
    }
    const payment = await store.settle({ item_ids: ['i1'], from_person: 'b', to_person: 'a', amount: 100, period_label: '2024-01', note: '' })
    // Called with the stamped id + the settle payload mapped to p_* args.
    expect(seen).toMatchObject({ p_payment: { id: payment.id, item_ids: ['i1'], from_person: 'b', to_person: 'a', amount: 100, period_label: '2024-01', note: '' } })
    // Cache patched after success: payment recorded, item flipped to paid.
    expect((cache().payments as { id: string }[])[0].id).toBe(payment.id)
    expect((cache().items as { paid: boolean; payment_id: string }[])[0]).toMatchObject({ paid: true, payment_id: payment.id })
  })

  it('settle: RPC failure keeps the settlement locally dirty', async () => {
    mock().tables.monthend_items = [itemRow('i1')]
    mock().control.failing.add('sync_settle_items')
    await expect(store.settle({ item_ids: ['i1'], from_person: 'b', to_person: 'a', amount: 100, period_label: '2024-01', note: '' })).rejects.toBeTruthy()
    expect((cache().payments as unknown[] | undefined) || []).toHaveLength(1)
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty('monthend-settlements')).toBe(true)
  })

  it('settle: a lost response after commit is verified by stable payment id', async () => {
    mock().control.lostResponseOnce.add('sync_settle_items')
    await expect(store.settle({
      id: 'pay-lost', item_ids: [], from_person: 'a', to_person: 'b', amount: 10,
      period_label: 'Juli', note: '', created_at: '2026-07-14T12:00:00.000Z',
    } as never)).resolves.toMatchObject({ id: 'pay-lost' })
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty('monthend-settlements')).toBe(false)
  })

  it('settle: an unrelated row with the same id does not acknowledge a lost response', async () => {
    mock().tables.monthend_payments = [{
      id: 'pay-collision', item_ids: [], from_person: 'a', to_person: 'b', amount: 999,
      period_label: 'Juli', note: '', created_at: '2026-07-14T12:00:00.000Z',
    }]
    await expect(store.settle({
      id: 'pay-collision', item_ids: [], from_person: 'a', to_person: 'b', amount: 10,
      period_label: 'Juli', note: '', created_at: '2026-07-14T12:00:00.000Z',
    } as never)).rejects.toBeTruthy()
    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.isDirty('monthend-settlements')).toBe(true)
  })

  it('removePayment: one RPC un-settles the items and deletes the payment', async () => {
    mock().tables.monthend_items = [itemRow('i1', { paid: true, payment_id: 'pay1' })]
    mock().tables.monthend_payments = [paymentRow('pay1', { item_ids: ['i1'] })]
    // Seed the cache so the post-success patch has rows to mutate + count.
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [itemRow('i1', { paid: true, payment_id: 'pay1' })], payments: [paymentRow('pay1', { item_ids: ['i1'] })], settings: {} }))
    await Promise.all([store.listItems(), store.listPayments()])
    let seenId: string | null = null
    mock().control.rpcHandlers.sync_unsettle_payment = (raw) => {
      const input = raw as { p_id: string; p_expected_revisions: Record<string, number | null> }
      seenId = input.p_id
      return { status: 'applied', revisions: Object.fromEntries(Object.keys(input.p_expected_revisions).map((key) => [key, key.startsWith('monthend_payments:') ? null : 2])) }
    }
    const n = await store.removePayment('pay1')
    expect(seenId).toBe('pay1')
    expect(n).toBe(0) // no payments left in the cache
    expect((cache().payments as unknown[])).toHaveLength(0)
    expect((cache().items as { paid: boolean; payment_id: string | null }[])[0]).toMatchObject({ paid: false, payment_id: null })
  })

  it('removePayment: RPC failure throws', async () => {
    mock().control.failing.add('sync_unsettle_payment')
    await expect(store.removePayment('pay1')).rejects.toBeTruthy()
  })

  it('does not expose household A envelope or outbox in household B', async () => {
    mock().control.failing.add('monthend_items')
    await expect(store.addItem(itemDraft() as never)).rejects.toBeTruthy()
    const sync = await import('./sync')
    sync.activateSyncIdentity({ userId: 'test-user', householdId: 'house-b' })
    expect(store.cachedSnapshot().items).toEqual([])
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
  })
})

describe('one-time legacy import', () => {
  beforeEach(() => { mem.set(scoped('legacy-import-complete'), '1') })
  it('legacy items+payments+settings present: seeded once and the flag is set', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 1,
      items: [{ id: 'item-1', description: 'Legacy', date_purchased: '2020-01-01', enter_amount: 50, split: true, amount: 50, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '' }],
      payments: [{ id: 'pay-1', item_ids: [], amount: 0, period_label: '', note: '' }],
      settings: { property_name: 'Test' },
    }))
    await store.listItems()
    expect(mock().tables.monthend_items.some((r) => r.id === 'item-1')).toBe(true)
    expect(mock().tables.monthend_payments.some((r) => r.id === 'pay-1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('import error: flag stays unset so it retries next call', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 1,
      items: [{ id: 'item-1', description: 'Legacy', date_purchased: '2020-01-01', enter_amount: 50, split: true, amount: 50, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '' }],
      payments: [], settings: null,
    }))
    mock().control.failing.add('monthend_items')
    await store.listItems()
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()
  })

  it('rejects numeric strings in personal_a and personal_b before normalization, then imports corrected assigned data', async () => {
    const key = scoped(store.STORAGE_KEY)
    const envelope = (personal: Record<string, unknown>) => JSON.stringify({ version: 1, items: [{ id: 'item-1', description: 'Legacy', date_purchased: '2020-01-01', enter_amount: 50, split: true, amount: 50, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '', ...personal }], payments: [], settings: {} })
    mem.set(key, envelope({ personal_a: '12' }))
    await store.listItems()
    expect(mock().tables.monthend_items || []).toHaveLength(0)
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()

    mem.set(key, envelope({ personal_b: '5' }))
    await store.listItems()
    expect(mock().tables.monthend_items || []).toHaveLength(0)
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()

    mem.set(key, envelope({ personal_a: 12, personal_b: 5 }))
    await store.listItems()
    expect(mock().tables.monthend_items.some((row) => row.id === 'item-1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('flag already set: legacy data is not re-imported', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 1,
      items: [{ id: 'item-1', description: 'Legacy', date_purchased: '2020-01-01', enter_amount: 50, split: true, amount: 50, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '' }],
      payments: [], settings: null,
    }))
    await store.listItems()
    expect(mock().tables.monthend_items).toHaveLength(0)
  })
})

describe('store-specific: normalizeItem (personal-items migration)', () => {
  it('pre-personal item (no fields) gets an empty personal_items list', () => {
    const out = store.normalizeItem({ id: 'i1' } as never)
    expect(out.personal_items).toEqual([])
    expect(out.personal_a).toBe(0)
    expect(out.personal_b).toBe(0)
  })

  it('v1 item (personal_a/b + one note) is synthesised into personal_items', () => {
    const out = store.normalizeItem({ id: 'i1', personal_a: 40, personal_b: 0, personal_note: 'snacks' } as never)
    expect(out.personal_items).toEqual([{ person: 'a', amount: 40, note: 'snacks' }])
    expect(out.personal_a).toBe(40)
    expect(out.personal_b).toBe(0)
  })

  it('current item (personal_items present) re-derives the cached sums, idempotently', () => {
    const withEntries = { id: 'i1', personal_items: [{ person: 'a', amount: 10, note: '' }, { person: 'b', amount: 5, note: '' }] } as never
    const out = store.normalizeItem(withEntries)
    expect(out.personal_a).toBe(10)
    expect(out.personal_b).toBe(5)
    expect(store.normalizeItem(out)).toEqual(out) // idempotent
  })
})

describe('import validation boundary', () => {
  it('rejects a malformed backup before mutating Supabase', async () => {
    await expect(store.importJSON(JSON.stringify({ version: 1, items: [{ id: 'bad', created_at: CREATED, date_purchased: '', description: '', enter_amount: '100' }], payments: [] }))).rejects.toThrow()
    expect(mock().tables.monthend_items || []).toHaveLength(0)
  })
})

describe('cache cross-reference warning', () => {
  const CACHE_MSG = 'Några sparade månadsavslut kunde inte läsas från cachen. Övriga sparade uppgifter finns kvar.'

  it('does not warn when the cache mirrors a cloud cross-reference gap (settlement points at an absent item)', () => {
    // Faithful mirror of the real incident: one item survives, a settlement still
    // references items that are no longer present. The cache is not corrupt — it
    // reflects the cloud verbatim — so no per-load "cache read failed" warning.
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('i1')],
      payments: [paymentRow('p1', { item_ids: ['gone-1', 'gone-2'] })],
      settings: {},
    }))
    const snap = store.cachedSnapshot()
    expect(snap.items).toHaveLength(1)
    expect(warnSpy()).not.toHaveBeenCalledWith(CACHE_MSG)
  })

  it('still warns when the cache holds a genuinely malformed row', () => {
    mem.set(CACHE_KEY, JSON.stringify({
      version: 1,
      items: [itemRow('i1'), { id: 'bad', created_at: 'not-a-datetime' }],
      payments: [],
      settings: {},
    }))
    store.cachedSnapshot()
    expect(warnSpy()).toHaveBeenCalledWith(CACHE_MSG)
  })
})

describe('cache slice writes preserve sibling slices', () => {
  // Regression: the three cloud readers each rewrite one slice of the shared
  // cache envelope. Rebasing those writes on the SALVAGED envelope amputated
  // settled items whenever the payments slice was transiently absent (the
  // salvage drops any item whose payment_id has no matching payment), and the
  // amputated envelope then re-derived itself on every subsequent load.
  const settled = () => itemRow('s1', { paid: true, payment_id: 'p1' })
  const payment = () => paymentRow('p1', { item_ids: ['s1'], amount: 100 })

  it('an items-then-payments refresh keeps settled items in the cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.monthend_items = [settled(), itemRow('o1')]
    mock().tables.monthend_payments = [payment()]

    await store.listItemsDetailed() // writes items while payments slice is still empty
    await store.listPayments()      // must NOT rebase on a salvaged (amputated) envelope

    const c = cache()
    expect((c.items as { id: string }[]).map((r) => r.id).sort()).toEqual(['o1', 's1'])
    expect((c.payments as { id: string }[]).map((r) => r.id)).toEqual(['p1'])
  })

  it('heals a stuck cache (open item + dangling settlement) on a full refresh', async () => {
    mem.set(IMPORT_FLAG, '1')
    // The observed production state: only the open item survived locally while
    // the settlement kept referencing the amputated settled item.
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [itemRow('o1')], payments: [payment()], settings: {} }))
    mock().tables.monthend_items = [settled(), itemRow('o1')]
    mock().tables.monthend_payments = [payment()]

    await store.listItemsDetailed()
    await store.listPayments()

    const c = cache()
    expect((c.items as { id: string }[]).map((r) => r.id).sort()).toEqual(['o1', 's1'])
    expect((c.payments as { id: string }[]).map((r) => r.id)).toEqual(['p1'])
    // Healed envelope is internally consistent, so the snapshot serves it whole.
    const snap = store.cachedSnapshot()
    expect(snap.items.map((r) => r.id).sort()).toEqual(['o1', 's1'])
    expect(snap.payments.map((r) => r.id)).toEqual(['p1'])
  })

  it('a mutation patch does not drop settled items while the payments slice is empty', async () => {
    mem.set(IMPORT_FLAG, '1')
    // Envelope mid-refresh: items written, payments not yet.
    mem.set(CACHE_KEY, JSON.stringify({ version: 1, items: [settled(), itemRow('o1')], payments: [], settings: {} }))

    await store.addItem(itemDraft({ description: 'Ny' }) as never)

    const ids = (cache().items as { id: string }[]).map((r) => r.id)
    expect(ids).toContain('s1')
    expect(ids).toContain('o1')
    expect(ids).toHaveLength(3)
  })
})

describe('reading the lists from the cloud', () => {
  const ITEMS = 'monthend_items'
  const PAYMENTS = 'monthend_payments'
  const SETTLEMENTS = 'monthend-settlements'
  const FROM_CACHE = errorsFor('sv').warnings.monthEnd('cache')
  const FROM_CLOUD = errorsFor('sv').warnings.monthEnd('cloud')

  let sync: typeof import('./sync')
  /** The lists that were asked for. */
  let asked: string[]
  beforeEach(async () => {
    mem.set(IMPORT_FLAG, '1')
    sync = await import('./sync')
    asked = []
    mock().control.inTransit = (table) => { if (table !== 'tool_state') asked.push(table) }
  })

  const ids = (rows: { id: string }[]) => rows.map((row) => row.id)
  const warnings = () => warnSpy().mock.calls.map(([message]) => message)
  const envelope = (items: unknown[], payments: unknown[] = []) => JSON.stringify({ version: 1, items, payments, settings: {} })

  /** Leaves an unsaved change of `resource` in the queue, without touching the local copy. */
  async function unsaved(resource: string) {
    mock().control.failing.add(resource === SETTLEMENTS ? 'sync_settle_items' : resource)
    const payload = resource === SETTLEMENTS
      ? { kind: 'settle', payment: { id: 'p9', item_ids: ['i9'] } }
      : { rows: [{ id: 'x9' }] }
    await expect(sync.syncCoordinator.mutate({
      resource, operation: 'upsert', payload, entityIds: resource === SETTLEMENTS ? ['p9', 'i9'] : ['x9'],
    })).rejects.toBeTruthy()
    mock().control.failing.clear()
    expect(sync.syncCoordinator.isDirty(resource)).toBe(true)
  }

  // Which rows are shown, and what is said about them, when the cloud's list can't be used.
  describe('when the local copy is shown instead', () => {
    const older = { created_at: '2026-07-01T10:00:00.000Z' }
    const copies = {
      good: envelope([itemRow('old', older), itemRow('new')], [paymentRow('p-old', older), paymentRow('p-new')]),
      missing: null,
      damaged: '{"version":1,"items":[',
      'partly damaged': envelope(
        [itemRow('old', older), itemRow('new'), itemRow('bad', { enter_amount: '100' })],
        [paymentRow('p-old', older), paymentRow('p-new'), paymentRow('p-bad', { amount: '100' })],
      ),
    }
    type Copy = keyof typeof copies
    const everyCopy = Object.keys(copies) as Copy[]
    const put = (copy: Copy) => { if (copies[copy] !== null) mem.set(CACHE_KEY, copies[copy]!) }
    const copyWarnings = (copy: Copy) => (copy === 'good' || copy === 'missing' ? [] : [FROM_CACHE])
    const across = <T,>(reasons: T[]) => reasons.flatMap((reason) => everyCopy.map((copy) => [reason, copy] as const))

    const itemsOf = {
      good: { rows: ['new', 'old'], source: 'cache', diagnostics: [] },
      missing: { rows: [], source: 'unavailable', diagnostics: [] },
      damaged: { rows: [], source: 'unavailable', diagnostics: [] },
      'partly damaged': {
        rows: ['new', 'old'], source: 'cache',
        diagnostics: [{ fieldPath: 'items[2].enter_amount', code: 'invalid_number', shape: 'NNN' }],
      },
    }
    const paymentsOf = { good: ['p-new', 'p-old'], missing: [], damaged: [], 'partly damaged': ['p-new', 'p-old'] }

    it.each(across([ITEMS, SETTLEMENTS]))('items: unsaved %s, %s copy', async (resource, copy) => {
      put(copy)
      await unsaved(resource)
      const result = await store.listItemsDetailed()
      const expected = itemsOf[copy]
      expect({ ...result, rows: ids(result.rows) }).toEqual({
        ...expected, degraded: true, rejectedRowCount: expected.diagnostics.length, allCloudRowsRejected: false,
      })
      expect(asked).toEqual([])
      expect(warnings()).toEqual(copyWarnings(copy))
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(everyCopy)('items: a failed read, %s copy', async (copy) => {
      put(copy)
      mock().control.failing.add(ITEMS)
      const result = await store.listItemsDetailed()
      const expected = itemsOf[copy]
      expect({ ...result, rows: ids(result.rows) }).toEqual({
        ...expected, degraded: true, rejectedRowCount: expected.diagnostics.length, allCloudRowsRejected: false,
      })
      expect(warnings()).toEqual(copyWarnings(copy))
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(everyCopy)('items: every row rejected, %s copy', async (copy) => {
      put(copy)
      mock().tables[ITEMS] = [itemRow('c1', { ...older, amount: null }), itemRow('c2', { split: 'yes' })]
      const result = await store.listItemsDetailed()
      expect({ ...result, rows: ids(result.rows) }).toEqual({
        rows: itemsOf[copy].rows, source: itemsOf[copy].source, degraded: true, rejectedRowCount: 2,
        diagnostics: [
          { fieldPath: 'items[0].split', code: 'invalid_boolean', shape: 'AAA' },
          { fieldPath: 'items[1].amount', code: 'invalid_number', shape: 'null' },
        ],
        allCloudRowsRejected: true,
      })
      expect(warnings()).toEqual([FROM_CLOUD, ...copyWarnings(copy)])
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(across([PAYMENTS, SETTLEMENTS]))('payments: unsaved %s, %s copy', async (resource, copy) => {
      put(copy)
      await unsaved(resource)
      expect(ids(await store.listPayments())).toEqual(paymentsOf[copy])
      expect(asked).toEqual([])
      expect(warnings()).toEqual(copyWarnings(copy))
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(everyCopy)('payments: a failed read, %s copy', async (copy) => {
      put(copy)
      mock().control.failing.add(PAYMENTS)
      expect(ids(await store.listPayments())).toEqual(paymentsOf[copy])
      expect(warnings()).toEqual(copyWarnings(copy))
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(everyCopy)('payments: every row rejected, %s copy', async (copy) => {
      put(copy)
      mock().tables[PAYMENTS] = [paymentRow('c1', { amount: null })]
      expect(ids(await store.listPayments())).toEqual(paymentsOf[copy])
      expect(warnings()).toEqual([FROM_CLOUD, ...copyWarnings(copy)])
      expect(mem.get(CACHE_KEY) ?? null).toBe(copies[copy])
    })

    it.each(['items', 'payments'] as const)('%s: another household was chosen meanwhile', async (list) => {
      put('good')
      mock().tables[ITEMS] = [itemRow('c1')]
      mock().tables[PAYMENTS] = [paymentRow('c1')]
      mock().control.inTransit = () => sync.activateSyncIdentity({ userId: 'test-user', householdId: 'house-b' })
      const rows = list === 'items' ? await store.listItems() : await store.listPayments()
      expect(ids(rows)).toEqual(list === 'items' ? itemsOf.good.rows : paymentsOf.good)
      expect(mem.get(CACHE_KEY)).toBe(copies.good)
      expect([...mem.keys()].filter((key) => key.includes('house-b'))).toEqual([])
    })
  })

  it('leaves out the payments that can\'t be read, and says so once', async () => {
    mock().tables[PAYMENTS] = [paymentRow('p1'), paymentRow('p2', { amount: '100' })]
    expect(ids(await store.listPayments())).toEqual(['p1'])
    expect(ids(cache().payments as { id: string }[])).toEqual(['p1'])
    expect(warnings()).toEqual([FROM_CLOUD])
  })

  it('leaves out deleted rows, from the cloud and from the local copy', async () => {
    mock().tables.tool_state = [{
      tool: 'sync-tombstones-v1',
      data: { version: 1, resources: { [ITEMS]: { gone: '2026-12-01' }, [PAYMENTS]: { 'p-gone': '2026-12-01' } } },
    }]
    mock().tables[ITEMS] = [itemRow('i1'), itemRow('gone')]
    mock().tables[PAYMENTS] = [paymentRow('p1'), paymentRow('p-gone')]
    const read = async () => [ids(await store.listItems()), ids(await store.listPayments())]
    expect(await read()).toEqual([['i1'], ['p1']])
    mem.set(CACHE_KEY, envelope([itemRow('i1'), itemRow('gone')], [paymentRow('p1'), paymentRow('p-gone')]))
    mock().control.failing.add(ITEMS).add(PAYMENTS)
    expect(await read()).toEqual([['i1'], ['p1']])
  })

  /** Settled items, one per payment, so that each list needs all of the other. */
  const seed = (count: number) => {
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString().replace('.000Z', '+00:00')
    const nr = (n: number) => String((n * 7919) % 100_000).padStart(5, '0') // ids in another order than the times
    mock().tables[ITEMS] = Array.from({ length: count }, (_, n) =>
      itemRow(`i-${nr(n)}`, { created_at: at(n), paid: true, payment_id: `p-${nr(n)}`, revision: 1 }))
    mock().tables[PAYMENTS] = Array.from({ length: count }, (_, n) =>
      paymentRow(`p-${nr(n)}`, { created_at: at(n), item_ids: [`i-${nr(n)}`], amount: n + 1, revision: 1 }))
    return { items: ids(mock().tables[ITEMS] as { id: string }[]).reverse(), payments: ids(mock().tables[PAYMENTS] as { id: string }[]).reverse() }
  }

  it('returns, saves and backs up all 1001 rows of both lists, though the server cuts a list at 1000', async () => {
    const newestFirst = seed(1001)
    const [items, payments] = await Promise.all([store.listItemsDetailed(), store.listPayments()])
    expect(items).toMatchObject({ source: 'cloud', degraded: false, rejectedRowCount: 0 })
    expect(ids(items.rows)).toEqual(newestFirst.items)
    expect(ids(payments)).toEqual(newestFirst.payments)
    expect(cache()).toMatchObject({ items: items.rows, payments })
    expect(store.cachedSnapshot()).toMatchObject({ items: items.rows, payments })

    mem.delete(CACHE_KEY)
    const backup = JSON.parse(await store.exportJSON())
    expect(backup).toMatchObject({ items: items.rows, payments })
    // A backup in which one list lacks what the other refers to can't be restored.
    const { parseMonthEndEnvelope } = await import('./persistence-schema')
    expect(parseMonthEndEnvelope(backup).ok).toBe(true)
    expect(warnings()).toEqual([])
  })

  describe.each([[ITEMS, 'items'], [PAYMENTS, 'payments']] as const)('%s', (table, list) => {
    const read = async () => (list === 'items' ? store.listItems() : store.listPayments())

    it.each([
      ['the only page', 3, 1], ['the second page', 1001, 2],
    ])('leaves the local copy as it was, and says so, when %s fails', async (_name, count, page) => {
      seed(2)
      const before = await Promise.all([store.listItems(), store.listPayments()])
      const disk = () => [mem.get(CACHE_KEY), mem.get(`${PREFIX}revisions`)]
      const saved = disk()
      seed(count)
      let pages = 0
      const failOn = (next: number) => { if (next === page) mock().control.failing.add(table) }
      mock().control.inTransit = (name) => { if (name === table) failOn(++pages + 1) }
      failOn(1)
      expect(await read()).toEqual(before[list === 'items' ? 0 : 1])
      expect(pages).toBe(page)
      expect(disk()).toEqual(saved)
      const { failedReads } = await import('./read-status')
      expect([...failedReads()]).toEqual([table])
      if (list === 'items') expect(await store.listItemsDetailed()).toMatchObject({ source: 'cache', degraded: true })

      mock().control.failing.clear()
      expect(await read()).toHaveLength(count)
      expect(failedReads().size).toBe(0)
    })

    it('shows rows that can\'t be stored on a full device, and keeps the old copy with its old revisions', async () => {
      seed(1)
      await Promise.all([store.listItems(), store.listPayments()])
      const saved = mem.get(CACHE_KEY)
      Object.assign(mock().tables[table][0], { note: 'av den andra', revision: 2 })
      full = (key) => key === CACHE_KEY
      expect(await read()).toMatchObject([{ note: 'av den andra' }])
      expect(mem.get(CACHE_KEY)).toBe(saved)
      expect(sync.syncCoordinator.getRevision(`${table}:${mock().tables[table][0].id}`)).toBe(1)
    })
  })

  it('never saves an old local copy over the partner\'s edit after every row was rejected', async () => {
    mock().tables[ITEMS] = [itemRow('i1', { revision: 1 })]
    await store.listItems()
    Object.assign(mock().tables[ITEMS][0], { enter_amount: 900, amount: null, revision: 2 })
    await expect(store.listItemsDetailed()).resolves.toMatchObject({ allCloudRowsRejected: true, rows: [{ enter_amount: 100 }] })
    await expect(store.updateItem('i1', { note: 'kvitto finns' })).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables[ITEMS]).toMatchObject([{ enter_amount: 900, revision: 2 }])
  })

  describe('a change on this device while both answers are on their way', () => {
    /** Fixes both answers, runs `change`, and only then lets the answers arrive. */
    function meanwhile(change: () => Promise<unknown>) {
      const waiting = new Set([ITEMS, PAYMENTS])
      let arrive!: (after: Promise<void>) => void
      const arrived = new Promise<void>((resolve) => { arrive = resolve })
      mock().control.inTransit = (table) => {
        if (!waiting.delete(table)) return
        if (!waiting.size) arrive(change().then(() => {}))
        return arrived
      }
    }
    const changes: [string, 'items' | 'both', string, () => Promise<unknown>][] = [
      ['an edit', 'items', ITEMS, () => store.updateItem('open', { enter_amount: 700, amount: 350 })],
      ['a new item', 'items', ITEMS, () => store.addItem(itemDraft({ description: 'Ny', source: 'manual' }) as never)],
      ['a deletion', 'items', ITEMS, () => store.removeItem('open')],
      ['a settlement', 'both', 'sync_settle_items', () => store.settle({ item_ids: ['open'], from_person: 'b', to_person: 'a', amount: 100, period_label: 'Juli', note: '' })],
      ['a reopened settlement', 'both', 'sync_unsettle_payment', () => store.removePayment('p1')],
    ]
    beforeEach(async () => {
      mock().tables[ITEMS] = [itemRow('open', { revision: 1 }), itemRow('settled', { paid: true, payment_id: 'p1', revision: 1 })]
      mock().tables[PAYMENTS] = [paymentRow('p1', { item_ids: ['settled'], amount: 100, revision: 1 })]
      await Promise.all([store.listItems(), store.listPayments()])
    })

    it.each(changes)('%s that is saved by then is not overwritten', async (_name, lists, _request, change) => {
      const before = store.cachedSnapshot()
      let after = before
      meanwhile(async () => { await change(); after = store.cachedSnapshot() })
      const [items, payments] = await Promise.all([store.listItemsDetailed(), store.listPayments()])
      expect(sync.syncCoordinator.getOutbox()).toEqual([])
      expect(after.items).not.toEqual(before.items)
      expect(items).toMatchObject({ rows: after.items, source: 'cache', degraded: true, diagnostics: [] })
      expect(items.rows).toHaveLength(after.items.length)
      expect(payments).toEqual(after.payments)
      expect(payments).toEqual(lists === 'both' ? after.payments : before.payments)
      expect(store.cachedSnapshot()).toEqual(after)
      expect(warnings()).toEqual([])

      // Only the overtaken read. The next one is the cloud's, and agrees.
      const next = await store.listItemsDetailed()
      expect(next).toMatchObject({ rows: after.items, source: 'cloud', degraded: false })
      expect(await store.listPayments()).toEqual(after.payments)
    })

    it.each(changes)('%s that is still unsaved by then is not overwritten', async (_name, _lists, request, change) => {
      let after = store.cachedSnapshot()
      meanwhile(async () => {
        mock().control.failing.add(request)
        await expect(change()).rejects.toBeTruthy()
        after = store.cachedSnapshot()
      })
      const [items, payments] = await Promise.all([store.listItemsDetailed(), store.listPayments()])
      expect(sync.syncCoordinator.getOutbox()).toHaveLength(1)
      expect(items.rows).toEqual(after.items)
      expect(payments).toEqual(after.payments)
      expect(store.cachedSnapshot()).toEqual(after)
    })

    it('leaves the known revisions right: the next edit is no conflict', async () => {
      meanwhile(() => store.updateItem('open', { note: 'ett' }))
      await Promise.all([store.listItems(), store.listPayments()])
      await store.updateItem('open', { note: 'två' })
      expect(mock().tables[ITEMS][0]).toMatchObject({ note: 'två', revision: 3 })
    })
  })

  // The lists share one local copy and refer to each other, so between two
  // answers it is always half old.
  describe.each([[ITEMS, PAYMENTS], [PAYMENTS, ITEMS]] as const)('when %s arrive before %s', (first, last) => {
    const settings = { person_a_name: 'Alva', person_b_name: 'Bo', currency: 'SEK', default_split: false }
    const old = (id: string, over = {}) => itemRow(id, { paid: true, payment_id: 'p-old', ...over })
    const copies: [string, string | null][] = [
      ['an empty', null],
      ['an older', JSON.stringify({
        version: 1, items: [old('s1'), itemRow('s2'), itemRow('open')],
        payments: [paymentRow('p-old', { item_ids: ['s1'] })], settings,
      })],
    ]

    it.each(copies)('%s local copy loses nothing, and no warning is shown', async (_name, copy) => {
      if (copy) mem.set(CACHE_KEY, copy)
      // Since then the partner has reopened p-old and settled s1, s2 and s3 as p-new.
      mock().tables[ITEMS] = ['s1', 's2', 's3'].map((id) => itemRow(id, { paid: true, payment_id: 'p-new' })).concat(itemRow('open'))
      mock().tables[PAYMENTS] = [paymentRow('p-new', { item_ids: ['s1', 's2', 's3'] })]
      const before = cache()

      let arrive!: () => void
      const held = new Promise<void>((resolve) => { arrive = resolve })
      mock().control.inTransit = (table) => (table === last ? held : undefined)
      const reads = { [ITEMS]: store.listItems(), [PAYMENTS]: store.listPayments() }
      await reads[first]

      const slice = (table: string) => (table === ITEMS ? 'items' : 'payments')
      expect(cache()[slice(last)]).toEqual(before[slice(last)] ?? [])
      store.cachedSnapshot() // the start page may look right now
      arrive()
      const [items, payments] = [await reads[ITEMS], await reads[PAYMENTS]]

      expect(ids(items).sort()).toEqual(['open', 's1', 's2', 's3'])
      expect(ids(payments)).toEqual(['p-new'])
      expect(cache()).toMatchObject({ items, payments })
      expect(store.cachedSnapshot()).toMatchObject({ items, payments })
      if (copy) expect(cache().settings).toEqual(settings)
      expect(warnings()).toEqual([])
    })
  })

  it('shows the newest first, as the server\'s created_at did, however a time is written', async () => {
    const newestFirst: [string, string][] = [
      ['e', '2026-07-15T12:00:01+02:00'],
      ['b', '2026-07-15T10:00:00.123457+00:00'],
      ['f', '2026-07-15T10:00:00.123456+00:00'],
      ['a', '2026-07-15T10:00:00.123Z'],
      ['d', '2026-07-15T10:00:00.12+00:00'],
      // The same time in three ways: always by id, whoever wrote it.
      ['h', '2026-07-15T10:00:00+00:00'],
      ['g', '2026-07-15T10:00:00.000Z'],
      ['c', '2026-07-15T10:00:00.000000+00:00'],
    ]
    const expected = newestFirst.map(([id]) => id)
    for (const order of [newestFirst, newestFirst.slice().reverse()]) {
      mock().tables[ITEMS] = order.map(([id, created_at]) => itemRow(id, { created_at }))
      mock().tables[PAYMENTS] = order.map(([id, created_at]) => paymentRow(id, { created_at }))
      mem.set(CACHE_KEY, envelope(mock().tables[ITEMS], mock().tables[PAYMENTS]))
      const onScreen = () => { const copy = store.cachedSnapshot(); return [ids(copy.items), ids(copy.payments)] }
      expect(onScreen()).toEqual([expected, expected])
      expect([ids(await store.listItems()), ids(await store.listPayments())]).toEqual([expected, expected])
      expect(onScreen()).toEqual([expected, expected])
    }
  })

  it('describes the same local copy that it shows, whenever the payments arrive', async () => {
    // s1 is only valid together with p1, which the partner has reopened.
    const copy = envelope([itemRow('s1', { paid: true, payment_id: 'p1' }), itemRow('open')], [paymentRow('p1', { item_ids: ['s1'] })])
    const seen = new Set<string>()
    for (let delay = 0; delay < 40; delay++) {
      mem.set(CACHE_KEY, copy)
      mock().control.failing.add(ITEMS)
      mock().control.inTransit = async (table) => {
        for (let n = 0; n < (table === PAYMENTS ? delay : 20); n++) await Promise.resolve()
      }
      const [items] = await Promise.all([store.listItemsDetailed(), store.listPayments()])
      const shown = ids(items.rows)
      expect(items.diagnostics).toEqual(shown.includes('s1') ? [] : [{ fieldPath: 'items[0].payment_id', code: 'invalid_reference' }])
      expect(items.source).toBe('cache')
      expect(ids(cache().items as { id: string }[])).toEqual(['s1', 'open']) // stored either way
      seen.add(shown.join())
    }
    expect([...seen].sort()).toEqual(['open', 's1,open'])
  })

  it.each(['items', 'payments'] as const)('shows %s from before the cloud in the same read that uploads them', async (list) => {
    mem.delete(IMPORT_FLAG)
    mem.set(scoped('legacy-import-complete'), '1')
    mem.set(scoped(store.STORAGE_KEY), envelope([itemRow('i1', { payment_id: 'p1', paid: true })], [paymentRow('p1', { item_ids: ['i1'] })]))
    if (list === 'items') expect(await store.listItemsDetailed()).toMatchObject({ rows: [{ id: 'i1' }], source: 'cloud', degraded: false })
    else expect(ids(await store.listPayments())).toEqual(['p1'])
    expect(asked).toEqual([list === 'items' ? ITEMS : PAYMENTS])
  })

  it('gives an item from before the personal list its personal amounts', async () => {
    mock().tables[ITEMS] = [itemRow('i1', { personal_a: 40 })]
    expect(await store.listItems()).toMatchObject([{ personal_items: [{ person: 'a', amount: 40 }], personal_a: 40, personal_b: 0 }])
  })

  // Queued by a version from before revisions (plan 97). They are never sent: the
  // current revisions are read, so that the user can choose what to do.
  describe('a settlement queued without revisions', () => {
    const queue = (operation: 'upsert' | 'delete', payload: object, entityIds: string[]) => {
      mem.set(`${PREFIX}outbox`, JSON.stringify([{
        version: 1, id: 'legacy', operation, resource: SETTLEMENTS, payload, entityIds, userId: 'test-user', householdId: 'test-house',
        localRevision: 1, createdAt: CREATED, state: 'pending', attempts: 0,
      }]))
    }
    const settledBy = (payment: string, count: number) => Array.from({ length: count }, (_, n) =>
      itemRow(`i-${String(n).padStart(5, '0')}`, { payment_id: payment, paid: true, revision: n + 1 }))
    const revisionsOf = (rows: Record<string, unknown>[]) =>
      Object.fromEntries(rows.map((row) => [`${ITEMS}:${String(row.id)}`, row.revision]))

    it('reopening: the conflict names all 1001 items, though the server cuts a list at 1000', async () => {
      const items = settledBy('p1', 1001)
      mock().tables[ITEMS] = [...items, itemRow('other', { payment_id: 'p2', revision: 1 })]
      mock().tables[PAYMENTS] = [paymentRow('p1', { revision: 5 })]
      queue('delete', { kind: 'unsettle', id: 'p1' }, ['p1'])
      await sync.syncCoordinator.replay()
      expect(sync.syncCoordinator.getConflicts()).toMatchObject([{ id: 'legacy' }])
      expect(sync.syncCoordinator.getConflicts()[0].conflictRevisions).toEqual({ [`${PAYMENTS}:p1`]: 5, ...revisionsOf(items) })
    })

    it('reopening: an incomplete list is an error to retry, never a conflict with fewer items', async () => {
      mock().tables[ITEMS] = settledBy('p1', 1001)
      mock().tables[PAYMENTS] = [paymentRow('p1', { revision: 5 })]
      queue('delete', { kind: 'unsettle', id: 'p1' }, ['p1'])
      mock().control.inTransit = (table) => { if (table === ITEMS) mock().control.failing.add(ITEMS) }
      await sync.syncCoordinator.replay()
      expect(sync.syncCoordinator.getConflicts()).toEqual([])
      const [waiting] = sync.syncCoordinator.getOutbox()
      expect(waiting).toMatchObject({ id: 'legacy', state: 'pending', attempts: 1 })
      expect(waiting.conflictRevisions).toBeUndefined()
    })

    it('settling: the conflict names all 1000 items, the most a settlement can have', async () => {
      const items = settledBy('p0', 1000)
      mock().tables[ITEMS] = items
      queue('upsert', { kind: 'settle', payment: { id: 'p1', item_ids: ids(items as { id: string }[]) } }, ['p1', ...ids(items as { id: string }[])])
      await sync.syncCoordinator.replay()
      expect(sync.syncCoordinator.getConflicts()[0].conflictRevisions).toEqual({ [`${PAYMENTS}:p1`]: null, ...revisionsOf(items) })
    })
  })
})

describe('more rows than one call takes (plan 204)', () => {
  const num = (n: number) => String(n).padStart(4, '0')
  const items = (count: number) => Array.from({ length: count }, (_, n) => itemRow(`item-${num(n)}`, n < 1200 ? { paid: true, payment_id: `pay-${num(n)}` } : {}))
  const payments = Array.from({ length: 1200 }, (_, n) => paymentRow(`pay-${num(n)}`, { item_ids: [`item-${num(n)}`], from_person: 'a', to_person: 'b', amount: 50 }))
  const backup = JSON.stringify({ version: 1, items: items(2500), payments })
  const allIds = items(2500).map((row) => row.id)
  const cloudIds = (table: string) => (mock().tables[table] ?? []).map((row) => String(row.id))
  let calls: Record<string, unknown>[]
  const idsSent = (table: string) => calls.filter((args) => args.p_resource === table).flatMap((args) => (args.p_rows as { id: string }[]).map((row) => row.id))
  const outbox = async () => (await import('./sync')).syncCoordinator.getOutbox()

  beforeEach(() => {
    mem.set(IMPORT_FLAG, '1')
    calls = []
    mock().control.onRpc = (_name, args) => { calls.push(args) }
  })

  it('a backup is sent in parts: every row once and in order, items before settlements', async () => {
    await expect(store.importJSON(backup)).resolves.toEqual({ items: 2500, payments: 1200 })
    expect([...new Set(calls.map((args) => args.p_resource))]).toEqual(['monthend_items', 'monthend_payments'])
    expect(idsSent('monthend_items')).toEqual(allIds)
    expect(idsSent('monthend_payments')).toEqual(payments.map((row) => row.id))
    expect(cloudIds('monthend_items')).toEqual(allIds)
    expect(await outbox()).toEqual([])

    calls = []
    await expect(store.importJSON(backup)).resolves.toEqual({ items: 0, payments: 0 })
    expect(calls).toEqual([])
  })

  it('a connection lost after the first part: all rows are shown here, and only the rest are sent later', async () => {
    mock().control.onRpc = (_name, args) => { if (calls.push(args) === 2) mock().control.fail = true }
    await expect(store.importJSON(backup)).rejects.toMatchObject({ name: 'PersistenceError', queued: true })
    const sent = cloudIds('monthend_items')
    expect(sent.length).toBeGreaterThan(0)
    expect(sent).toEqual(allIds.slice(0, sent.length))
    expect((await store.listItems()).map((row) => row.id).sort()).toEqual(allIds)
    expect(await store.listPayments()).toHaveLength(1200)
    await expect(store.importJSON(backup)).resolves.toEqual({ items: 0, payments: 0 })

    calls = []
    mock().control.onRpc = (_name, args) => { calls.push(args) }
    mock().control.fail = false
    await (await import('./sync')).syncCoordinator.replay()
    expect(idsSent('monthend_items')).toEqual(allIds.slice(sent.length))
    expect(cloudIds('monthend_items')).toEqual(allIds)
    expect(cloudIds('monthend_payments')).toHaveLength(1200)
    await expect(store.importJSON(backup)).resolves.toEqual({ items: 0, payments: 0 })
    expect(cloudIds('monthend_items')).toEqual(allIds)
  })

  it('a part that the server refuses for good: the others are saved, and after "discard" the same file adds only those rows', async () => {
    mock().control.onRpc = (_name, args) => {
      calls.push(args)
      if (calls.length === 2) mock().control.errors.sync_apply_rows = { code: '23514', message: 'private row' }
      else delete mock().control.errors.sync_apply_rows
      if (calls.length === 2) mock().control.failing.add('sync_apply_rows')
      else mock().control.failing.delete('sync_apply_rows')
    }
    await expect(store.importJSON(backup)).rejects.toMatchObject({ category: 'validation', queued: true })
    const refused = (calls[1].p_rows as { id: string }[]).map((row) => row.id)
    const others = allIds.filter((id) => !refused.includes(id))
    expect(cloudIds('monthend_items')).toEqual(others)
    expect(cloudIds('monthend_payments')).toHaveLength(1200)
    expect(await store.listItems()).toHaveLength(2500)

    const { syncCoordinator } = await import('./sync')
    expect(syncCoordinator.discardFailed()).toBe(1)
    expect((await store.listItems()).map((row) => row.id).sort()).toEqual(others)
    await expect(store.importJSON(backup)).resolves.toEqual({ items: refused.length, payments: 0 })
    expect(cloudIds('monthend_items').sort()).toEqual(allIds)
  })

  it('a statement of 1001 rows, and clearing them again', async () => {
    const saved = await store.addItems(Array.from({ length: 1001 }, (_, n) => itemDraft({ description: `Rad ${n}` })) as Parameters<typeof store.addItems>[0])
    expect(cloudIds('monthend_items')).toEqual(saved.map((row) => row.id))
    expect(await store.listItems()).toHaveLength(1001)
    await expect(store.removeItems(saved.map((row) => row.id))).resolves.toBe(1001)
    expect(cloudIds('monthend_items')).toEqual([])
    expect(await store.listItems()).toEqual([])
  })

  it('the data from before the cloud is uploaded in parts too', async () => {
    mem.delete(IMPORT_FLAG)
    mem.set(scoped('legacy-import-complete'), '1')
    mem.set(scoped(store.STORAGE_KEY), backup)
    expect(await store.listItems()).toHaveLength(2500)
    expect(cloudIds('monthend_items')).toEqual(allIds)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('a device that is full before anything is queued: a save error, and nothing is imported', async () => {
    vi.stubGlobal('localStorage', { ...localStorage, setItem: () => { throw new DOMException('exceeded the quota', 'QuotaExceededError') } })
    await expect(store.importJSON(backup)).rejects.toMatchObject({ name: 'PersistenceError', category: 'unknown', queued: false })
    expect(calls).toEqual([])
    expect(await outbox()).toEqual([])
    // The page reads everything again after that, and must be able to.
    mock().tables.tool_state = [{ tool: 'manadsavslut-settings', revision: 3, data: { currency: 'NOK' } }]
    await expect(store.getSettings()).resolves.toMatchObject({ currency: 'NOK' })
  })
})
