import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'
import type { LoanPart, Payment, Bank, Mortgage, RatePeriod } from './mortgage'
import { withoutId } from './mortgage-undo'

// vi.mock factories run eagerly at the hoisted call site, before any of this
// file's own top-level statements — so the factory can't assign into a plain
// `let`/`const` declared below it (TDZ). `holder` is created via vi.hoisted,
// which Vitest guarantees runs before vi.mock, so the factory can safely
// populate `holder.current`. Every test also calls vi.resetModules() and
// re-imports the store fresh: mortgage-store.ts memoizes its one-time-import
// promise in a module-level `let`, so without a fresh module instance per
// test, only the FIRST test to call any list*/getSettings function would
// ever actually exercise the import path — every later test would silently
// hit the cached (already-resolved) promise instead.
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
const warnings = () => warnHolder.spy.mock.calls.map(([message]) => message as string)

const PREFIX = 'hemma-sync-v1:test-user:test-house:'
const scoped = (key: string) => PREFIX + key
const CACHE_KEY = scoped('bostadskalkyl_mortgage_cache_v1')
const TOMBSTONE_CACHE_KEY = scoped('sync-tombstones-cache-v1')
const IMPORT_FLAG = scoped('bostadskalkyl_mortgage_supabase_imported')

const mem = new Map<string, string>()
let full: (key: string) => boolean
let store: typeof import('./mortgage-store')
let sync: typeof import('./sync')
beforeEach(async () => {
  mem.clear()
  full = () => false
  warnHolder.spy.mockClear()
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
  store = await import('./mortgage-store')
  sync = await import('./sync')
  sync.activateSyncIdentity({ userId: 'test-user', householdId: 'test-house' })
  // The mocked './supabase' module (unlike plain modules) is NOT
  // re-evaluated by vi.resetModules() — it's the same mock instance for the
  // whole file, so its data/control state must be cleared by hand.
  Object.keys(mock().tables).forEach((k) => delete mock().tables[k])
  mock().control.fail = false
  mock().control.failing.clear()
  mock().control.lostResponseOnce.clear()
  Object.keys(mock().control.errors).forEach((key) => delete mock().control.errors[key])
  Object.keys(mock().control.rpcHandlers).forEach((k) => delete mock().control.rpcHandlers[k])
  mock().control.inTransit = null
  mock().control.onRpc = null
})

function cache(): Record<string, unknown> {
  return JSON.parse(mem.get(CACHE_KEY) || '{}')
}

const CREATED = '2026-07-15T10:00:00.000Z'
const loanPart = (id: string, over: Record<string, unknown> = {}) => ({ id, created_at: CREATED, label: 'Bolån', loan_number: '1', start_balance: 500_000, start_date: '2024-01-01', archived: false, ...over })
const mortgagePayment = (id: string, loan_part_id: string | null = null, over: Record<string, unknown> = {}) => ({ id, created_at: CREATED, loan_part_id, date: '2024-02-01', kind: 'payment', description: '', amount: 0, balance_after: null, paid_by: 'joint', source: '', is_insats: false, paid_split: null, ...over })
const ratePeriod = (id: string, loan_part_id: string | null = null, over: Record<string, unknown> = {}) => ({ id, created_at: CREATED, loan_part_id, start_date: '2024-01-01', end_date: null, rate: null, rate_type: 'rörlig', ...over })
const bankRow = (id: string, over: Record<string, unknown> = {}) => ({ id, created_at: CREATED, label: 'Danske', ...over })
const mortgageRow = (id: string, over: Record<string, unknown> = {}) => ({ id, created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false, end_date: null, revision: 1, ...over })

describe('read path', () => {
  it('cloud ok: list writes through to the cache', async () => {
    mem.set(IMPORT_FLAG, '1') // no legacy data — skip the import path
    mock().tables.mortgage_loan_parts = [loanPart('p1', { loan_number: '123', start_balance: 100000 })]
    const rows = await store.listLoanParts()
    expect(rows).toHaveLength(1)
    expect((cache().loan_parts as unknown[])).toHaveLength(1)
  })

  it('cloud error: list falls back to the cache', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 4, banks: [], mortgages: [], loan_parts: [loanPart('cached', { label: 'X' })], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {} }))
    mock().control.failing.add('mortgage_loan_parts')
    const rows = await store.listLoanParts()
    expect(rows).toMatchObject([{ id: 'cached', label: 'X' }])
  })

  it('cloud read salvages a valid loan part and excludes its malformed sibling', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgage_loan_parts = [loanPart('valid'), loanPart('bad', { start_balance: 'not-a-number' })]
    expect((await store.listLoanParts()).map((row) => row.id)).toEqual(['valid'])
    expect((cache().loan_parts as { id: string }[]).map((row) => row.id)).toEqual(['valid'])
  })

  it('sync snapshot reports failure instead of presenting cached rows as live data', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 4, banks: [], mortgages: [], loan_parts: [loanPart('cached', { label: 'X' })], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {} }))
    mock().control.failing.add('mortgage_rate_periods')

    expect(await store.loadMortgageSyncSnapshot()).toBeNull()
  })

  it('sync snapshot returns all three live mortgage inputs together', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgage_loan_parts = [loanPart('p1')]
    mock().tables.mortgage_rate_periods = [ratePeriod('r1', 'p1')]
    mock().tables.mortgage_payments = [mortgagePayment('pay1', 'p1')]

    expect(await store.loadMortgageSyncSnapshot()).toMatchObject({
      parts: [loanPart('p1')], periods: [ratePeriod('r1', 'p1')], payments: [mortgagePayment('pay1', 'p1')],
    })
  })
})

// Plan 118 — the purpose-built all-or-nothing read behind Bostadskalkyl's
// "pull current balance". It must never present a failed live read as an
// authoritative empty (0 kr) balance, and must fall back to the authoritative
// cache when the scope is inactive/dirty — exactly like loadMortgageSyncSnapshot.
describe('loadMortgageBalanceSnapshot (plan 118)', () => {
  it('unavailable live source (query error) returns null — never an empty 0-balance snapshot', () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({ version: 6, banks: [], mortgages: [mortgageRow('mC')], loan_parts: [loanPart('pC', { mortgage_id: 'mC' })], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {} }))
    mock().control.failing.add('mortgage_payments')
    return expect(store.loadMortgageBalanceSnapshot()).resolves.toBeNull()
  })

  it('authoritative data present returns the live mortgages, parts and payments together', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgages = [mortgageRow('m1')]
    mock().tables.mortgage_loan_parts = [loanPart('p1', { mortgage_id: 'm1' })]
    mock().tables.mortgage_payments = [mortgagePayment('pay1', 'p1', { balance_after: 400_000 })]
    const snap = await store.loadMortgageBalanceSnapshot()
    expect(snap?.mortgages.map(m => m.id)).toEqual(['m1'])
    expect(snap?.parts.map(p => p.id)).toEqual(['p1'])
    expect(snap?.payments.map(p => p.id)).toEqual(['pay1'])
    // Wrote the live rows through to the cache (same contract as the sibling).
    expect((cache().mortgages as { id: string }[]).map(m => m.id)).toEqual(['m1'])
  })

  it('an inactive/dirty scope returns the authoritative cache fallback, not a live 0', async () => {
    mem.set(IMPORT_FLAG, '1')
    // Cache holds the household's real debt; the live tables are EMPTY, so a
    // live read (the wrong path) would fabricate a 0 kr balance.
    mem.set(CACHE_KEY, JSON.stringify({
      version: 6, banks: [bankRow('b1')],
      mortgages: [mortgageRow('mCache', { bank_id: 'b1' })],
      loan_parts: [loanPart('pCache', { mortgage_id: 'mCache' })],
      payments: [mortgagePayment('payCache', 'pCache', { balance_after: 750_000 })],
      valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    // Dirty the mortgages resource with a failed write; the read must then serve
    // the cache instead of the empty live tables.
    mock().control.failing.add('mortgages')
    await expect(store.addMortgage({ bank_id: 'b1', label: 'X', start_date: '2026-01-01', archived: true, end_date: null })).rejects.toBeTruthy()
    expect(sync.syncCoordinator.isDirty('mortgages')).toBe(true)

    const snap = await store.loadMortgageBalanceSnapshot()
    // Parts and payments come straight from the authoritative cache — not the
    // empty live tables — proving the read never mistakes unavailability for 0.
    expect(snap?.parts.map(p => p.id)).toEqual(['pCache'])
    expect(snap?.payments.map(p => p.id)).toEqual(['payCache'])
    expect(snap?.parts).not.toHaveLength(0)
  })
})

describe('loadPurchasePriceSnapshot (plan 208)', () => {
  const purchase = { id: 'v1', created_at: '2026-01-01T00:00:00.000Z', date: '2020-01-01', value: 4_000_000, note: '', is_purchase: true }

  it('returns the live valuations', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgage_valuations = [{ ...purchase }]
    await expect(store.loadPurchasePriceSnapshot()).resolves.toMatchObject([{ id: 'v1', value: 4_000_000, is_purchase: true }])
  })

  it('returns an empty list when Bolånekoll holds none', async () => {
    mem.set(IMPORT_FLAG, '1')
    await expect(store.loadPurchasePriceSnapshot()).resolves.toEqual([])
  })

  it('answers null after a failed read, although the local copy has a purchase price', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgage_valuations = [{ ...purchase }]
    await store.listValuations() // fills the local copy
    mock().control.failing.add('mortgage_valuations')

    await expect(store.loadPurchasePriceSnapshot()).resolves.toBeNull()
    // The list still falls back to the copy.
    await expect(store.listValuations()).resolves.toMatchObject([{ id: 'v1' }])
  })
})

describe('loadActiveMortgageCostSnapshot (plan 125)', () => {
  it('returns all four live resources together and writes one coherent cache snapshot', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgages = [mortgageRow('m1')]
    mock().tables.mortgage_loan_parts = [loanPart('p1', { mortgage_id: 'm1' })]
    mock().tables.mortgage_rate_periods = [ratePeriod('r1', 'p1', { rate: 3.5 })]
    mock().tables.mortgage_payments = [mortgagePayment('pay1', 'p1', { balance_after: 400_000 })]

    const snap = await store.loadActiveMortgageCostSnapshot()
    expect(snap).toMatchObject({
      mortgages: [{ id: 'm1' }], parts: [{ id: 'p1' }],
      periods: [{ id: 'r1' }], payments: [{ id: 'pay1' }],
    })
    expect(cache()).toMatchObject({
      mortgages: [{ id: 'm1' }], loan_parts: [{ id: 'p1' }],
      rate_periods: [{ id: 'r1' }], payments: [{ id: 'pay1' }],
    })
  })

  it('is all-or-nothing: one failed resource returns unavailable, never a plausible partial snapshot', async () => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgages = [mortgageRow('m1')]
    mock().tables.mortgage_loan_parts = [loanPart('p1', { mortgage_id: 'm1' })]
    mock().tables.mortgage_payments = [mortgagePayment('pay1', 'p1')]
    mock().control.failing.add('mortgage_rate_periods')

    await expect(store.loadActiveMortgageCostSnapshot()).resolves.toBeNull()
  })

  it('a dirty resource returns one tombstone-filtered cached snapshot instead of mixing cloud rows', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 6, banks: [bankRow('b1')], mortgages: [mortgageRow('m-cache')],
      loan_parts: [loanPart('p-cache', { mortgage_id: 'm-cache' })],
      payments: [
        mortgagePayment('pay-cache', 'p-cache', { balance_after: 750_000 }),
        mortgagePayment('pay-deleted', 'p-cache', { amount: 99_999 }),
      ],
      valuations: [], rate_periods: [ratePeriod('rate-cache', 'p-cache', { rate: 3.25 })],
      contributions: [], settings: {},
    }))
    mem.set(TOMBSTONE_CACHE_KEY, JSON.stringify({
      version: 1,
      resources: { mortgage_payments: { 'pay-deleted': '2026-07-21T10:00:00.000Z' } },
    }))
    mock().tables.mortgages = [mortgageRow('m-cloud')]
    mock().tables.mortgage_loan_parts = [loanPart('p-cloud', { mortgage_id: 'm-cloud' })]
    mock().tables.mortgage_rate_periods = [ratePeriod('rate-cloud', 'p-cloud', { rate: 9 })]
    mock().tables.mortgage_payments = [mortgagePayment('pay-cloud', 'p-cloud')]
    mock().control.failing.add('mortgage_rate_periods')
    await expect(store.addRatePeriod({ loan_part_id: 'p-cache', start_date: '2026-01-01', end_date: null, rate: 3.5, rate_type: 'rörlig' })).rejects.toBeTruthy()

    const snap = await store.loadActiveMortgageCostSnapshot()
    expect(snap?.mortgages.map((row) => row.id)).toEqual(['m-cache'])
    expect(snap?.parts.map((row) => row.id)).toEqual(['p-cache'])
    expect(snap?.periods.map((row) => row.loan_part_id)).toEqual(['p-cache', 'p-cache'])
    expect(snap?.payments.map((row) => row.id)).toEqual(['pay-cache'])
  })
})

describe('write path', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('addLoanPart: success patches the cache and resolves the saved row', async () => {
    const saved = await store.addLoanPart({ label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2024-01-01', archived: false })
    expect(saved.id).toBeTruthy()
    expect(mock().tables.mortgage_loan_parts).toHaveLength(1)
    expect((cache().loan_parts as LoanPart[])[0].id).toBe(saved.id)
  })

  it('addLoanPart: cloud error throws', async () => {
    mock().control.failing.add('mortgage_loan_parts')
    await expect(store.addLoanPart({ label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2024-01-01', archived: false })).rejects.toBeTruthy()
  })

  it('addLoanPart: cloud error keeps the row dirty for reload and replay', async () => {
    mock().control.failing.add('mortgage_loan_parts')
    await expect(store.addLoanPart({ label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2024-01-01', archived: false })).rejects.toBeTruthy()
    expect((cache().loan_parts as unknown[] | undefined) || []).toHaveLength(1)
    expect(await store.listLoanParts()).toHaveLength(1)
    mock().control.failing.delete('mortgage_loan_parts')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_loan_parts).toHaveLength(1)
    expect(sync.syncCoordinator.isDirty('mortgage_loan_parts')).toBe(false)
  })

  // Plan 105 — the declared amortering columns must round-trip through the
  // COLS.parts allowlist (a field missing there is silently dropped and never
  // persists). Save success + failure per the AGENTS.md writes-and-failures rule.
  it('addLoanPart: persists a declared amortering to the row and round-trips via list', async () => {
    const saved = await store.addLoanPart({
      label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2024-01-01', archived: false,
      planned_amortization: 8000, planned_amortization_start: '2026-09-01', planned_amortization_end: null,
    })
    const row = mock().tables.mortgage_loan_parts[0]
    expect(row.planned_amortization).toBe(8000)              // reached the DB column, not dropped by COLS.parts
    expect(row.planned_amortization_start).toBe('2026-09-01')
    const listed = await store.listLoanParts()
    expect(listed[0].planned_amortization).toBe(8000)        // read back out of the cloud
    expect((cache().loan_parts as LoanPart[])[0].planned_amortization).toBe(8000)
    expect(saved.planned_amortization).toBe(8000)
  })

  it('updateLoanPart: patches the declared amortering on the row and cache', async () => {
    mock().tables.mortgage_loan_parts = [loanPart('p1', { revision: 1 })]
    // Load through the sync layer first so the optimistic-concurrency revision
    // for p1 is registered — an update against an unknown revision conflicts.
    await store.listLoanParts()
    const updated = await store.updateLoanPart('p1', { planned_amortization: 5000, planned_amortization_start: '2026-09-01' })
    expect(updated?.planned_amortization).toBe(5000)
    expect(mock().tables.mortgage_loan_parts[0].planned_amortization).toBe(5000)
    expect((cache().loan_parts as LoanPart[])[0].planned_amortization).toBe(5000)
  })

  it('addLoanPart: a cloud error keeps the declared amortering dirty for replay', async () => {
    mock().control.failing.add('mortgage_loan_parts')
    await expect(store.addLoanPart({
      label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2024-01-01', archived: false, planned_amortization: 8000,
    })).rejects.toBeTruthy()
    // Durable sync keeps the optimistic row cached + dirty for replay rather than
    // dropping it; the declared amortering must survive to reach the DB on replay.
    expect((cache().loan_parts as LoanPart[])[0].planned_amortization).toBe(8000)
    mock().control.failing.delete('mortgage_loan_parts')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_loan_parts[0].planned_amortization).toBe(8000)
    expect(sync.syncCoordinator.isDirty('mortgage_loan_parts')).toBe(false)
  })

  it('addPayment: success patches the cache', async () => {
    const saved = await store.addPayment({ loan_part_id: 'p1', date: '2024-02-01', kind: 'amortization', description: '', amount: 1000, balance_after: null, paid_by: 'joint', source: '' })
    expect(mock().tables.mortgage_payments).toHaveLength(1)
    expect((cache().payments as Payment[])[0].id).toBe(saved.id)
  })

  it('addPayment: cloud error throws', async () => {
    mock().control.failing.add('mortgage_payments')
    await expect(store.addPayment({ loan_part_id: 'p1', date: '2024-02-01', kind: 'amortization', description: '', amount: 1000, balance_after: null, paid_by: 'joint', source: '' })).rejects.toBeTruthy()
  })

  it('canonical down payment saves, edits and deletes through mortgage_payments', async () => {
    // Plan 109a: a NEW partless down payment must carry the active agreement.
    mock().tables.mortgages = [mortgageRow('m1')]
    const saved = await store.addPayment({
      loan_part_id: 'must-be-cleared', date: '2024-02-01', kind: 'down_payment', description: 'Kontantinsats',
      amount: 250_000, balance_after: null, paid_by: 'a', source: 'manual', is_insats: false,
    })
    expect(saved).toMatchObject({ loan_part_id: null, kind: 'down_payment', paid_by: 'a', is_insats: true, mortgage_id: 'm1' })
    expect(mock().tables.mortgage_payments[0]).toMatchObject({ id: saved.id, loan_part_id: null, kind: 'down_payment', is_insats: true, mortgage_id: 'm1' })
    expect(mock().tables.mortgage_contributions || []).toHaveLength(0)

    const updated = await store.updatePayment(saved.id, { amount: 300_000, paid_by: 'b', loan_part_id: 'still-cleared', is_insats: false })
    expect(updated).toMatchObject({ amount: 300_000, paid_by: 'b', loan_part_id: null, is_insats: true })
    expect((cache().payments as Payment[])[0]).toMatchObject({ amount: 300_000, paid_by: 'b' })

    await store.removePayment(saved.id)
    expect(mock().tables.mortgage_payments).toHaveLength(0)
    expect(cache().payments).toEqual([])
  })

  it('failed canonical payment save stays dirty and retries without writing the legacy table', async () => {
    mock().tables.mortgages = [mortgageRow('m1')]
    mock().control.failing.add('mortgage_payments')
    await expect(store.addPayment({
      loan_part_id: null, date: '2024-02-01', kind: 'down_payment', description: 'Kontantinsats',
      amount: 250_000, balance_after: null, paid_by: 'a', source: 'manual', is_insats: true,
    })).rejects.toBeTruthy()
    expect((cache().payments as Payment[])[0]).toMatchObject({ kind: 'down_payment', amount: 250_000 })
    expect(mock().tables.mortgage_contributions || []).toHaveLength(0)
    expect(sync.syncCoordinator.isDirty('mortgage_payments')).toBe(true)

    mock().control.failing.delete('mortgage_payments')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_payments).toHaveLength(1)
    expect(sync.syncCoordinator.isDirty('mortgage_payments')).toBe(false)
  })

  it('removeLoanPart: one RPC removes the part and all linked history before patching the cache', async () => {
    const envelope = {
      version: 4,
      loan_parts: [loanPart('p1'), loanPart('p2')],
      payments: [mortgagePayment('pay1', 'p1'), mortgagePayment('pay2', 'p2')],
      valuations: [],
      rate_periods: [ratePeriod('rate1', 'p1'), ratePeriod('rate2', 'p2')],
      contributions: [], settings: {},
    }
    mem.set(CACHE_KEY, JSON.stringify(envelope))
    mock().tables.mortgage_loan_parts = envelope.loan_parts.map((row) => ({ ...row }))
    mock().tables.mortgage_payments = envelope.payments.map((row) => ({ ...row }))
    mock().tables.mortgage_rate_periods = envelope.rate_periods.map((row) => ({ ...row }))
    await Promise.all([store.listLoanParts(), store.listPayments(), store.listRatePeriods()])
    const calls: unknown[] = []
    mock().control.rpcHandlers.sync_delete_mortgage_loan_part = (args) => {
      calls.push(args)
      const input = args as { p_loan_part_id: string; p_expected_revisions: Record<string, number | null> }
      const id = input.p_loan_part_id
      mock().tables.mortgage_payments = mock().tables.mortgage_payments.filter((row) => row.loan_part_id !== id)
      mock().tables.mortgage_rate_periods = mock().tables.mortgage_rate_periods.filter((row) => row.loan_part_id !== id)
      mock().tables.mortgage_loan_parts = mock().tables.mortgage_loan_parts.filter((row) => row.id !== id)
      return { status: 'applied', revisions: Object.fromEntries(Object.keys(input.p_expected_revisions).map((key) => [key, null])) }
    }

    await expect(store.removeLoanPart('p1')).resolves.toBe(1)

    expect(calls[0]).toMatchObject({ p_loan_part_id: 'p1' })
    expect(mock().tables.mortgage_loan_parts).toMatchObject([{ id: 'p2' }])
    expect(mock().tables.mortgage_payments).toMatchObject([{ id: 'pay2', loan_part_id: 'p2' }])
    expect(mock().tables.mortgage_rate_periods).toMatchObject([{ id: 'rate2', loan_part_id: 'p2' }])
    expect(cache()).toMatchObject({
      loan_parts: [{ id: 'p2' }],
      payments: [{ id: 'pay2', loan_part_id: 'p2' }],
      rate_periods: [{ id: 'rate2', loan_part_id: 'p2' }],
    })
  })

  it('removeLoanPart: RPC failure keeps parent and children hidden behind a durable tombstone', async () => {
    const envelope = {
      version: 4,
      loan_parts: [loanPart('p1')], payments: [mortgagePayment('pay1', 'p1')],
      valuations: [], rate_periods: [ratePeriod('rate1', 'p1')],
      contributions: [], settings: {},
    }
    mem.set(CACHE_KEY, JSON.stringify(envelope))
    mock().tables.mortgage_loan_parts = envelope.loan_parts.map((row) => ({ ...row }))
    mock().tables.mortgage_payments = envelope.payments.map((row) => ({ ...row }))
    mock().tables.mortgage_rate_periods = envelope.rate_periods.map((row) => ({ ...row }))
    await Promise.all([store.listLoanParts(), store.listPayments(), store.listRatePeriods()])
    mock().control.failing.add('sync_delete_mortgage_loan_part')
    await expect(store.removeLoanPart('p1')).rejects.toBeTruthy()

    expect(cache()).toMatchObject({ loan_parts: [], payments: [], rate_periods: [] })
    expect(await store.listLoanParts()).toEqual([])
    expect(await store.listPayments()).toEqual([])
    expect(await store.listRatePeriods()).toEqual([])
    expect(mock().tables.mortgage_loan_parts).toMatchObject([{ id: 'p1' }])
    expect(mock().tables.mortgage_payments).toMatchObject([{ id: 'pay1', loan_part_id: 'p1' }])
    expect(mock().tables.mortgage_rate_periods).toMatchObject([{ id: 'rate1', loan_part_id: 'p1' }])
    expect(sync.syncCoordinator.isDirty('mortgage-loan-part-cascade')).toBe(true)

    mock().control.failing.delete('sync_delete_mortgage_loan_part')
    mock().control.rpcHandlers.sync_delete_mortgage_loan_part = (args) => {
      const input = args as { p_loan_part_id: string; p_expected_revisions: Record<string, number | null> }
      const id = input.p_loan_part_id
      mock().tables.mortgage_payments = mock().tables.mortgage_payments.filter((row) => row.loan_part_id !== id)
      mock().tables.mortgage_rate_periods = mock().tables.mortgage_rate_periods.filter((row) => row.loan_part_id !== id)
      mock().tables.mortgage_loan_parts = mock().tables.mortgage_loan_parts.filter((row) => row.id !== id)
      return { status: 'applied', revisions: Object.fromEntries(Object.keys(input.p_expected_revisions).map((key) => [key, null])) }
    }
    await sync.syncCoordinator.replay()
    expect(sync.syncCoordinator.isDirty('mortgage-loan-part-cascade')).toBe(false)
    expect(mock().tables.mortgage_loan_parts).toEqual([])
  })

  it('keeps cascade-delete intent after an authorization failure', async () => {
    mem.set(CACHE_KEY, JSON.stringify({
      version: 4, banks: [], mortgages: [], loan_parts: [loanPart('p1')], payments: [], valuations: [],
      rate_periods: [], contributions: [], settings: {},
    }))
    mock().tables.mortgage_loan_parts = [loanPart('p1')]
    await store.listLoanParts()
    mock().control.failing.add('sync_delete_mortgage_loan_part')
    mock().control.errors.sync_delete_mortgage_loan_part = { status: 403, message: 'JWT household membership denied' }

    await expect(store.removeLoanPart('p1')).rejects.toMatchObject({ category: 'auth' })
    expect(cache()).toMatchObject({ loan_parts: [] })
    expect(sync.syncCoordinator.getOutbox()).toMatchObject([{
      resource: 'mortgage-loan-part-cascade', operation: 'delete', state: 'pending', entityIds: ['p1'],
    }])
  })

  it('does not expose household A mortgage cache or outbox in household B', async () => {
    mock().control.failing.add('mortgage_loan_parts')
    await expect(store.addLoanPart({ label: 'A', loan_number: '1', start_balance: 1, start_date: '2026-01-01', archived: false })).rejects.toBeTruthy()
    sync.activateSyncIdentity({ userId: 'test-user', householdId: 'house-b' })
    expect(store.cachedSnapshot().loan_parts).toEqual([])
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
  })
})

describe('scenario-rate settings persistence (plan 117)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('persists a scenario rate through cache, export, and import', async () => {
    await store.saveSettings({ what_if_rate_pct: 3.45 })
    expect((cache().settings as { what_if_rate_pct: number | null }).what_if_rate_pct).toBe(3.45)
    expect((await store.getSettings()).what_if_rate_pct).toBe(3.45)

    const exported = JSON.parse(await store.exportJSON()) as { settings: { what_if_rate_pct: number | null } }
    expect(exported.settings.what_if_rate_pct).toBe(3.45)

    const backup = JSON.stringify({
      version: 6,
      banks: [], mortgages: [], loan_parts: [], payments: [], valuations: [], rate_periods: [], contributions: [],
      settings: { what_if_rate_pct: 2.75 },
    })
    await store.importJSON(backup)
    expect(store.cachedSnapshot().settings.what_if_rate_pct).toBe(2.75)
  })
})

describe('one-time legacy import', () => {
  beforeEach(() => { mem.set(scoped('legacy-import-complete'), '1') })
  it('legacy present + no cloud row: seeded once and the flag is set', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 4,
      loan_parts: [{ id: 'legacy-1', label: 'Legacy', loan_number: '9', start_balance: 200000, start_date: '2020-01-01', archived: false }],
      payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    await store.listLoanParts()
    expect(mock().tables.mortgage_loan_parts.some((r) => r.id === 'legacy-1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('import error: flag stays unset so it retries next call', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 4,
      loan_parts: [{ id: 'legacy-1', label: 'Legacy', loan_number: '9', start_balance: 200000, start_date: '2020-01-01', archived: false }],
      payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    mock().control.failing.add('mortgage_loan_parts')
    await store.listLoanParts()
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()
  })

  it('invalid assigned legacy data neither mutates nor sets the flag, then retries after correction', async () => {
    const key = scoped(store.STORAGE_KEY)
    mem.set(key, JSON.stringify({ version: 1, loan_parts: [{ id: 'p1', label: 'Legacy', loan_number: '1', start_balance: 100, start_date: '2024-01-01', archived: false, interest_rate: '2.5' }], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {} }))
    await store.listLoanParts()
    expect(mock().tables.mortgage_loan_parts || []).toHaveLength(0)
    expect(mock().tables.mortgage_rate_periods || []).toHaveLength(0)
    expect(mem.get(IMPORT_FLAG)).toBeUndefined()

    mem.set(key, JSON.stringify({ version: 1, loan_parts: [{ id: 'p1', label: 'Legacy', loan_number: '1', start_balance: 100, start_date: '2024-01-01', archived: false, interest_rate: 2.5 }], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {} }))
    await store.listLoanParts()
    expect(mock().tables.mortgage_loan_parts.some((row) => row.id === 'p1')).toBe(true)
    expect(mem.get(IMPORT_FLAG)).toBe('1')
  })

  it('flag already set: legacy data is not re-imported', async () => {
    mem.set(IMPORT_FLAG, '1')
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 4,
      loan_parts: [{ id: 'legacy-1', label: 'Legacy', loan_number: '9', start_balance: 200000, start_date: '2020-01-01', archived: false }],
      payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    await store.listLoanParts()
    expect(mock().tables.mortgage_loan_parts).toHaveLength(0)
  })

  it('converts legacy contributions into deterministic payments and never rewrites the legacy table', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 4, loan_parts: [], payments: [], valuations: [], rate_periods: [],
      contributions: [{ id: 'deposit-a', created_at: CREATED, owner: 'a', date: '2024-01-01', amount: 200_000, note: 'Kontantinsats' }],
      settings: {},
    }))
    await store.listPayments()
    expect(mock().tables.mortgage_payments).toMatchObject([{
      id: 'legacy-contribution:deposit-a', created_at: CREATED, loan_part_id: null,
      kind: 'down_payment', paid_by: 'a', amount: 200_000, is_insats: true,
      source: 'legacy-contribution:deposit-a',
    }])
    expect(mock().tables.mortgage_contributions || []).toHaveLength(0)
    expect(cache()).toMatchObject({ contributions: [], payments: [{ id: 'legacy-contribution:deposit-a' }] })
  })
})

describe('canonical legacy contribution envelopes', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  const legacyContribution = (over: Record<string, unknown> = {}) => ({
    id: 'deposit-a', created_at: CREATED, owner: 'a', date: '2024-01-01', amount: 200_000, note: 'Kontantinsats', ...over,
  })
  const canonicalDeposit = () => ({
    id: 'legacy-contribution:deposit-a', created_at: CREATED, loan_part_id: null, date: '2024-01-01',
    kind: 'down_payment', description: 'Kontantinsats', amount: 200_000, balance_after: null,
    paid_by: 'a', source: 'legacy-contribution:deposit-a', is_insats: true, paid_split: null,
  })

  it('canonicalizes cache rows once and discards malformed legacy financial rows', () => {
    mem.set(CACHE_KEY, JSON.stringify({
      version: 4, banks: [], mortgages: [], loan_parts: [], payments: [canonicalDeposit()], valuations: [], rate_periods: [],
      contributions: [legacyContribution(), legacyContribution({ id: 'zero', amount: 0 }), legacyContribution({ id: 'ownerless', owner: undefined })], settings: {},
    }))
    expect(store.cachedSnapshot()).toMatchObject({
      version: 6, contributions: [], payments: [{ id: 'legacy-contribution:deposit-a' }],
    })
  })

  it('dedupes a migrated cloud row against the same legacy cached contribution', async () => {
    mem.set(CACHE_KEY, JSON.stringify({
      version: 4, banks: [], mortgages: [], loan_parts: [], payments: [], valuations: [], rate_periods: [],
      contributions: [legacyContribution()], settings: {},
    }))
    mock().tables.mortgage_payments = [canonicalDeposit()]
    expect(await store.listPayments()).toMatchObject([{ id: 'legacy-contribution:deposit-a' }])
    expect((cache().payments as Payment[])).toHaveLength(1)
    expect(cache().contributions).toEqual([])
  })

  it('imports a legacy backup once as a canonical payment and accepts reruns', async () => {
    const backup = JSON.stringify({ version: 4, contributions: [legacyContribution()], settings: {} })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ payments: 1, contributions: 0 })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ payments: 0, contributions: 0 })
    expect(mock().tables.mortgage_payments).toMatchObject([{ id: 'legacy-contribution:deposit-a', kind: 'down_payment' }])
    expect(mock().tables.mortgage_contributions || []).toHaveLength(0)
  })

  it('does not duplicate a backup that already contains the canonical payment', async () => {
    const backup = JSON.stringify({ version: 5, payments: [canonicalDeposit()], contributions: [legacyContribution()], settings: {} })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ payments: 1, contributions: 0 })
    expect(mock().tables.mortgage_payments).toHaveLength(1)
  })

  it('does not invent payments for zero or missing-owner legacy rows', async () => {
    const backup = JSON.stringify({
      version: 4,
      contributions: [legacyContribution({ id: 'zero', amount: 0 }), legacyContribution({ id: 'ownerless', owner: undefined })],
      settings: {},
    })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ payments: 0, contributions: 0 })
    expect(mock().tables.mortgage_payments || []).toHaveLength(0)
  })

  it('exports canonical payments once and leaves the retired contribution slice empty', async () => {
    mock().tables.mortgage_payments = [canonicalDeposit()]
    const backup = JSON.parse(await store.exportJSON()) as { version: number; payments: Payment[]; contributions: unknown[] }
    expect(backup.version).toBe(6)
    expect(backup.payments).toMatchObject([{ id: 'legacy-contribution:deposit-a', kind: 'down_payment' }])
    expect(backup.contributions).toEqual([])
  })
})

describe('store-specific: migrateToPeriods (v<4 forward migration)', () => {
  beforeEach(() => { mem.set(scoped('legacy-import-complete'), '1') })
  it('folds a legacy per-part interest_rate into a rate_period on import', async () => {
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({
      version: 1,
      loan_parts: [{ id: 'p1', label: 'Bolån', loan_number: '1', start_balance: 500000, start_date: '2020-06-01', archived: false, interest_rate: 2.5, rate_type: 'rörlig' }],
      payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    await store.listLoanParts()
    const periods = await store.listRatePeriods()
    expect(periods).toHaveLength(1)
    expect(periods[0]).toMatchObject({ loan_part_id: 'p1', rate: 2.5, rate_type: 'rörlig', start_date: '2020-06-01' })
  })
})

describe('banks & mortgages CRUD (plan 103)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('addBank: success patches the cache and cloud', async () => {
    const saved = await store.addBank({ label: 'Danske' })
    expect(saved.id).toBeTruthy()
    expect(mock().tables.mortgage_banks).toHaveLength(1)
    expect((cache().banks as Bank[])[0].label).toBe('Danske')
  })

  it('addBank: cloud error keeps the row dirty for replay', async () => {
    mock().control.failing.add('mortgage_banks')
    await expect(store.addBank({ label: 'Danske' })).rejects.toBeTruthy()
    // Durable sync keeps the optimistic row cached + dirty rather than dropping it.
    expect((cache().banks as Bank[])[0].label).toBe('Danske')
    mock().control.failing.delete('mortgage_banks')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_banks).toHaveLength(1)
    expect(sync.syncCoordinator.isDirty('mortgage_banks')).toBe(false)
  })

  it('addMortgage: success links the bank and patches both layers', async () => {
    const bank = await store.addBank({ label: 'Danske' })
    const saved = await store.addMortgage({ bank_id: bank.id, label: 'Bolån', start_date: null, archived: false })
    expect(mock().tables.mortgages).toHaveLength(1)
    expect(mock().tables.mortgages[0].bank_id).toBe(bank.id)
    expect((cache().mortgages as Mortgage[])[0].id).toBe(saved.id)
  })

  it('addMortgage: cloud error throws', async () => {
    mock().control.failing.add('mortgages')
    await expect(store.addMortgage({ bank_id: 'b1', label: 'Bolån', start_date: null, archived: false })).rejects.toBeTruthy()
  })

  it('listBanks/listMortgages: cloud ok writes through, cloud error falls back to cache', async () => {
    mock().tables.mortgage_banks = [bankRow('b1')]
    mock().tables.mortgages = [{ id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: null, archived: false }]
    expect(await store.listBanks()).toHaveLength(1)
    expect(await store.listMortgages()).toHaveLength(1)
    expect((cache().banks as unknown[])).toHaveLength(1)

    mock().control.failing.add('mortgage_banks')
    // Cache still holds the written-through row → fallback returns it.
    expect(await store.listBanks()).toHaveLength(1)
  })

  it('updateLoanPart: patches mortgage_id + original anchor on the part', async () => {
    mock().tables.mortgage_loan_parts = [loanPart('p1', { loan_number: '', start_balance: 1000000, start_date: '2020-01-01', revision: 1 })]
    // Register p1's revision through the sync layer before the optimistic update.
    await store.listLoanParts()
    await store.updateLoanPart('p1', { mortgage_id: 'm1', original_balance: 1200000, original_date: '2020-01-01' })
    const row = mock().tables.mortgage_loan_parts[0]
    expect(row.mortgage_id).toBe('m1')
    expect(row.original_balance).toBe(1200000)
    expect(row.original_date).toBe('2020-01-01')
  })

  it('addLoanPart: sends the new nullable columns through _row without inventing defaults', async () => {
    const saved = await store.addLoanPart({ label: 'Bolån', loan_number: '', start_balance: 500000, start_date: '2024-01-01', archived: false, mortgage_id: 'm1', original_balance: 500000, original_date: '2024-01-01' })
    const row = mock().tables.mortgage_loan_parts.find(r => r.id === saved.id)!
    expect(row.mortgage_id).toBe('m1')
    expect(row.original_balance).toBe(500000)
  })

  // Plan 104 — the bank year-basis profile columns must round-trip through the
  // COLS.banks allowlist (a field missing there is silently dropped and never
  // persists — and the mock never enforces the server-side allowlist, so this
  // is the only guard against that). Success + failure per the writes-and-
  // failures rule.
  it('addBank: persists year_basis + year_basis_source and round-trips via list', async () => {
    const saved = await store.addBank({ label: 'Danske', year_basis: 360, year_basis_source: 'declared' })
    const row = mock().tables.mortgage_banks[0]
    expect(row.year_basis).toBe(360)                      // reached the DB column, not dropped by COLS.banks
    expect(row.year_basis_source).toBe('declared')
    const listed = await store.listBanks()
    expect(listed[0].year_basis).toBe(360)                // read back out of the cloud
    expect(listed[0].year_basis_source).toBe('declared')
    expect((cache().banks as Bank[])[0].year_basis).toBe(360)
    expect(saved.year_basis).toBe(360)
  })

  it('updateBank: patches the year-basis lock on the row and cache', async () => {
    mock().tables.mortgage_banks = [bankRow('b1', { revision: 1 })]
    // Load through the sync layer first so b1's optimistic-concurrency revision
    // is registered — an update against an unknown revision conflicts.
    await store.listBanks()
    const updated = await store.updateBank('b1', { year_basis: 360, year_basis_source: 'declared' })
    expect(updated?.year_basis).toBe(360)
    expect(mock().tables.mortgage_banks[0].year_basis).toBe(360)
    expect(mock().tables.mortgage_banks[0].year_basis_source).toBe('declared')
    expect((cache().banks as Bank[])[0].year_basis).toBe(360)
  })

  it('updateBank: can clear the lock back to auto (source → null)', async () => {
    mock().tables.mortgage_banks = [bankRow('b1', { year_basis: 360, year_basis_source: 'declared', revision: 1 })]
    await store.listBanks()
    const updated = await store.updateBank('b1', { year_basis: null, year_basis_source: null })
    expect(updated?.year_basis_source).toBeNull()
    // These two columns opt into explicit-null (NULLABLE_EXPLICIT) so the UPDATE
    // actually clears them — a plain nullable column would stay 'declared'.
    expect(mock().tables.mortgage_banks[0].year_basis_source).toBeNull()
    expect(mock().tables.mortgage_banks[0].year_basis).toBeNull()
  })

  it('addBank: persists the billing pin (plan 104 phase 2) and round-trips via list', async () => {
    await store.addBank({ label: 'Danske', billing: 'month-end', billing_source: 'declared' })
    const row = mock().tables.mortgage_banks[0]
    expect(row.billing).toBe('month-end')                 // reached the DB column, not dropped by COLS.banks
    expect(row.billing_source).toBe('declared')
    const listed = await store.listBanks()
    expect(listed[0].billing).toBe('month-end')
    expect(listed[0].billing_source).toBe('declared')
  })

  it('updateBank: can clear the billing pin back to auto (NULLABLE_EXPLICIT)', async () => {
    mock().tables.mortgage_banks = [{ id: 'b1', created_at: '2026-07-15T10:00:00.000Z', label: 'Danske', billing: 'month-end', billing_source: 'declared', revision: 1 }]
    await store.listBanks()
    await store.updateBank('b1', { billing: null, billing_source: null })
    expect(mock().tables.mortgage_banks[0].billing).toBeNull()
    expect(mock().tables.mortgage_banks[0].billing_source).toBeNull()
  })

  // Plan 128 — the räntemodell columns must ride the same allowlist path: a
  // charge_basis missing from COLS.banks is silently dropped, and one missing
  // from NULLABLE_EXPLICIT can never be cleared back to auto.
  it('addBank: persists charge_basis + charge_basis_source and round-trips via list', async () => {
    const saved = await store.addBank({ label: 'Danske', charge_basis: 'monthly', charge_basis_source: 'detected' })
    const row = mock().tables.mortgage_banks[0]
    expect(row.charge_basis).toBe('monthly')              // reached the DB column, not dropped by COLS.banks
    expect(row.charge_basis_source).toBe('detected')
    const listed = await store.listBanks()
    expect(listed[0].charge_basis).toBe('monthly')        // read back out of the cloud
    expect(listed[0].charge_basis_source).toBe('detected')
    expect((cache().banks as Bank[])[0].charge_basis).toBe('monthly')
    expect(saved.charge_basis).toBe('monthly')
  })

  it('updateBank: sets the räntemodell, then clears it back to auto (NULLABLE_EXPLICIT)', async () => {
    mock().tables.mortgage_banks = [bankRow('b1', { revision: 1 })]
    await store.listBanks()
    const updated = await store.updateBank('b1', { charge_basis: 'days', charge_basis_source: 'declared' })
    expect(updated?.charge_basis).toBe('days')
    expect(mock().tables.mortgage_banks[0].charge_basis).toBe('days')
    expect(mock().tables.mortgage_banks[0].charge_basis_source).toBe('declared')
    expect((cache().banks as Bank[])[0].charge_basis).toBe('days')

    await store.updateBank('b1', { charge_basis: null, charge_basis_source: null })
    expect(mock().tables.mortgage_banks[0].charge_basis).toBeNull()
    expect(mock().tables.mortgage_banks[0].charge_basis_source).toBeNull()
  })

  it('addBank: a cloud error keeps the räntemodell dirty for replay', async () => {
    mock().control.failing.add('mortgage_banks')
    await expect(store.addBank({ label: 'Danske', charge_basis: 'monthly', charge_basis_source: 'detected' })).rejects.toBeTruthy()
    // Durable sync keeps the optimistic row cached + dirty; the value must survive to reach the DB on replay.
    expect((cache().banks as Bank[])[0].charge_basis).toBe('monthly')
    mock().control.failing.delete('mortgage_banks')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_banks[0].charge_basis).toBe('monthly')
    expect(mock().tables.mortgage_banks[0].charge_basis_source).toBe('detected')
    expect(sync.syncCoordinator.isDirty('mortgage_banks')).toBe(false)
  })

  it('addBank: a cloud error keeps the year-basis lock dirty for replay', async () => {
    mock().control.failing.add('mortgage_banks')
    await expect(store.addBank({ label: 'Danske', year_basis: 360, year_basis_source: 'declared' })).rejects.toBeTruthy()
    // Durable sync keeps the optimistic row cached + dirty; the lock must survive to reach the DB on replay.
    expect((cache().banks as Bank[])[0].year_basis).toBe(360)
    mock().control.failing.delete('mortgage_banks')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_banks[0].year_basis).toBe(360)
    expect(mock().tables.mortgage_banks[0].year_basis_source).toBe('declared')
    expect(sync.syncCoordinator.isDirty('mortgage_banks')).toBe(false)
  })

  it('listBanks: a bank row lacking the profile columns falls back to detection without crashing', async () => {
    // Legacy row (plan 103, no profile columns) — must load cleanly with the
    // fields simply absent, so the forecast falls back to detection.
    mock().tables.mortgage_banks = [bankRow('b1')]
    const [bank] = await store.listBanks()
    expect(bank.label).toBe('Danske')
    expect(bank.year_basis).toBeNull()
    expect(bank.year_basis_source).toBeNull()
    expect(bank.charge_basis).toBeNull()
    expect(bank.charge_basis_source).toBeNull()
  })

  // Plan 128 — the catalogue's curated räntemodell must survive the select
  // column list and the normaliser (a missing column reads as "unverified").
  it('listCatalogBanks: round-trips the curated charge_basis and voids a garbage value', async () => {
    mock().tables.mortgage_bank_catalog = [
      { id: 'catalog-danske', slug: 'danske', label: 'Danske', year_basis: 360, billing: 'month-end', charge_basis: 'monthly' },
      { id: 'catalog-legacy', slug: 'legacy', label: 'Legacy' },
      { id: 'catalog-broken', slug: 'broken', label: 'Broken', charge_basis: 'weekly' },
    ]
    const rows = await store.listCatalogBanks()
    expect(rows.find(r => r.id === 'catalog-danske')?.charge_basis).toBe('monthly')
    expect(rows.find(r => r.id === 'catalog-legacy')?.charge_basis).toBeNull()
    expect(rows.find(r => r.id === 'catalog-broken')?.charge_basis).toBeNull()
  })
})

// ── Plan 128 §3 — auto-persist the fitted bank profile, write-once ───────────
// The conventions used to be re-derived on every read, so the same figure could
// move because an import nudged a detector across its threshold. Once the ledger
// PROVES a profile by replay it is written once, with source 'detected', and
// read back as stored truth. These pin the three promises that make that safe:
// a second load writes nothing, a 'declared' field is never overwritten, and a
// failed write is neither reported as a determined profile nor allowed to stop
// the pass (or the page).
describe('autoFitBankProfiles (plan 128 §3)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  // 1 200 000 kr at 3,60 % on a 360-day bankår = 120 kr/dag, billed month-end.
  // Five replayable intervals, residual 0 — a proven faktisk/360 days profile.
  const B = 1_200_000
  const fitPart = (over: Partial<LoanPart> = {}): LoanPart => ({
    id: 'p1', created_at: CREATED, label: 'Del 1', loan_number: '1',
    start_balance: B, start_date: '2025-12-31', archived: false, mortgage_id: 'm1', ...over,
  })
  const fitMortgage: Mortgage = {
    id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån',
    start_date: '2025-12-31', archived: false, end_date: null,
  }
  const fitPeriod: RatePeriod = {
    id: 'r1', created_at: CREATED, loan_part_id: 'p1',
    start_date: '2025-01-01', end_date: '2027-12-31', rate: 3.60, rate_type: 'bunden',
  }
  const interest = (date: string, amount: number): Payment => ({
    id: 'i' + date, created_at: CREATED, loan_part_id: 'p1', date, kind: 'interest',
    description: 'Ränta', amount, balance_after: B, paid_by: 'joint', source: 'import:bank.csv',
  })
  const ledger: Payment[] = [
    interest('2026-01-31', 3720), // opener — interval start only
    interest('2026-02-28', 3360), // 28 d × 120
    interest('2026-03-31', 3720), // 31 d × 120
    interest('2026-04-30', 3600), // 30 d × 120
    interest('2026-05-31', 3720), // 31 d × 120
    interest('2026-06-30', 3600), // 30 d × 120
  ]

  // Load through the sync layer first, exactly as the page does: that both
  // seeds the cache updateBank patches and registers b1's revision (an update
  // against an unknown revision conflicts).
  async function loadBanks(over: Record<string, unknown> = {}): Promise<Bank[]> {
    mock().tables.mortgage_banks = [bankRow('b1', { revision: 1, ...over })]
    return store.listBanks()
  }

  it('writes all three missing conventions in ONE update, with source detected', async () => {
    const banks = await loadBanks()
    const written = await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [fitPeriod], ledger)

    expect(written).toHaveLength(1)
    expect(written[0].written).toEqual({ year_basis: 360, billing: 'month-end', charge_basis: 'days' })
    expect(written[0].fit).toMatchObject({ covered: 5, residual: 0, proven: true })
    // The returned bank is the POST-write row, so the caller can patch state.
    expect(written[0].bank).toMatchObject({ id: 'b1', year_basis: 360, charge_basis: 'days', billing: 'month-end' })

    const row = mock().tables.mortgage_banks[0]
    expect(row).toMatchObject({
      year_basis: 360, year_basis_source: 'detected',
      billing: 'month-end', billing_source: 'detected',
      charge_basis: 'days', charge_basis_source: 'detected',
    })
    // One bank update, not one per field: the row carries a single revision bump.
    expect(row.revision).toBe(2)
  })

  it('write-once: the second load writes nothing at all', async () => {
    const banks = await loadBanks()
    expect(await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [fitPeriod], ledger)).toHaveLength(1)
    const revisionAfterFirst = mock().tables.mortgage_banks[0].revision

    // A second page load re-reads the bank — now carrying stored conventions.
    const reloaded = await store.listBanks()
    expect(await store.autoFitBankProfiles(reloaded, [fitMortgage], [fitPart()], [fitPeriod], ledger)).toEqual([])
    expect(mock().tables.mortgage_banks[0].revision).toBe(revisionAfterFirst)
  })

  it('never overwrites a declared field, even when the fit disagrees with it', async () => {
    // The owner declared 365; the ledger proves 360. The declaration wins and
    // is not even part of the patch — only the two unstored fields are written.
    const banks = await loadBanks({ year_basis: 365, year_basis_source: 'declared' })
    const written = await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [fitPeriod], ledger)

    expect(written[0].written).toEqual({ billing: 'month-end', charge_basis: 'days' })
    expect(written[0].written).not.toHaveProperty('year_basis')
    const row = mock().tables.mortgage_banks[0]
    expect(row.year_basis).toBe(365)
    expect(row.year_basis_source).toBe('declared')
    expect(row.charge_basis).toBe('days')
  })

  it('treats an already-detected field as stored too — a detected value is never re-fitted', async () => {
    const banks = await loadBanks({ charge_basis: 'monthly', charge_basis_source: 'detected' })
    const written = await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [fitPeriod], ledger)

    expect(written[0].written).toEqual({ year_basis: 360, billing: 'month-end' })
    expect(mock().tables.mortgage_banks[0].charge_basis).toBe('monthly')
  })

  it('a failed write neither throws, nor reports a determined profile, nor corrupts the cloud row', async () => {
    const banks = await loadBanks()
    mock().control.failing.add('mortgage_banks')

    // No rejection reaches the page, and nothing is reported as written.
    expect(await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [fitPeriod], ledger)).toEqual([])
    // The cloud row is untouched — no partial profile, no bumped revision.
    expect(mock().tables.mortgage_banks[0]).toMatchObject({ id: 'b1', revision: 1 })
    expect(mock().tables.mortgage_banks[0].year_basis ?? null).toBeNull()
    expect(mock().tables.mortgage_banks[0].charge_basis ?? null).toBeNull()

    // The write rides the ordinary durable outbox, so it is retried on replay
    // rather than lost — the next load would write it anyway if it did not.
    mock().control.failing.delete('mortgage_banks')
    await sync.syncCoordinator.replay()
    expect(mock().tables.mortgage_banks[0].charge_basis_source).toBe('detected')
  })

  it('writes nothing for a bank whose parts are all archived', async () => {
    const banks = await loadBanks()
    const written = await store.autoFitBankProfiles(
      banks, [fitMortgage], [fitPart({ archived: true })], [fitPeriod], ledger,
    )
    expect(written).toEqual([])
    expect(mock().tables.mortgage_banks[0]).toMatchObject({ revision: 1 })
    expect(mock().tables.mortgage_banks[0].charge_basis ?? null).toBeNull()
  })

  it('writes nothing when the evidence is too thin to prove a profile', async () => {
    const banks = await loadBanks()
    // Two charges → one replayable interval; `proven` needs at least four.
    const written = await store.autoFitBankProfiles(
      banks, [fitMortgage], [fitPart()], [fitPeriod], ledger.slice(0, 2),
    )
    expect(written).toEqual([])
    expect(mock().tables.mortgage_banks[0]).toMatchObject({ revision: 1 })
  })

  it('writes nothing when no rate period covers the charges (fit returns null)', async () => {
    const banks = await loadBanks()
    const written = await store.autoFitBankProfiles(banks, [fitMortgage], [fitPart()], [], ledger)
    expect(written).toEqual([])
    expect(mock().tables.mortgage_banks[0]).toMatchObject({ revision: 1 })
    expect(mock().tables.mortgage_banks[0].year_basis ?? null).toBeNull()
  })
})

describe('store-specific: _row NOT-NULL fallbacks', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('addLoanPart: an omitted NOT-NULL column gets its default, not undefined', async () => {
    const record = { label: 'Bolån', start_balance: 100000, start_date: '2024-01-01' } as unknown as Omit<LoanPart, 'id' | 'created_at'>
    await store.addLoanPart(record)
    const row = mock().tables.mortgage_loan_parts[0]
    expect(row.loan_number).toBe('')
    expect(row.archived).toBe(false)
  })

  it('addPayment: an omitted paid_by defaults to joint', async () => {
    const record = { loan_part_id: 'p1', date: '2024-02-01', kind: 'payment', description: '', amount: 100, balance_after: null, source: '' } as unknown as Omit<Payment, 'id' | 'created_at'>
    await store.addPayment(record)
    expect(mock().tables.mortgage_payments[0].paid_by).toBe('joint')
  })
})

describe('import validation boundary', () => {
  it('rejects a malformed backup before mutating Supabase', async () => {
    await expect(store.importJSON(JSON.stringify({ version: 4, loan_parts: [{ id: 'bad', created_at: CREATED, label: 'x', loan_number: '', start_balance: Number.NaN }] }))).rejects.toThrow()
    expect(mock().tables.mortgage_loan_parts || []).toHaveLength(0)
  })
})

// ── Plan 109a ────────────────────────────────────────────────────────────────

describe('down payment agreement provenance (plan 109a)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  const downPayment = (over: Record<string, unknown> = {}) => ({
    loan_part_id: null, date: '2024-02-01', kind: 'down_payment' as const, description: 'Kontantinsats',
    amount: 250_000, balance_after: null, paid_by: 'a' as const, source: 'manual', is_insats: true, ...over,
  })

  it('addPayment attaches the ACTIVE agreement id to a new down payment', async () => {
    mock().tables.mortgages = [
      mortgageRow('m-old', { archived: true, end_date: '2023-12-31', start_date: '2020-01-01' }),
      mortgageRow('m-active', { start_date: '2024-01-01' }),
    ]
    const saved = await store.addPayment(downPayment() as Omit<Payment, 'id' | 'created_at'>)
    expect(saved.mortgage_id).toBe('m-active')
    expect(mock().tables.mortgage_payments[0]).toMatchObject({ id: saved.id, mortgage_id: 'm-active' })
    expect((cache().payments as Payment[])[0].mortgage_id).toBe('m-active')
  })

  it('addPayment respects an explicitly supplied mortgage_id', async () => {
    mock().tables.mortgages = [mortgageRow('m-active')]
    const saved = await store.addPayment(downPayment({ mortgage_id: 'm-chosen' }) as Omit<Payment, 'id' | 'created_at'>)
    expect(saved.mortgage_id).toBe('m-chosen')
    expect(mock().tables.mortgage_payments[0].mortgage_id).toBe('m-chosen')
  })

  it('zero agreements: down payment save rejects with a clear error and queues nothing', async () => {
    await expect(store.addPayment(downPayment() as Omit<Payment, 'id' | 'created_at'>))
      .rejects.toMatchObject({ category: 'validation', message: expect.stringContaining('bolåneavtal') })
    expect(mock().tables.mortgage_payments || []).toHaveLength(0)
    expect((cache().payments as unknown[] | undefined) ?? []).toHaveLength(0)
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
  })

  it('an archived-only agreement set is treated as zero active agreements', async () => {
    mock().tables.mortgages = [mortgageRow('m-old', { archived: true, end_date: '2023-12-31' })]
    await expect(store.addPayment(downPayment() as Omit<Payment, 'id' | 'created_at'>))
      .rejects.toMatchObject({ category: 'validation' })
    expect(mock().tables.mortgage_payments || []).toHaveLength(0)
  })

  it('a part-linked payment sends explicit-null provenance so the database derives it', async () => {
    const saved = await store.addPayment({
      loan_part_id: 'p1', date: '2024-02-01', kind: 'amortization', description: '', amount: 1000,
      balance_after: null, paid_by: 'joint', source: '', mortgage_id: 'stale-agreement',
    } as Omit<Payment, 'id' | 'created_at'>)
    const row = mock().tables.mortgage_payments.find((r) => r.id === saved.id)!
    expect(row).toHaveProperty('mortgage_id', null)
  })

  it('a legacy null-provenance down payment stays editable without inventing an assignment', async () => {
    mock().tables.mortgage_payments = [mortgagePayment('legacy-dp', null, { kind: 'down_payment', is_insats: true, amount: 100_000, mortgage_id: null, revision: 1 })]
    await store.listPayments()
    const updated = await store.updatePayment('legacy-dp', { amount: 120_000 })
    expect(updated?.amount).toBe(120_000)
    expect(mock().tables.mortgage_payments[0]).toMatchObject({ amount: 120_000, mortgage_id: null })
  })

  it('the mock enforces the trigger: a partless non-legacy down payment insert without mortgage_id fails', async () => {
    const { data, error } = await mock().supabase.rpc('sync_apply_rows', {
      p_operation_id: 'op-guard', p_resource: 'mortgage_payments',
      p_rows: [mortgagePayment('dp-1', null, { kind: 'down_payment' })],
      p_expected_revisions: { 'mortgage_payments:dp-1': null },
    }) as { data: unknown; error: { message?: string; code?: string } | null }
    expect(data).toBeNull()
    expect(error).toMatchObject({ code: '22023', message: 'down payment requires a mortgage agreement' })
  })
})

describe('bank change and revert (plan 109a)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  async function seedActiveAgreement() {
    mock().tables.mortgage_banks = [bankRow('b1'), bankRow('b2', { label: 'Nordea' })]
    mock().tables.mortgages = [mortgageRow('m1', { start_date: '2024-01-01' })]
    mock().tables.mortgage_loan_parts = [loanPart('p1', { mortgage_id: 'm1', revision: 1 })]
    // Register server revisions through the sync layer, like the app does.
    await Promise.all([store.listBanks(), store.listMortgages(), store.listLoanParts()])
  }

  const changeInput = () => ({
    old_mortgage_id: 'm1', bank_id: 'b2', label: 'Nordea bolån',
    parts: [{ label: 'Del 1', balance: 1_000_000, planned_amortization: 3000 }, { label: 'Del 2', balance: 500_000 }],
    effective_date: '2026-08-01',
  })

  it('success: archives the old agreement, creates the new one with clean origination anchors, patches cache and revisions', async () => {
    await seedActiveAgreement()
    const { mortgage, parts } = await store.changeMortgageBank(changeInput())

    const cloudOld = mock().tables.mortgages.find((row) => row.id === 'm1')!
    const cloudNew = mock().tables.mortgages.find((row) => row.id === mortgage.id)!
    expect(cloudOld).toMatchObject({ archived: true, end_date: '2026-08-01' })
    expect(cloudNew).toMatchObject({ bank_id: 'b2', label: 'Nordea bolån', start_date: '2026-08-01', archived: false, end_date: null })
    const newParts = mock().tables.mortgage_loan_parts.filter((row) => row.mortgage_id === mortgage.id)
    expect(newParts).toHaveLength(2)
    expect(newParts.find((row) => row.label === 'Del 1')).toMatchObject({
      loan_number: '', start_balance: 1_000_000, start_date: '2026-08-01',
      original_balance: 1_000_000, original_date: '2026-08-01',
      planned_amortization: 3000, planned_amortization_start: '2026-08-01', planned_amortization_end: null,
    })
    expect(parts.map((part) => part.id).sort()).toEqual(newParts.map((row) => String(row.id)).sort())
    // Old part is untouched — history stays with the old agreement.
    expect(mock().tables.mortgage_loan_parts.find((row) => row.id === 'p1')).toMatchObject({ mortgage_id: 'm1' })
    expect(cache()).toMatchObject({ mortgages: [{ id: 'm1', archived: true, end_date: '2026-08-01' }, { id: mortgage.id, archived: false }] })
    expect(sync.syncCoordinator.isDirty('mortgage-bank-change')).toBe(false)
    // Acknowledged revisions are recorded for later optimistic writes.
    expect(sync.syncCoordinator.getRevision(`mortgages:${mortgage.id}`)).toBe(1)
    expect(sync.syncCoordinator.getRevision('mortgages:m1')).toBe(2)
  })

  it('failure: keeps the optimistic state dirty, reads fall back to cache, replay applies exactly once', async () => {
    await seedActiveAgreement()
    mock().control.failing.add('sync_change_mortgage_bank')
    await expect(store.changeMortgageBank(changeInput())).rejects.toBeTruthy()

    // Cache/cloud disagreement: cloud still has the pre-change state…
    expect(mock().tables.mortgages).toHaveLength(1)
    // …but reads must serve the queued optimistic state, not overwrite it.
    expect(sync.syncCoordinator.isDirty('mortgage-bank-change')).toBe(true)
    const mortgages = await store.listMortgages()
    expect(mortgages).toHaveLength(2)
    expect(mortgages.find((row) => row.id === 'm1')).toMatchObject({ archived: true, end_date: '2026-08-01' })
    expect(await store.listLoanParts()).toHaveLength(3)

    mock().control.failing.delete('sync_change_mortgage_bank')
    await sync.syncCoordinator.replay()
    expect(sync.syncCoordinator.isDirty('mortgage-bank-change')).toBe(false)
    expect(mock().tables.mortgages).toHaveLength(2)
    expect(mock().tables.mortgage_loan_parts).toHaveLength(3)
  })

  it('lost response: the receipt makes the immediate retry a read — no duplicate agreements', async () => {
    await seedActiveAgreement()
    mock().control.lostResponseOnce.add('sync_change_mortgage_bank')
    const { mortgage } = await store.changeMortgageBank(changeInput())
    expect(mock().tables.mortgages.filter((row) => row.id === mortgage.id)).toHaveLength(1)
    expect(mock().tables.mortgages).toHaveLength(2)
    expect(mock().tables.mortgage_loan_parts).toHaveLength(3)
    expect(sync.syncCoordinator.isDirty('mortgage-bank-change')).toBe(false)
  })

  it('idempotent replay under a NEW operation id returns the created payload as success', async () => {
    await seedActiveAgreement()
    const rpcArgs = {
      p_old_mortgage_id: 'm1', p_expected_old_revision: 1,
      p_new_mortgage: { id: 'm-new', label: 'Nordea bolån', bank_id: 'b2' },
      p_new_parts: [{ id: 'p-new', label: 'Del 1', balance: 1_000_000 }],
      p_effective_date: '2026-08-01',
    }
    const first = await mock().supabase.rpc('sync_change_mortgage_bank', { p_operation_id: 'op-1', ...rpcArgs }) as { data: { status: string } }
    expect(first.data).toMatchObject({ status: 'applied' })
    const replay = await mock().supabase.rpc('sync_change_mortgage_bank', { p_operation_id: 'op-2', ...rpcArgs }) as { data: { status: string; mortgage: { id: string } }; error: unknown }
    expect(replay.error).toBeNull()
    expect(replay.data).toMatchObject({ status: 'applied', mortgage: { id: 'm-new' } })
    expect(mock().tables.mortgages.filter((row) => row.id === 'm-new')).toHaveLength(1)
    expect(mock().tables.mortgage_loan_parts.filter((row) => row.mortgage_id === 'm-new')).toHaveLength(1)
    // A replay whose payload does NOT match what was created is refused loudly.
    const mismatch = await mock().supabase.rpc('sync_change_mortgage_bank', { p_operation_id: 'op-3', ...rpcArgs, p_effective_date: '2026-09-01' }) as { error: { message?: string; code?: string } | null }
    expect(mismatch.error).toMatchObject({ code: '22023', message: 'bank change replay mismatch' })
  })

  it('conflict: no throw from the RPC, the operation keeps the current server revisions, keepConflict retries onto them', async () => {
    await seedActiveAgreement()
    // Another device bumped the agreement after our last read.
    mock().tables.mortgages[0].revision = 5
    await expect(store.changeMortgageBank(changeInput())).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables.mortgages[0]).toMatchObject({ archived: false }) // nothing applied
    const conflicts = sync.syncCoordinator.getConflicts()
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].conflictRevisions).toEqual({ 'mortgages:m1': 5 })

    await sync.syncCoordinator.keepConflict(conflicts[0].id)
    expect(sync.syncCoordinator.getConflicts()).toEqual([])
    expect(mock().tables.mortgages.find((row) => row.id === 'm1')).toMatchObject({ archived: true, end_date: '2026-08-01' })
    expect(mock().tables.mortgages).toHaveLength(2)
  })

  it('validation refusal (unknown bank) fails permanently with the SQL error category', async () => {
    await seedActiveAgreement()
    await expect(store.changeMortgageBank({ ...changeInput(), bank_id: 'not-a-bank' }))
      .rejects.toMatchObject({ category: 'validation' })
    expect(mock().tables.mortgages).toHaveLength(1)
    expect(sync.syncCoordinator.getOutbox()).toMatchObject([{ resource: 'mortgage-bank-change', state: 'failed' }])
  })

  it('revert: deletes the pristine new agreement, reactivates the predecessor, clears revisions', async () => {
    await seedActiveAgreement()
    const { mortgage } = await store.changeMortgageBank(changeInput())
    await store.revertMortgageBankChange(mortgage.id)

    expect(mock().tables.mortgages).toHaveLength(1)
    expect(mock().tables.mortgages[0]).toMatchObject({ id: 'm1', archived: false, end_date: null })
    expect(mock().tables.mortgage_loan_parts.map((row) => row.id)).toEqual(['p1'])
    expect(cache()).toMatchObject({ mortgages: [{ id: 'm1', archived: false, end_date: null }] })
    expect((cache().loan_parts as LoanPart[]).map((row) => row.id)).toEqual(['p1'])
    expect(sync.syncCoordinator.getRevision(`mortgages:${mortgage.id}`)).toBeNull()
    expect(sync.syncCoordinator.isDirty('mortgage-bank-change-revert')).toBe(false)
  })

  it('revert refuses once any transaction references the new agreement or its parts', async () => {
    await seedActiveAgreement()
    const { mortgage, parts } = await store.changeMortgageBank(changeInput())
    await store.addPayment({
      loan_part_id: parts[0].id, date: '2026-08-15', kind: 'amortization', description: '',
      amount: 3000, balance_after: null, paid_by: 'joint', source: '',
    })
    await expect(store.revertMortgageBankChange(mortgage.id)).rejects.toMatchObject({ category: 'validation' })
    // Nothing was deleted or reactivated — partial reverts are impossible.
    expect(mock().tables.mortgages).toHaveLength(2)
    expect(mock().tables.mortgages.find((row) => row.id === 'm1')).toMatchObject({ archived: true })
    expect(mock().tables.mortgage_loan_parts.filter((row) => row.mortgage_id === mortgage.id)).toHaveLength(2)
  })

  it('revert conflict: a stale revision map returns the current revisions without deleting anything', async () => {
    await seedActiveAgreement()
    const { mortgage } = await store.changeMortgageBank(changeInput())
    // Another device edited the new agreement after our last read.
    mock().tables.mortgages.find((row) => row.id === mortgage.id)!.revision = 9
    await expect(store.revertMortgageBankChange(mortgage.id)).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables.mortgages).toHaveLength(2)
    const conflicts = sync.syncCoordinator.getConflicts()
    expect(conflicts[0].conflictRevisions).toMatchObject({ [`mortgages:${mortgage.id}`]: 9 })
  })
})

describe('109a envelope compatibility and round-trips', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  it('an old v4 cache envelope without the 109a fields still loads', () => {
    mem.set(CACHE_KEY, JSON.stringify({
      version: 4,
      banks: [bankRow('b1')],
      mortgages: [{ id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false }],
      loan_parts: [loanPart('p1')],
      payments: [mortgagePayment('pay1', 'p1')],
      valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    const snapshot = store.cachedSnapshot()
    expect(snapshot.version).toBe(6)
    expect(snapshot.banks).toMatchObject([{ id: 'b1' }])
    expect(snapshot.mortgages).toMatchObject([{ id: 'm1' }])
    expect(snapshot.payments).toMatchObject([{ id: 'pay1' }])
  })

  it('the new fields survive cloud → cache → export', async () => {
    mock().tables.mortgage_banks = [bankRow('b1', { catalog_id: 'catalog-danske' })]
    mock().tables.mortgages = [
      mortgageRow('m-old', { archived: true, end_date: '2026-07-31', start_date: '2020-01-01' }),
      mortgageRow('m1', { start_date: '2026-08-01' }),
    ]
    mock().tables.mortgage_payments = [mortgagePayment('dp1', null, { kind: 'down_payment', is_insats: true, mortgage_id: 'm1' })]

    expect((await store.listBanks())[0].catalog_id).toBe('catalog-danske')
    expect((await store.listMortgages()).find((row) => row.id === 'm-old')?.end_date).toBe('2026-07-31')
    expect((await store.listPayments())[0].mortgage_id).toBe('m1')
    expect((cache().banks as Bank[])[0].catalog_id).toBe('catalog-danske')

    const backup = JSON.parse(await store.exportJSON()) as { banks: Bank[]; mortgages: Mortgage[]; payments: Payment[] }
    expect(backup.banks[0].catalog_id).toBe('catalog-danske')
    expect(backup.mortgages.find((row) => row.id === 'm-old')?.end_date).toBe('2026-07-31')
    expect(backup.payments[0].mortgage_id).toBe('m1')
  })

  it('imports a backup carrying the new fields and retains every historical row exactly once on rerun', async () => {
    const backup = JSON.stringify({
      version: 6,
      banks: [bankRow('b1', { catalog_id: 'catalog-danske', year_basis: null, year_basis_source: null, billing: null, billing_source: null })],
      mortgages: [
        mortgageRow('m-old', { archived: true, end_date: '2026-07-31', start_date: '2020-01-01', revision: undefined }),
        mortgageRow('m1', { start_date: '2026-08-01', revision: undefined }),
      ],
      loan_parts: [loanPart('p1', { mortgage_id: 'm1' })],
      payments: [
        mortgagePayment('pay1', 'p1', { kind: 'amortization', amount: 1000 }),
        mortgagePayment('dp1', null, { kind: 'down_payment', is_insats: true, amount: 100_000, mortgage_id: 'm1' }),
      ],
      valuations: [], rate_periods: [], contributions: [], settings: {},
    })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ loan_parts: 1, payments: 2 })
    expect(mock().tables.mortgage_banks[0]).toMatchObject({ catalog_id: 'catalog-danske' })
    expect(mock().tables.mortgages.find((row) => row.id === 'm-old')).toMatchObject({ archived: true, end_date: '2026-07-31' })
    expect(mock().tables.mortgage_payments.find((row) => row.id === 'dp1')).toMatchObject({ mortgage_id: 'm1' })
    // Part-linked provenance is re-derived by the database, never client-asserted.
    expect(mock().tables.mortgage_payments.find((row) => row.id === 'pay1')).toHaveProperty('mortgage_id', null)

    // Re-running the same import adds nothing and duplicates nothing.
    await expect(store.importJSON(backup)).resolves.toMatchObject({ loan_parts: 0, payments: 0 })
    expect(mock().tables.mortgages).toHaveLength(2)
    expect(mock().tables.mortgage_payments).toHaveLength(2)
    expect(mock().tables.mortgage_loan_parts).toHaveLength(1)
  })

  it('imports an OLD backup without the new fields (defensive nullable migration)', async () => {
    const backup = JSON.stringify({
      version: 5,
      banks: [{ id: 'b1', created_at: CREATED, label: 'Danske' }],
      mortgages: [{ id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false }],
      loan_parts: [loanPart('p1', { mortgage_id: 'm1' })],
      payments: [mortgagePayment('pay1', 'p1', { kind: 'interest', amount: 900 })],
      valuations: [], rate_periods: [], contributions: [], settings: {},
    })
    await expect(store.importJSON(backup)).resolves.toMatchObject({ loan_parts: 1, payments: 1 })
    expect(mock().tables.mortgages).toHaveLength(1)
    expect(mock().tables.mortgage_payments).toHaveLength(1)
  })
})

// ── Plan 202 ─────────────────────────────────────────────────────────────────

describe('income surcharge answer (plan 202)', () => {
  beforeEach(() => { mem.set(IMPORT_FLAG, '1') })

  const cloudAgreement = () => mock().tables.mortgages.find((row) => row.id === 'm1')!
  const cachedAgreement = () => (cache().mortgages as Mortgage[]).find((row) => row.id === 'm1')!

  async function loadAgreement(over: Record<string, unknown> = {}) {
    mock().tables.mortgage_banks = [bankRow('b1')]
    mock().tables.mortgages = [mortgageRow('m1', { income_surcharge: null, ...over })]
    await Promise.all([store.listBanks(), store.listMortgages()])
  }

  it('success: each answer reaches the cloud and the cache, and can be set back to not answered', async () => {
    await loadAgreement()
    for (const income_surcharge of [true, false, null]) {
      const saved = await store.updateMortgage('m1', { income_surcharge })
      expect(saved?.income_surcharge).toBe(income_surcharge)
      expect(cloudAgreement()).toHaveProperty('income_surcharge', income_surcharge)
      expect(cachedAgreement()).toHaveProperty('income_surcharge', income_surcharge)
      expect((await store.listMortgages())[0].income_surcharge).toBe(income_surcharge)
    }
  })

  it('failure: the save rejects, the cloud keeps the old answer, and a retry applies the new one', async () => {
    await loadAgreement({ income_surcharge: true })
    mock().control.failing.add('mortgages')
    await expect(store.updateMortgage('m1', { income_surcharge: false })).rejects.toBeTruthy()
    expect(cloudAgreement().income_surcharge).toBe(true)
    expect(sync.syncCoordinator.isDirty('mortgages')).toBe(true)
    expect(cachedAgreement().income_surcharge).toBe(false)

    mock().control.failing.delete('mortgages')
    await sync.syncCoordinator.replay()
    expect(cloudAgreement().income_surcharge).toBe(false)
    expect(sync.syncCoordinator.isDirty('mortgages')).toBe(false)
  })

  it('a stale label edit conflicts instead of overwriting the answer the partner gave', async () => {
    await loadAgreement()
    Object.assign(cloudAgreement(), { income_surcharge: true, revision: 2 })

    await expect(store.updateMortgage('m1', { label: 'Nytt namn' })).rejects.toMatchObject({ category: 'conflict' })
    expect(cloudAgreement()).toMatchObject({ label: 'Bolån', income_surcharge: true, revision: 2 })

    const [conflict] = sync.syncCoordinator.getConflicts()
    sync.syncCoordinator.reloadConflict(conflict.id)
    expect((await store.listMortgages())[0]).toMatchObject({ label: 'Bolån', income_surcharge: true })
  })

  it('a cache written before this change cannot erase the answer when the revision matches', async () => {
    // The old client read the row AFTER the partner answered: it recorded the
    // current revision but dropped the key it did not know. The revision check
    // therefore passes, so the payload itself must not claim "not answered".
    mock().tables.mortgage_banks = [bankRow('b1')]
    mock().tables.mortgages = [mortgageRow('m1', { income_surcharge: true, revision: 3 })]
    const { revision: _revision, ...oldRow } = mortgageRow('m1')
    mem.set(CACHE_KEY, JSON.stringify({
      version: 6, banks: [bankRow('b1')], mortgages: [oldRow],
      loan_parts: [], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    sync.syncCoordinator.recordRevisions({ 'mortgages:m1': 3 })

    // An unrelated write rewrites the whole cache; the key must stay absent.
    await store.addValuation({ date: '2026-01-01', value: 6_500_000, note: '' })
    expect(cachedAgreement()).not.toHaveProperty('income_surcharge')

    await store.updateMortgage('m1', { label: 'Nytt namn' })
    expect(cloudAgreement()).toMatchObject({ label: 'Nytt namn', income_surcharge: true, revision: 4 })

    // The next read brings the real value, and later edits carry it along.
    expect((await store.listMortgages())[0].income_surcharge).toBe(true)
    await store.updateMortgage('m1', { label: 'Tredje namnet' })
    expect(cloudAgreement()).toMatchObject({ label: 'Tredje namnet', income_surcharge: true })
  })

  it('an explicit "not answered" is still sent from a cache that never held the key', async () => {
    mock().tables.mortgage_banks = [bankRow('b1')]
    mock().tables.mortgages = [mortgageRow('m1')]
    await Promise.all([store.listBanks(), store.listMortgages()])
    Object.assign(cloudAgreement(), { income_surcharge: true })
    await store.updateMortgage('m1', { income_surcharge: null })
    expect(cloudAgreement()).toHaveProperty('income_surcharge', null)
  })

  it('export then import keeps true, false and not answered apart', async () => {
    mock().tables.mortgage_banks = [bankRow('b1')]
    mock().tables.mortgages = [
      mortgageRow('m-applies', { archived: true, end_date: '2024-12-31', income_surcharge: true }),
      mortgageRow('m-removed', { archived: true, end_date: '2025-12-31', income_surcharge: false }),
      mortgageRow('m-open', { income_surcharge: null }),
    ]
    await Promise.all([store.listBanks(), store.listMortgages()])
    const backup = await store.exportJSON()

    mock().tables.mortgage_banks = []
    mock().tables.mortgages = []
    await store.importJSON(backup)
    const answers = Object.fromEntries((await store.listMortgages()).map((row) => [row.id, row.income_surcharge]))
    expect(answers).toEqual({ 'm-applies': true, 'm-removed': false, 'm-open': null })
  })

  it('a backup from before this change imports as not answered', async () => {
    const rpc = vi.spyOn(mock().supabase, 'rpc')
    await store.importJSON(JSON.stringify({
      version: 6, banks: [bankRow('b1')], mortgages: [mortgageRow('m1', { revision: undefined })],
      loan_parts: [], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {},
    }))
    // Nothing is claimed about the answer; the database stores null for it.
    const sent = rpc.mock.calls.map(([, args]) => args as { p_resource?: string; p_rows?: Record<string, unknown>[] })
      .find((args) => args.p_resource === 'mortgages')
    rpc.mockRestore()
    expect(sent?.p_rows?.[0]).toMatchObject({ id: 'm1' })
    expect(sent?.p_rows?.[0]).not.toHaveProperty('income_surcharge')
    expect((await store.listMortgages())[0]).toHaveProperty('income_surcharge', null)
  })

  it('a bank change starts the new agreement unanswered and keeps the old answer', async () => {
    await loadAgreement({ income_surcharge: true })
    mock().tables.mortgage_banks.push(bankRow('b2', { label: 'Nordea' }))
    const { mortgage } = await store.changeMortgageBank({
      old_mortgage_id: 'm1', bank_id: 'b2', label: 'Nytt bolån', parts: [{ label: 'Del 1', balance: 1_000_000 }], effective_date: '2026-08-01',
    })
    expect(cachedAgreement()).toMatchObject({ archived: true, income_surcharge: true })
    const rows = await store.listMortgages()
    expect(rows.find((row) => row.id === 'm1')?.income_surcharge).toBe(true)
    expect(rows.find((row) => row.id === mortgage.id)?.income_surcharge).toBeNull()
  })
})

describe('reading the lists from the cloud (plan 204)', () => {
  const FROM_CLOUD = errorsFor('sv').warnings.mortgage('cloud')
  const SETTINGS = 'tool_state:bolanekoll-settings'
  /** Table, its part of the local copy, and the list function. */
  const LISTS = [
    ['mortgage_banks', 'banks', () => store.listBanks()],
    ['mortgages', 'mortgages', () => store.listMortgages()],
    ['mortgage_loan_parts', 'loan_parts', () => store.listLoanParts()],
    ['mortgage_rate_periods', 'rate_periods', () => store.listRatePeriods()],
    ['mortgage_payments', 'payments', () => store.listPayments()],
    ['mortgage_valuations', 'valuations', () => store.listValuations()],
  ] as const
  type Listed = { id: string }[]
  const GROUP = LISTS.filter(([, slice]) => slice !== 'valuations').map(([table]) => table)
  /** The tables that are read, stored and reported together with this one. */
  const together = (table: string): string[] => ((GROUP as string[]).includes(table) ? GROUP : [table]).slice().sort()

  /** Every request, in order. */
  let asked: string[]
  let failedReads: () => ReadonlySet<string>
  beforeEach(async () => {
    mem.set(IMPORT_FLAG, '1')
    failedReads = (await import('./read-status')).failedReads
    asked = []
    mock().control.inTransit = (table) => { asked.push(table) }
  })

  const ids = (rows: unknown) => (rows as Listed).map((row) => row.id)
  const disk = () => [mem.get(CACHE_KEY), mem.get(`${PREFIX}revisions`)]
  const revision = (table: string, id: string) => sync.syncCoordinator.getRevision(`${table}:${id}`)
  /** What the page asks for when it opens, in its order. */
  const openPage = async () => {
    const [loan_parts, payments, valuations, rate_periods, contributions, settings, banks, mortgages] = await Promise.all([
      store.listLoanParts(), store.listPayments(), store.listValuations(), store.listRatePeriods(),
      store.listContributions(), store.getSettings(), store.listBanks(), store.listMortgages(),
    ])
    return { loan_parts, payments, valuations, rate_periods, contributions, settings, banks, mortgages }
  }
  const envelope = (over: Record<string, unknown> = {}) => JSON.stringify({
    version: 6, banks: [], mortgages: [], loan_parts: [], payments: [], valuations: [], rate_periods: [], contributions: [], settings: {}, ...over,
  })
  const valuationRow = (id: string, over: Record<string, unknown> = {}) =>
    ({ id, created_at: CREATED, date: '2026-07-01', value: 5_000_000, note: '', is_purchase: false, ...over })

  /**
   * `count` rows per list. Row n refers to row n of the list above it, so each
   * list needs every row of the others. Returns the ids in the order on screen.
   */
  const seed = (count: number, revisions = 1) => {
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString().replace('.000Z', '+00:00')
    const day = (n: number) => new Date(Date.UTC(2020, 0, 1 + n)).toISOString().slice(0, 10)
    const id = (prefix: string, n: number) => `${prefix}-${String((n * 7919) % 100_000).padStart(5, '0')}` // ids in another order than the times
    const rows = (make: (n: number) => Record<string, unknown>) =>
      Array.from({ length: count }, (_, n) => ({ ...make(n), created_at: at(n), revision: revisions }))
    const { tables } = mock()
    tables.mortgage_banks = rows((n) => bankRow(id('b', n)))
    tables.mortgages = rows((n) => mortgageRow(id('m', n), { bank_id: id('b', n), archived: n > 0, end_date: n > 0 ? '2026-01-01' : null }))
    tables.mortgage_loan_parts = rows((n) => loanPart(id('p', n), { mortgage_id: id('m', n) }))
    tables.mortgage_rate_periods = rows((n) => ratePeriod(id('r', n), id('p', n), { start_date: day(n), rate: 3 }))
    // Three rows a day: the date decides, and then the time.
    tables.mortgage_payments = rows((n) => mortgagePayment(id('pay', n), id('p', n), { date: day(Math.floor(n / 3)), amount: n + 1 }))
    tables.mortgage_valuations = rows((n) => valuationRow(id('v', n), { date: day(Math.floor(n / 3)), value: n + 1 }))
    const oldestFirst = (table: string) => ids(tables[table])
    const newestFirst = (table: string) => ids(tables[table]).reverse()
    return {
      banks: oldestFirst('mortgage_banks'), mortgages: oldestFirst('mortgages'), loan_parts: oldestFirst('mortgage_loan_parts'),
      rate_periods: newestFirst('mortgage_rate_periods'), payments: newestFirst('mortgage_payments'), valuations: newestFirst('mortgage_valuations'),
    }
  }
  const idsOf = (lists: object) => Object.fromEntries(LISTS.map(([, slice]) => [slice, ids((lists as Record<string, unknown>)[slice])]))

  it('returns, saves and backs up all 1001 rows of every list, though the server cuts a list at 1000', async () => {
    const expected = seed(1001)
    const page = await openPage()
    expect(idsOf(page)).toEqual(expected)
    expect(idsOf(cache())).toEqual(expected)
    expect(idsOf(store.cachedSnapshot())).toEqual(expected)
    expect(await store.loadMortgageSyncSnapshot()).toEqual({ parts: page.loan_parts, periods: page.rate_periods, payments: page.payments })
    expect(await store.loadMortgageBalanceSnapshot()).toEqual({ mortgages: page.mortgages, parts: page.loan_parts, payments: page.payments })
    expect(await store.loadActiveMortgageCostSnapshot())
      .toEqual({ mortgages: page.mortgages, parts: page.loan_parts, periods: page.rate_periods, payments: page.payments })

    mem.delete(CACHE_KEY)
    const backup = JSON.parse(await store.exportJSON())
    expect(idsOf(backup)).toEqual(expected)
    // A backup in which one list lacks what another refers to can't be restored.
    const { parseMortgageEnvelope } = await import('./persistence-schema')
    expect(parseMortgageEnvelope(backup).ok).toBe(true)
    expect(warnings()).toEqual([])
    expect(failedReads().size).toBe(0)
  })

  it('opening the page asks once for each list and once for the deletion list', async () => {
    seed(3)
    await openPage()
    // tool_state holds both the deletion list and the settings.
    expect(asked.slice().sort()).toEqual([...LISTS.map(([table]) => table), 'tool_state', 'tool_state'].sort())
    await openPage()
    expect(asked).toHaveLength(16) // shared while on their way, never afterwards
  })

  describe.each(LISTS)('%s', (table, slice, list) => {
    it.each([
      ['the only page', 3, 1], ['the second page', 1001, 2],
    ])('leaves the local copy as it was, and says so, when %s fails', async (_name, count, page) => {
      seed(2)
      const before = await openPage()
      const saved = disk()
      seed(count, 2)
      let pages = 0
      const failOn = (next: number) => { if (next === page) mock().control.failing.add(table) }
      mock().control.inTransit = (name) => { if (name === table) failOn(++pages + 1) }
      failOn(1)
      expect(await list()).toEqual(before[slice])
      expect(pages).toBe(page)
      expect(disk()).toEqual(saved)
      expect([...failedReads()].sort()).toEqual(together(table))

      mock().control.inTransit = null
      mock().control.failing.clear()
      expect(await list()).toHaveLength(count)
      expect(failedReads().size).toBe(0)
    })

    it('when it fails, the lists that belong with it show the same local copy', async () => {
      seed(2)
      const before = await openPage()
      const saved = JSON.parse(mem.get(CACHE_KEY)!)
      seed(4, 2)
      mock().control.failing.add(table)
      const after = await openPage()
      for (const [name, part] of LISTS) {
        const kept = together(table).includes(name)
        expect(after[part], part).toHaveLength(kept ? 2 : 4)
        if (!kept) continue
        expect(after[part]).toEqual(before[part])
        expect(cache()[part]).toEqual(saved[part])
        expect(revision(name, before[part][0].id)).toBe(1)
      }
      expect([...failedReads()].sort()).toEqual(together(table))
      expect(warnings()).toEqual([])
    })

    it('on a device without a local copy, a failed read is empty and reported, never stored', async () => {
      seed(2)
      mock().control.failing.add(table)
      expect(await list()).toEqual([])
      expect(mem.get(CACHE_KEY)).toBeUndefined()
      expect(failedReads().has(table)).toBe(true)
    })

    it('shows rows that can\'t be stored on a full device, and keeps the old copy with its old revisions', async () => {
      seed(1)
      await openPage()
      const saved = disk()
      const [row] = mock().tables[table]
      Object.assign(row, { revision: 2, created_at: '2026-02-02T10:00:00+00:00' })
      full = (key) => key === CACHE_KEY
      expect(await list()).toMatchObject([{ id: row.id, created_at: '2026-02-02T10:00:00+00:00' }])
      expect(disk()).toEqual(saved)
      expect(revision(table, String(row.id))).toBe(1)
      expect(failedReads().size).toBe(0)
    })

    it('uses nothing of a list in which every row is unreadable', async () => {
      seed(2)
      const before = await openPage()
      const saved = disk()
      seed(2, 2)
      for (const row of mock().tables[table]) row.created_at = 'not a time'
      expect(await list()).toEqual(before[slice])
      expect(disk()).toEqual(saved)
      expect(warnings()).toEqual([FROM_CLOUD])
      expect([...failedReads()].sort()).toEqual(together(table))
    })

    it('leaves out a row that can\'t be read, and says so', async () => {
      const expected = seed(3)
      const bad = mock().tables[table].find((row) => row.id === expected[slice][2])!
      bad.created_at = 'not a time'
      expect(ids(await list())).toEqual(expected[slice].slice(0, 2))
      expect(ids(cache()[slice])).toEqual(expected[slice].slice(0, 2))
      expect(warnings()).toEqual([FROM_CLOUD])
      expect(failedReads().size).toBe(0)
    })

    it('leaves out deleted rows, from the cloud and from the local copy', async () => {
      const expected = seed(3)
      const [gone, ...left] = expected[slice]
      mock().tables.tool_state = [{ tool: 'sync-tombstones-v1', data: { version: 1, resources: { [table]: { [gone]: '2026-12-01' } } } }]
      expect(ids(await list())).toEqual(left)
      expect(ids(cache()[slice])).toEqual(left)
      mem.set(CACHE_KEY, envelope(Object.fromEntries(LISTS.map(([name, part]) => [part, mock().tables[name]]))))
      expect(ids(store.cachedSnapshot()[slice])).not.toContain(gone)
      mock().control.failing.add(table)
      expect(ids(await list())).toEqual(left)
    })

    it('shows the local copy, and asks for nothing, while it has unsaved changes', async () => {
      seed(2)
      const before = await openPage()
      mock().control.failing.add(table)
      await expect(sync.syncCoordinator.mutate({
        resource: table, operation: 'upsert', payload: { rows: [{ id: 'x9' }] }, entityIds: ['x9'],
      })).rejects.toBeTruthy()
      mock().control.failing.clear()
      seed(4, 2)
      asked = []
      expect(await list()).toEqual(before[slice])
      expect(asked).toEqual([])
      expect(failedReads().size).toBe(0)
    })

    it('stores and reports nothing when another household was chosen meanwhile', async () => {
      seed(2)
      const before = await openPage()
      const saved = mem.get(CACHE_KEY)
      seed(4)
      mock().control.failing.add(table)
      mock().control.inTransit = () => sync.activateSyncIdentity({ userId: 'test-user', householdId: 'house-b' })
      expect(await list()).toEqual(before[slice])
      expect(mem.get(CACHE_KEY)).toBe(saved)
      expect([...mem.keys()].filter((key) => key.includes('house-b'))).toEqual([])
      expect(failedReads().size).toBe(0)
    })
  })

  // The lists refer to each other. Whichever is last, nobody may see a payment
  // without its loan part: the reader drops it and warns.
  describe.each(GROUP)('when %s arrive last', (last) => {
    it.each([['an empty', false], ['an older', true]])('%s local copy never holds half of the new lists', async (_name, older) => {
      if (older) { seed(2); await openPage() }
      const before = store.cachedSnapshot()
      const expected = seed(3, 2)
      let arrive!: () => void
      const held = new Promise<void>((resolve) => { arrive = resolve })
      let pending = 0
      mock().control.inTransit = (table) => {
        if (table === last) return held
        pending += 1
      }
      const reading = openPage()
      await vi.waitFor(() => { expect(pending).toBe(LISTS.length - 1 + 2) })
      await new Promise((resolve) => { setTimeout(resolve) })
      const meanwhile = store.cachedSnapshot() // as when another page opens now
      for (const [name, slice] of LISTS) if (name !== 'mortgage_valuations') expect(meanwhile[slice]).toEqual(before[slice])
      arrive()
      const page = await reading
      expect(idsOf(page)).toEqual(expected)
      expect(idsOf(store.cachedSnapshot())).toEqual(expected)
      expect(warnings()).toEqual([])
    })
  })

  it('Hushållsbudget, opened first on a device, leaves a local copy that the other pages can read', async () => {
    const expected = seed(2)
    await store.loadMortgageSyncSnapshot()
    const { valuations: _notRead, ...group } = expected
    expect(idsOf(store.cachedSnapshot())).toEqual({ ...group, valuations: [] })
    expect(warnings()).toEqual([])
  })

  describe('a snapshot for another tool', () => {
    const snapshots = [
      ['Hushållsbudget', () => store.loadMortgageSyncSnapshot()],
      ['the balance in Bostadskalkyl', () => store.loadMortgageBalanceSnapshot()],
      ['the cost in Bostadskalkyl', () => store.loadActiveMortgageCostSnapshot()],
    ] as const

    it.each(snapshots)('%s: a failed second page is reported and is no snapshot', async (_name, load) => {
      seed(1)
      await openPage()
      const saved = disk()
      seed(1001, 2)
      mock().control.inTransit = (table) => { if (table === 'mortgage_payments') mock().control.failing.add(table) }
      expect(await load()).toBeNull()
      expect(disk()).toEqual(saved)
      expect([...failedReads()].sort()).toEqual(together('mortgage_payments'))
    })

    it.each(snapshots)('%s: a payment saved while the answer is on its way is included', async (_name, load) => {
      seed(1)
      await openPage()
      let done = false
      mock().control.inTransit = async (table) => {
        if (table !== 'mortgage_payments' || done) return
        done = true
        await store.addPayment({ ...mortgagePayment('new', String(mock().tables.mortgage_loan_parts[0].id)), date: '2026-08-01' } as Payment)
      }
      const snapshot = await load()
      expect(snapshot!.payments.map((row) => row.id)).toEqual(['new', 'pay-00000'])
      expect(sync.syncCoordinator.getOutbox()).toEqual([])
    })
  })

  describe('a change on this device while the answers are on their way', () => {
    beforeEach(async () => {
      const { tables } = mock()
      tables.mortgage_banks = [bankRow('b1', { revision: 1 }), bankRow('b2', { label: 'Nordea', revision: 1 })]
      tables.mortgages = [mortgageRow('m1')]
      tables.mortgage_loan_parts = [loanPart('p1', { mortgage_id: 'm1', revision: 1 }), loanPart('p2', { mortgage_id: 'm1', revision: 1 })]
      tables.mortgage_rate_periods = [ratePeriod('r1', 'p1', { rate: 3, revision: 1 }), ratePeriod('r2', 'p2', { rate: 3, revision: 1 })]
      tables.mortgage_payments = [mortgagePayment('pay1', 'p1', { amount: 100, revision: 1 }), mortgagePayment('pay2', 'p2', { amount: 200, revision: 1 })]
      tables.mortgage_valuations = [valuationRow('v1', { revision: 1 })]
      mock().control.rpcHandlers.sync_delete_mortgage_loan_part = (args) => {
        const { p_loan_part_id: id, p_expected_revisions } = args as { p_loan_part_id: string; p_expected_revisions: object }
        tables.mortgage_loan_parts = tables.mortgage_loan_parts.filter((row) => row.id !== id)
        for (const child of ['mortgage_payments', 'mortgage_rate_periods']) tables[child] = tables[child].filter((row) => row.loan_part_id !== id)
        return { status: 'applied', revisions: Object.fromEntries(Object.keys(p_expected_revisions).map((key) => [key, null])) }
      }
      await openPage()
    })

    /** Fixes every answer, runs `change`, and only then lets the answers arrive. */
    function meanwhile(change: () => Promise<unknown>) {
      const waiting = new Set<string>(LISTS.map(([table]) => table))
      let arrive!: (after: Promise<void>) => void
      const arrived = new Promise<void>((resolve) => { arrive = resolve })
      mock().control.inTransit = (table) => {
        if (!waiting.delete(table)) return
        if (!waiting.size) arrive(change().then(() => {}))
        return arrived
      }
    }
    const changeBank = () => store.changeMortgageBank({
      old_mortgage_id: 'm1', bank_id: 'b2', label: 'Nordea', parts: [{ label: 'Del 1', balance: 400_000 }], effective_date: '2026-08-01',
    })
    const changes: [string, string, () => Promise<unknown>][] = [
      ['an edited payment', 'mortgage_payments', () => store.updatePayment('pay1', { amount: 150 })],
      ['a new payment', 'mortgage_payments', () => store.addPayment({ ...mortgagePayment('new', 'p1'), date: '2026-08-01' } as Payment)],
      ['a deleted payment', 'mortgage_payments', () => store.removePayment('pay1')],
      ['an edited loan part', 'mortgage_loan_parts', () => store.updateLoanPart('p1', { label: 'Ny' })],
      ['a loan part deleted with its history', 'sync_delete_mortgage_loan_part', () => store.removeLoanPart('p1')],
      ['an edited rate period', 'mortgage_rate_periods', () => store.updateRatePeriod('r1', { rate: 4 })],
      ['an edited agreement', 'mortgages', () => store.updateMortgage('m1', { label: 'Ny' })],
      ['an edited bank', 'mortgage_banks', () => store.updateBank('b1', { year_basis: 360, year_basis_source: 'declared' })],
      ['a bank change', 'sync_change_mortgage_bank', changeBank],
      ['an edited valuation', 'mortgage_valuations', () => store.updateValuation('v1', { value: 6_000_000 })],
    ]

    it.each(changes)('%s that is saved by then is not overwritten', async (_name, _request, change) => {
      const before = store.cachedSnapshot()
      let after = before
      meanwhile(async () => { await change(); after = store.cachedSnapshot() })
      const page = await openPage()
      expect(sync.syncCoordinator.getOutbox()).toEqual([])
      expect(after).not.toEqual(before)
      for (const [, slice] of LISTS) expect(page[slice], slice).toEqual(after[slice])
      expect(store.cachedSnapshot()).toEqual(after)
      expect(warnings()).toEqual([])
      expect(failedReads().size).toBe(0)

      // Only the overtaken read. The next one is the cloud's, and agrees.
      asked = []
      mock().control.inTransit = (table) => { asked.push(table) }
      expect(idsOf(await openPage())).toEqual(idsOf(after))
      expect(asked).toContain('mortgage_payments')
    })

    it.each(changes)('%s that is still unsaved by then is not overwritten', async (_name, request, change) => {
      let after = store.cachedSnapshot()
      meanwhile(async () => {
        mock().control.failing.add(request)
        await expect(change()).rejects.toBeTruthy()
        after = store.cachedSnapshot()
      })
      const page = await openPage()
      expect(sync.syncCoordinator.getOutbox()).toHaveLength(1)
      for (const [, slice] of LISTS) expect(page[slice], slice).toEqual(after[slice])
      expect(store.cachedSnapshot()).toEqual(after)
    })

    it('an undone bank change is not overwritten either', async () => {
      const { mortgage } = await changeBank()
      await openPage()
      let after = store.cachedSnapshot()
      meanwhile(async () => { await store.revertMortgageBankChange(mortgage.id); after = store.cachedSnapshot() })
      const page = await openPage()
      expect(ids(page.mortgages)).toEqual(['m1'])
      expect(page.mortgages[0].archived).toBe(false)
      for (const [, slice] of LISTS) expect(page[slice], slice).toEqual(after[slice])
    })

    it('leaves the known revisions right: the next edit is no conflict', async () => {
      meanwhile(() => store.updatePayment('pay1', { amount: 150 }))
      await openPage()
      await store.updatePayment('pay1', { amount: 175 })
      expect(mock().tables.mortgage_payments[0]).toMatchObject({ amount: 175, revision: 3 })
    })

    it('a list asked for after the change does not join the older request', async () => {
      let arrive!: () => void
      const held = new Promise<void>((resolve) => { arrive = resolve })
      let hold = true
      asked = []
      mock().control.inTransit = (table) => {
        if (!table.startsWith('mortgage')) return
        asked.push(table)
        return hold ? held : undefined
      }
      const first = store.listPayments()
      await vi.waitFor(() => { expect(asked).toHaveLength(GROUP.length) })
      hold = false
      await store.updatePayment('pay1', { amount: 150 })
      const second = await store.listPayments()
      expect(second.find((row) => row.id === 'pay1')?.amount).toBe(150)
      arrive()
      expect((await first).find((row) => row.id === 'pay1')?.amount).toBe(150)
    })
  })

  it('never saves an old local copy over the partner\'s edit after a read that could not be used', async () => {
    mock().tables.mortgage_payments = [mortgagePayment('pay1', null, { amount: 100, revision: 1 })]
    await store.listPayments()
    Object.assign(mock().tables.mortgage_payments[0], { amount: 900, date: 'soon', revision: 2 })
    expect(await store.listPayments()).toMatchObject([{ amount: 100 }])
    await expect(store.updatePayment('pay1', { description: 'avi' })).rejects.toMatchObject({ category: 'conflict' })
    expect(mock().tables.mortgage_payments).toMatchObject([{ amount: 900, revision: 2 }])
  })

  it('keeps every order that the server or the list had, however a time is written', async () => {
    const newestFirst: [string, string][] = [
      ['e', '2026-07-15T12:00:01+02:00'],
      ['b', '2026-07-15T10:00:00.123457+00:00'],
      ['f', '2026-07-15T10:00:00.123456+00:00'],
      ['a', '2026-07-15T10:00:00.123Z'],
      ['d', '2026-07-15T10:00:00.12+00:00'],
      ['h', '2026-07-15T10:00:00+00:00'],
      ['g', '2026-07-15T10:00:00.000Z'], // the same time as h, so by id
    ]
    const oldestFirst = newestFirst.map(([id]) => id).reverse()
    for (const order of [newestFirst, newestFirst.slice().reverse()]) {
      const { tables } = mock()
      tables.mortgage_banks = order.map(([id, created_at]) => bankRow(id, { created_at }))
      tables.mortgages = order.map(([id, created_at]) => mortgageRow(id, { created_at, bank_id: null }))
      tables.mortgage_loan_parts = order.map(([id, created_at]) => loanPart(id, { created_at }))
      // By date, newest first; the same date by when it was added; the rest by id.
      const dated = [
        { id: '4', date: '2026-07-02', created_at: '2026-01-01T10:00:00.000Z' },
        { id: '3', date: '2026-07-01', created_at: '2026-01-03T10:00:00.000Z' },
        { id: '1', date: '2026-07-01', created_at: '2026-01-02T10:00:00.000Z' },
        { id: '2', date: '2026-07-01', created_at: '2026-01-02T10:00:00.000Z' },
        { id: '5', date: '', created_at: '2026-01-05T10:00:00.000Z' },
      ]
      const shuffled = order === newestFirst ? dated : dated.slice().reverse()
      tables.mortgage_payments = shuffled.map(({ id, ...over }) => mortgagePayment(id, null, over))
      tables.mortgage_valuations = shuffled.map(({ id, ...over }) => valuationRow(id, over))
      tables.mortgage_rate_periods = shuffled.map(({ id, date, created_at }) => ratePeriod(id, null, { start_date: date, created_at }))
      const expected = {
        banks: oldestFirst, mortgages: oldestFirst, loan_parts: oldestFirst,
        payments: ['4', '3', '1', '2', '5'], valuations: ['4', '3', '1', '2', '5'],
        rate_periods: ['4', '1', '2', '3', '5'], // only the start date counts
      }
      mem.delete(CACHE_KEY)
      expect(idsOf(await openPage())).toEqual(expected)
      expect(idsOf(store.cachedSnapshot())).toEqual(expected)
    }
  })

  describe('what a write leaves in the local copy', () => {
    // The mortgage of p1 is missing, so a read leaves out p1 and all that
    // belongs to it. A write must not make that permanent.
    const half = () => ({
      banks: [], mortgages: [], loan_parts: [loanPart('p1', { mortgage_id: 'm1' })],
      payments: [mortgagePayment('pay1', 'p1')], rate_periods: [ratePeriod('r1', 'p1')], valuations: [valuationRow('v1')],
    })
    beforeEach(() => { mem.set(CACHE_KEY, envelope(half())) })

    it.each([
      ['reading the valuations', () => store.listValuations(), { valuations: [] }],
      ['reading the settings', () => store.getSettings(), {}],
      ['a new valuation', () => store.addValuation(valuationRow('v2')), { valuations: ['v1', 'v2'] }],
      ['new settings', () => store.saveSettings({ property_name: 'Villa' }), {}],
    ])('%s keeps the rows that a read would leave out', async (_name, write, changed) => {
      await write()
      expect(idsOf(cache())).toEqual({ ...idsOf(half()), ...changed })
    })

    it('a legacy contribution becomes a payment and is not lost', async () => {
      mem.set(CACHE_KEY, envelope({ ...half(), contributions: [{ id: 'c1', created_at: CREATED, owner: 'a', date: '2024-01-01', amount: 200_000, note: '' }] }))
      await store.listValuations()
      expect(cache()).toMatchObject({ contributions: [], payments: [{ id: 'pay1' }, { id: 'legacy-contribution:c1', amount: 200_000 }] })
    })
  })

  describe('settings', () => {
    const saved = (data: object, revision: number) => { mock().tables.tool_state = [{ tool: 'bolanekoll-settings', data, revision }] }
    const known = () => sync.syncCoordinator.getRevision(SETTINGS)

    it('a failed read shows the local copy, leaves it as it was, and says so', async () => {
      saved({ property_name: 'Villa' }, 1)
      await store.getSettings()
      const before = disk()
      saved({ property_name: 'Radhus' }, 2)
      mock().control.failing.add('tool_state')
      expect(await store.getSettings()).toMatchObject({ property_name: 'Villa' })
      expect(disk()).toEqual(before)
      expect([...failedReads()]).toEqual([SETTINGS])
      mock().control.failing.clear()
      expect(await store.getSettings()).toMatchObject({ property_name: 'Radhus' })
      expect(known()).toBe(2)
      expect(failedReads().size).toBe(0)
    })

    it('a household without saved settings is no failure', async () => {
      expect(await store.getSettings()).toMatchObject({ property_name: '', owner_a_ownership_pct: 50 })
      expect(failedReads().size).toBe(0)
    })

    it('are shown on a full device, but the old copy keeps its old revision', async () => {
      saved({ property_name: 'Villa' }, 1)
      await store.getSettings()
      saved({ property_name: 'Radhus' }, 2)
      full = (key) => key === CACHE_KEY
      expect(await store.getSettings()).toMatchObject({ property_name: 'Radhus' })
      expect(cache().settings).toMatchObject({ property_name: 'Villa' })
      expect(known()).toBe(1)
    })

    it.each([['saved', false], ['unsaved', true]])('a change that is %s by then wins over the older answer', async (_name, unsaved) => {
      saved({ property_name: 'Villa' }, 1)
      await store.getSettings()
      let changing = false
      mock().control.inTransit = async () => {
        if (changing) return
        changing = true
        if (unsaved) mock().control.failing.add('sync_apply_tool_state')
        await store.saveSettings({ property_name: 'Radhus' }).catch(() => {})
      }
      expect(await store.getSettings()).toMatchObject({ property_name: 'Radhus' })
      expect(cache().settings).toMatchObject({ property_name: 'Radhus' })
      expect(sync.syncCoordinator.isDirty(SETTINGS)).toBe(unsaved)
      if (!unsaved) expect(known()).toBe(2)
    })
  })

  describe('the bank catalogue', () => {
    const CATALOG = 'mortgage_bank_catalog'
    const CATALOG_KEY = scoped('bostadskalkyl_mortgage_catalog_v1')
    const names = async () => (await store.listCatalogBanks()).map((bank) => bank.label)

    it('is read completely and shown by name', async () => {
      mock().tables[CATALOG] = Array.from({ length: 1001 }, (_, n) => ({ id: `c-${String(n).padStart(4, '0')}`, slug: 's', label: `Bank ${String(2000 - n)}` }))
      const shown = await names()
      expect(shown).toHaveLength(1001)
      expect(shown).toEqual(shown.slice().sort())
      expect(JSON.parse(mem.get(CATALOG_KEY)!)).toHaveLength(1001)
      expect(asked).toEqual([CATALOG, CATALOG, CATALOG]) // no deletion list: a household can't delete from it
    })

    it('shows the last saved banks when it can\'t be read, and says so', async () => {
      mock().tables[CATALOG] = [{ id: 'c1', slug: 'danske', label: 'Danske' }]
      await names()
      const saved = mem.get(CATALOG_KEY)
      mock().control.failing.add(CATALOG)
      expect(await names()).toEqual(['Danske'])
      expect(mem.get(CATALOG_KEY)).toBe(saved)
      expect([...failedReads()]).toEqual([CATALOG])
      mock().control.failing.clear()
      expect(await names()).toEqual(['Danske'])
      expect(failedReads().size).toBe(0)
    })
  })

  it('a down payment is not refused for lack of an agreement when the agreements could not be read', async () => {
    mock().tables.mortgages = [mortgageRow('m1', { bank_id: null })]
    const add = () => store.addPayment(mortgagePayment('dp', null, { kind: 'down_payment', amount: 100_000 }) as unknown as Payment)
    mock().control.failing.add('mortgages')
    await expect(add()).rejects.toMatchObject({ category: 'unknown' })
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
    mock().control.failing.clear()
    expect((await add()).mortgage_id).toBe('m1')
  })

  it('a down payment gets the agreement that is active in the cloud, also when another loan list fails', async () => {
    mock().tables.mortgages = [mortgageRow('m1', { bank_id: null })]
    await openPage()
    const saved = disk()
    // Since then the partner has changed bank.
    mock().tables.mortgages = [mortgageRow('m1', { bank_id: null, archived: true, end_date: '2026-07-01', revision: 2 }), mortgageRow('m2', { revision: 1 })]
    mock().control.failing.add('mortgage_payments')
    const add = store.addPayment(mortgagePayment('dp', null, { kind: 'down_payment', amount: 100_000 }) as unknown as Payment)
    await expect(add).rejects.toBeTruthy()
    expect(sync.syncCoordinator.getOutbox()).toMatchObject([{ payload: { rows: [{ id: 'dp', mortgage_id: 'm2' }] } }])
    // The other lists are still the old ones, so the new agreements are not stored.
    expect(cache()).toMatchObject({ mortgages: JSON.parse(saved[0]!).mortgages, payments: [{ id: 'dp', mortgage_id: 'm2' }] })
    expect(revision('mortgages', 'm1')).toBe(1)
    expect(store.cachedSnapshot().payments).toMatchObject([{ id: 'dp' }])
    expect(warnings()).toEqual([])
  })

  it('shows the rows from before the cloud in the same read that uploads them', async () => {
    mem.delete(IMPORT_FLAG)
    mem.set(scoped('legacy-import-complete'), '1')
    mem.set(scoped(store.STORAGE_KEY), JSON.stringify({ version: 4, loan_parts: [loanPart('p1')], payments: [mortgagePayment('pay1', 'p1')], valuations: [], rate_periods: [], contributions: [] }))
    const page = await openPage()
    expect([ids(page.loan_parts), ids(page.payments)]).toEqual([['p1'], ['pay1']])
    expect(warnings()).toEqual([])
  })

  // Queued by a version from before revisions (plan 97). Never sent: the current
  // revisions are read, so that the user can choose what to do.
  describe('a deleted loan part queued without revisions', () => {
    const CASCADE = 'mortgage-loan-part-cascade'
    beforeEach(() => {
      const children = (make: (id: string) => object) => Array.from({ length: 1001 }, (_, n) => ({ ...make(String(n).padStart(5, '0')), revision: n + 1 }))
      mock().tables.mortgage_loan_parts = [loanPart('p1', { revision: 5 })]
      mock().tables.mortgage_payments = [...children((nr) => mortgagePayment(`pay-${nr}`, 'p1')), mortgagePayment('other', 'p2')]
      mock().tables.mortgage_rate_periods = [...children((nr) => ratePeriod(`r-${nr}`, 'p1')), ratePeriod('other', 'p2')]
      mem.set(`${PREFIX}outbox`, JSON.stringify([{
        version: 1, id: 'legacy', operation: 'delete', resource: CASCADE, payload: { id: 'p1' }, entityIds: ['p1'],
        userId: 'test-user', householdId: 'test-house', localRevision: 1, createdAt: CREATED, state: 'pending', attempts: 0,
      }]))
    })

    it('the conflict names all 1001 payments and rate periods', async () => {
      await sync.syncCoordinator.replay()
      const [conflict] = sync.syncCoordinator.getConflicts()
      const revisionsOf = (table: string) => mock().tables[table].filter((row) => row.loan_part_id === 'p1').map((row) => [`${table}:${String(row.id)}`, row.revision])
      expect(conflict.conflictRevisions).toEqual({
        'mortgage_loan_parts:p1': 5, ...Object.fromEntries([...revisionsOf('mortgage_payments'), ...revisionsOf('mortgage_rate_periods')]),
      })
    })

    it.each(['mortgage_payments', 'mortgage_rate_periods'])('an incomplete list of %s is an error to retry, never a smaller conflict', async (table) => {
      mock().control.inTransit = (name) => { if (name === table) mock().control.failing.add(table) }
      await sync.syncCoordinator.replay()
      expect(sync.syncCoordinator.getConflicts()).toEqual([])
      expect(sync.syncCoordinator.getOutbox()).toMatchObject([{ id: 'legacy', state: 'pending', attempts: 1 }])
    })
  })
})

describe('importing a backup with more rows than one call takes (plan 204)', () => {
  const PAYMENTS = 2500
  const num = (n: number) => String(n).padStart(4, '0')
  const backup = JSON.stringify({
    version: 6,
    banks: [bankRow('b1')],
    mortgages: [mortgageRow('m1', { revision: undefined })],
    loan_parts: [loanPart('p1', { mortgage_id: 'm1' }), loanPart('p2', { mortgage_id: 'm1' })],
    payments: Array.from({ length: PAYMENTS }, (_, n) => mortgagePayment(`pay-${num(n)}`, n % 2 ? 'p1' : 'p2', { amount: n + 1 })),
    valuations: [{ id: 'v1', created_at: CREATED, date: '2024-01-01', value: 4_000_000, note: '', is_purchase: true }],
    rate_periods: Array.from({ length: 1001 }, (_, n) => ratePeriod(`rate-${num(n)}`, 'p1')),
    settings: {},
  })
  let calls: { name: string; resource: string; ids: string[]; operation: unknown }[]
  const idsSent = (resource: string) => calls.filter((call) => call.resource === resource).flatMap((call) => call.ids)
  const cloudIds = (table: string) => (mock().tables[table] ?? []).map((row) => row.id)
  const inBackup = (list: string) => (JSON.parse(backup)[list] as { id: string }[]).map((row) => row.id)
  /** Connected for the first `count` saves, then offline. */
  const offlineAfter = (count: number) => {
    const record = mock().control.onRpc!
    mock().control.onRpc = (name, args) => {
      if (new Set([...calls.map((call) => call.operation), args.p_operation_id]).size > count) goOffline(true)
      record(name, args)
    }
  }
  const goOffline = (offline: boolean) => {
    mock().control.fail = offline
    for (const table of ['mortgage_banks', 'mortgages', 'mortgage_loan_parts', 'mortgage_payments', 'mortgage_rate_periods', 'mortgage_valuations', 'tool_state', 'sync_apply_tool_state']) {
      if (offline) mock().control.errors[table] = { message: 'Failed to fetch', status: 0 }
      else delete mock().control.errors[table]
    }
  }

  beforeEach(() => {
    mem.set(IMPORT_FLAG, '1')
    calls = []
    mock().control.onRpc = (name, args) => {
      const rows = (args.p_rows ?? []) as { id: string }[]
      calls.push({ name, resource: String(args.p_resource ?? args.p_tool), ids: rows.map((row) => row.id), operation: args.p_operation_id })
    }
  })

  it('sends every row once and in order, and what a row refers to before the row itself', async () => {
    await expect(store.importJSON(backup)).resolves.toMatchObject({ loan_parts: 2, payments: PAYMENTS, rate_periods: 1001 })
    expect(calls.every((call) => call.ids.length <= 1000)).toBe(true)
    expect([...new Set(calls.map((call) => call.resource))]).toEqual([
      'mortgage_banks', 'mortgages', 'mortgage_loan_parts', 'mortgage_payments', 'mortgage_valuations', 'mortgage_rate_periods', 'bolanekoll-settings',
    ])
    for (const [list, table] of [['loan_parts', 'mortgage_loan_parts'], ['payments', 'mortgage_payments'], ['rate_periods', 'mortgage_rate_periods']]) {
      expect(idsSent(table)).toEqual(inBackup(list))
      expect(cloudIds(table)).toEqual(inBackup(list))
    }
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
    const { payments } = JSON.parse(await store.exportJSON())
    expect((payments as { id: string }[]).map((row) => row.id).sort()).toEqual(inBackup('payments'))
  })

  it('offline half-way: this device shows every row, and the rest are sent when it starts again', async () => {
    offlineAfter(4) // the bank, the agreement, the loan parts and the first part of the payments
    await expect(store.importJSON(backup)).rejects.toMatchObject({ category: 'offline', queued: true })
    const first = cloudIds('mortgage_payments')
    expect(first.length).toBeGreaterThan(0)
    expect(first.length).toBeLessThan(PAYMENTS)
    expect(await store.listPayments()).toHaveLength(PAYMENTS)
    expect(await store.listRatePeriods()).toHaveLength(1001)

    // The same file again, while the rest are waiting: nothing new but the settings.
    const waiting = sync.syncCoordinator.getOutbox().flatMap((operation) => operation.entityIds)
    await expect(store.importJSON(backup)).rejects.toMatchObject({ category: 'offline' })
    expect(sync.syncCoordinator.getOutbox().flatMap((operation) => operation.entityIds)).toEqual([...waiting, 'bolanekoll-settings'])
    expect(await store.listPayments()).toHaveLength(PAYMENTS)

    const sent = new Set(cloudIds('mortgage_payments'))
    vi.resetModules()
    store = await import('./mortgage-store')
    sync = await import('./sync')
    goOffline(false)
    calls = []
    mock().control.onRpc = (_name, args) => {
      calls.push({ name: '', resource: String(args.p_resource ?? args.p_tool), ids: ((args.p_rows ?? []) as { id: string }[]).map((row) => row.id), operation: '' })
    }
    sync.activateSyncIdentity({ userId: 'test-user', householdId: 'test-house' })
    await sync.syncCoordinator.waitForIdle()
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
    expect(idsSent('mortgage_loan_parts')).toEqual([])
    expect(idsSent('mortgage_payments')).toEqual(inBackup('payments').filter((id) => !sent.has(id)))
    expect(cloudIds('mortgage_payments')).toEqual(inBackup('payments'))
    expect(cloudIds('mortgage_rate_periods')).toEqual(inBackup('rate_periods'))

    calls = []
    await expect(store.importJSON(backup)).resolves.toEqual({ loan_parts: 0, payments: 0, valuations: 0, rate_periods: 0, contributions: 0 })
    expect(calls.map((call) => call.resource)).toEqual(['bolanekoll-settings'])
    expect(cloudIds('mortgage_payments')).toEqual(inBackup('payments'))
  })

  it('a reply lost half-way does not send or save a row twice', async () => {
    mock().control.lostResponseOnce.add('sync_apply_rows')
    const record = mock().control.onRpc!
    mock().control.onRpc = (name, args) => { if (calls.length === 4) mock().control.lostResponseOnce.add('sync_apply_rows'); record(name, args) }
    await store.importJSON(backup)
    expect(cloudIds('mortgage_payments')).toEqual(inBackup('payments'))
    expect(mock().tables.mortgage_payments.every((row) => row.revision === 1)).toBe(true)
  })
})

describe('putting a deleted row back (plan 213)', () => {
  const goOffline = (offline: boolean) => {
    mock().control.fail = offline
    for (const table of ['mortgage_payments', 'mortgage_valuations', 'mortgage_rate_periods']) {
      if (offline) mock().control.errors[table] = { message: 'Failed to fetch', status: 0 }
      else delete mock().control.errors[table]
    }
  }
  const payment = mortgagePayment('pay-1', null, {
    kind: 'down_payment', is_insats: true, amount: 250_000, paid_by: 'a', paid_split: { a: 150_000, b: 100_000 },
    description: 'Kontantinsats', source: 'manual', mortgage_id: 'm-closed',
  })
  const valuation = { id: 'val-1', created_at: CREATED, date: '2024-01-01', value: 4_250_000, note: 'Köp', is_purchase: true }
  const period = ratePeriod('rate-1', 'p1', { end_date: '2024-12-31', rate: 0, rate_type: 'bunden' })
  const cases = [
    { table: 'mortgage_payments', row: payment, list: () => store.listPayments(), remove: () => store.removePayment('pay-1'), add: () => store.addPayment(withoutId(payment as unknown as Payment)) },
    { table: 'mortgage_valuations', row: valuation, list: () => store.listValuations(), remove: () => store.removeValuation('val-1'), add: () => store.addValuation(withoutId(valuation)) },
    { table: 'mortgage_rate_periods', row: period, list: () => store.listRatePeriods(), remove: () => store.removeRatePeriod('rate-1'), add: () => store.addRatePeriod(withoutId(period as unknown as RatePeriod)) },
  ]
  const without = (row: object, ...keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)))

  beforeEach(() => {
    mem.set(IMPORT_FLAG, '1')
    mock().tables.mortgages = [
      mortgageRow('m-closed', { archived: true, end_date: '2024-12-31', start_date: '2024-01-01' }), mortgageRow('m-active'),
    ]
    mock().tables.mortgage_loan_parts = [loanPart('p1')]
    for (const { table, row } of cases) mock().tables[table] = [{ ...row, revision: 3 }]
  })

  it.each(cases)('$table: comes back as a new row, with everything else as it was', async ({ table, row, list, remove, add }) => {
    const [before] = await list()
    await remove()
    await add()
    const cloud = mock().tables[table]
    expect(cloud).toHaveLength(1)
    expect(cloud[0].id).not.toBe(row.id)
    expect(without(cloud[0], 'id', 'revision')).toStrictEqual(without(row, 'id'))
    const after = await list()
    expect(after).toHaveLength(1)
    expect(withoutId(after[0])).toEqual(withoutId(before))
  })

  it.each(cases)('$table: deleted and put back offline gives one row on the device, and one in the cloud when online', async ({ table, row, list, remove, add }) => {
    const [before] = await list()
    goOffline(true)
    await expect(remove()).rejects.toMatchObject({ category: 'offline', queued: true })
    expect(await list()).toEqual([])
    await expect(add()).rejects.toMatchObject({ category: 'offline', queued: true })
    const offline = await list()
    expect(offline).toHaveLength(1)
    expect(withoutId(offline[0])).toEqual(withoutId(before))
    expect(mock().tables[table].map((r) => r.id)).toEqual([row.id])

    goOffline(false)
    await sync.syncCoordinator.replay()
    expect(sync.syncCoordinator.getOutbox()).toEqual([])
    expect(mock().tables[table].map((r) => r.id)).toEqual([offline[0].id])
    expect(offline[0].id).not.toBe(row.id)
    expect(await list()).toEqual(offline)
  })

  it('the old id stays hidden, also if a stale device puts it in the cloud again; the new one shows', async () => {
    await store.listPayments()
    await store.removePayment('pay-1')
    const saved = await store.addPayment(withoutId(payment as unknown as Payment))
    mock().tables.tool_state = [{ tool: 'sync-tombstones-v1', data: { version: 1, resources: { mortgage_payments: { 'pay-1': CREATED } } } }]
    mock().tables.mortgage_payments.push({ ...payment, revision: 1 })
    expect((await store.listPayments()).map((row) => row.id)).toEqual([saved.id])
    expect(store.cachedSnapshot().payments.map((row) => row.id)).toEqual([saved.id])
  })

  it('a delete that the server refuses is queued as failed, not as waiting', async () => {
    await store.listPayments()
    mock().tables.mortgage_payments[0].revision = 4 // changed on another device
    await expect(store.removePayment('pay-1')).rejects.toMatchObject({ category: 'conflict', queued: true })
    expect(mock().tables.mortgage_payments).toHaveLength(1)
  })
})
