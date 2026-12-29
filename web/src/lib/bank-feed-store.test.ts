import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { createSupabaseMock } from './testSupabaseMock'
import {
  BANK_ACCOUNT_COLUMNS, BankFeedClientError, completeLink, currentUserId, disconnectBank, listBankAccounts, listBanks, listDecidedInbox, listNewInbox, redecideInbox,
  markInbox, partnerLeft, requireBankAccess, restoreInbox, startLink, syncBanks, updateBankAccount,
} from './bank-feed-store'

const state = vi.hoisted(() => ({
  mock: undefined as unknown as ReturnType<typeof createSupabaseMock>,
  invoke: undefined as unknown as ReturnType<typeof vi.fn>,
  rpc: undefined as unknown as ReturnType<typeof vi.fn>,
  selects: [] as [table: string, columns: string | undefined][],
  marked: [] as unknown[][],
  /** Which markInbox request fails, counted from 1. */
  failMark: 0,
}))
vi.mock('./supabase', async () => {
  const { createSupabaseMock: createMock } = await import('./testSupabaseMock')
  state.mock = createMock()
  state.invoke = vi.fn()
  state.rpc = vi.fn()
  // The shared mock ignores the column list, so record what each table is asked for,
  // and which ids go in one request.
  const from = (table: string) => {
    const builder = state.mock.supabase.from(table)
    const select = builder.select.bind(builder)
    builder.select = (cols?: string, opts?: { count?: 'exact' }) => { state.selects.push([table, cols]); return select(cols, opts) }
    const byIds = builder.in.bind(builder)
    builder.in = (col: string, ids: unknown[]) => {
      if (state.marked.push(ids) === state.failMark) state.mock.control.failing.add(table)
      return byIds(col, ids)
    }
    return builder
  }
  return { supabase: { ...state.mock.supabase, from, rpc: (name: string) => (state.rpc as unknown as (name: string) => unknown)(name), functions: { invoke: state.invoke } } }
})

const ME = '91000000-0000-4000-8000-000000000001'
const ACC_A = '92000000-0000-4000-8000-000000000001'
const ACC_B = '92000000-0000-4000-8000-000000000002'

const account = (id: string, fronted_by: 'a' | 'b', extra: Record<string, unknown> = {}) => ({
  id, user_id: ME, household_id: 'h', eb_account_uid: 'uid-' + id, display_name: 'Kort ' + id.slice(-1),
  masked_identifier: '•••• 1234', currency: 'SEK', fronted_by, synced_through: null, last_sync_at: null,
  last_sync_error: null, created_at: '2026-12-01T10:00:00Z', ...extra,
})
const inbox = (id: string, account_id: string, date_purchased: string, charge: number, created_at: string, state = 'new') => ({
  id, user_id: ME, account_id, ext_id: 'e' + id, date_purchased, description: 'Rad ' + id, charge, state, created_at,
  decided_at: state === 'new' ? null : '2026-12-02T00:00:00Z',
})

function httpError(status: number, body: unknown) {
  return { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify(body), { status }) }
}

beforeEach(() => {
  const { tables, control } = state.mock
  tables.bank_accounts = [account(ACC_A, 'a'), account(ACC_B, 'b')]
  tables.bank_inbox = []
  control.fail = false
  control.failing.clear()
  control.errors = {}
  control.user = { id: ME }
  control.factors = []
  control.aal = 'aal1'
  state.invoke.mockReset()
  state.selects.length = 0
  state.marked.length = 0
  state.failMark = 0
})

describe('bank feed function wrappers', () => {
  it('listBanks sends the action and returns the banks', async () => {
    state.invoke.mockResolvedValue({ data: { banks: [{ name: 'Swedbank', country: 'SE', max_validity_days: 180 }] }, error: null })
    expect(await listBanks('SE')).toEqual([{ name: 'Swedbank', country: 'SE', max_validity_days: 180 }])
    expect(state.invoke).toHaveBeenCalledWith('bank-feed', { body: { action: 'list_banks', country: 'SE' } })
  })

  it('startLink returns the redirect url', async () => {
    state.invoke.mockResolvedValue({ data: { url: 'https://bank.example/auth' }, error: null })
    expect(await startLink({ aspsp_name: 'Swedbank', country: 'SE', fronted_by: 'b' })).toBe('https://bank.example/auth')
    expect(state.invoke).toHaveBeenCalledWith('bank-feed', { body: { action: 'start', aspsp_name: 'Swedbank', country: 'SE', fronted_by: 'b' } })
  })

  it('completeLink normalises the result', async () => {
    state.invoke.mockResolvedValue({ data: { linked: 1, renewed: 1, skipped: [{ name: 'NOK', currency: 'NOK', reason: 'currency' }] }, error: null })
    const r = await completeLink('c', 's')
    expect(r.linked + r.renewed).toBe(2)
    expect(r.skipped).toHaveLength(1)
  })

  it('syncBanks passes an optional account id and returns per-account results', async () => {
    state.invoke.mockResolvedValue({ data: { accounts: [{ id: ACC_A, inserted: 3, pending: 0, skipped: 1 }, { id: ACC_B, inserted: 0, pending: 0, skipped: 0, error: 'consent_expired' }] }, error: null })
    const res = await syncBanks()
    expect(res[1].error).toBe('consent_expired')
    expect(state.invoke).toHaveBeenLastCalledWith('bank-feed', { body: { action: 'sync' } })
    await syncBanks(ACC_A)
    expect(state.invoke).toHaveBeenLastCalledWith('bank-feed', { body: { action: 'sync', account_id: ACC_A } })
  })

  it('disconnectBank returns the number of removed accounts', async () => {
    state.invoke.mockResolvedValue({ data: { removed_accounts: 2 }, error: null })
    expect(await disconnectBank(ACC_A)).toBe(2)
  })

  it.each([
    ['listBanks', () => listBanks('NO')],
    ['startLink', () => startLink({ aspsp_name: 'X', country: 'SE', fronted_by: 'a' })],
    ['completeLink', () => completeLink('c', 's')],
    ['syncBanks', () => syncBanks()],
    ['disconnectBank', () => disconnectBank(ACC_A)],
  ])('%s surfaces the server error code from the HTTP error body', async (_name, call) => {
    state.invoke.mockResolvedValue({ data: null, error: httpError(502, { error: 'bank_unavailable' }) })
    await expect(call()).rejects.toMatchObject({ name: 'BankFeedClientError', code: 'bank_unavailable' })
  })

  it('recognises rate_limited when starting a link is refused', async () => {
    state.invoke.mockResolvedValue({ data: null, error: httpError(429, { error: 'rate_limited' }) })
    await expect(startLink({ aspsp_name: 'X', country: 'SE', fronted_by: 'a' }))
      .rejects.toMatchObject({ name: 'BankFeedClientError', code: 'rate_limited' })
  })

  it('recognises mfa_required, which the function answers before it does anything', async () => {
    state.invoke.mockImplementation(async () => ({ data: null, error: httpError(403, { error: 'mfa_required' }) }))
    await expect(syncBanks()).rejects.toMatchObject({ name: 'BankFeedClientError', code: 'mfa_required' })
    await expect(completeLink('c', 's')).rejects.toMatchObject({ code: 'mfa_required' })
  })

  it('maps invalid_state, an unreadable body and a relay/fetch failure', async () => {
    state.invoke.mockResolvedValueOnce({ data: null, error: httpError(400, { error: 'invalid_state' }) })
    await expect(completeLink('c', 's')).rejects.toMatchObject({ code: 'invalid_state' })

    state.invoke.mockResolvedValueOnce({ data: null, error: { name: 'FunctionsHttpError', message: 'x', context: new Response('<html>', { status: 500 }) } })
    await expect(syncBanks()).rejects.toMatchObject({ code: 'unknown' })

    state.invoke.mockResolvedValueOnce({ data: null, error: { name: 'FunctionsFetchError', message: 'Failed to fetch', context: new TypeError('x') } })
    await expect(syncBanks()).rejects.toMatchObject({ code: 'network' })
  })

  it('treats an empty success body as a failure instead of inventing data', async () => {
    state.invoke.mockResolvedValue({ data: null, error: null })
    await expect(syncBanks()).rejects.toBeInstanceOf(BankFeedClientError)
    state.invoke.mockResolvedValue({ data: {}, error: null })
    await expect(startLink({ aspsp_name: 'X', country: 'SE', fronted_by: 'a' })).rejects.toMatchObject({ code: 'unknown' })
  })
})

describe('bank accounts and inbox', () => {
  it('lists accounts and throws a db_error on failure', async () => {
    expect((await listBankAccounts()).map(a => a.id)).toEqual([ACC_A, ACC_B])
    state.mock.control.failing.add('bank_accounts')
    await expect(listBankAccounts()).rejects.toMatchObject({ code: 'db_error' })
  })

  // The database grants exactly these columns (20261223010000_bank_feed_hardening.sql,
  // asserted in bank_feed_test.sql); '*' or any other column is refused outright.
  it('asks for exactly the granted columns, never *, in every read of bank_accounts', async () => {
    expect(BANK_ACCOUNT_COLUMNS).toBe(
      'id, user_id, household_id, display_name, masked_identifier, currency, fronted_by, synced_through, last_sync_at, '
      + 'last_sync_error, aspsp_name, aspsp_country, consent_valid_until, created_at, updated_at',
    )
    await listBankAccounts()
    await listNewInbox()
    await listDecidedInbox('dismissed')
    await updateBankAccount(ACC_A, { display_name: 'Mitt kort' })
    expect(state.selects.filter(([table]) => table === 'bank_accounts').map(([, columns]) => columns))
      .toEqual([BANK_ACCOUNT_COLUMNS, BANK_ACCOUNT_COLUMNS, BANK_ACCOUNT_COLUMNS, 'id'])
  })

  it('maps the consent fields and nulls missing or unexpected values', async () => {
    state.mock.tables.bank_accounts = [
      account(ACC_A, 'a', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'NO', consent_valid_until: '2027-05-30T10:00:00+00:00' }),
      account(ACC_B, 'b', { aspsp_name: '', aspsp_country: 'DK' }),
    ]
    const [a, b] = await listBankAccounts()
    expect([a.aspsp_name, a.aspsp_country, a.consent_valid_until]).toEqual(['Fiktiv Bank', 'NO', '2027-05-30T10:00:00+00:00'])
    expect([b.aspsp_name, b.aspsp_country, b.consent_valid_until]).toEqual([null, null, null])
  })

  it('reads the current user id', async () => {
    expect(await currentUserId()).toBe(ME)
    state.mock.control.user = null
    expect(await currentUserId()).toBeNull()
  })

  it('listNewInbox returns only new rows, ordered by purchase date then created_at, with the account person', async () => {
    state.mock.tables.bank_inbox = [
      inbox('3', ACC_B, '2026-11-30', 120.5, '2026-12-01T10:00:03Z'),
      inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:02Z'),
      inbox('2', ACC_A, '2026-11-28', -50, '2026-12-01T10:00:01Z'),
      inbox('4', ACC_A, '2026-11-01', 10, '2026-12-01T10:00:00Z', 'imported'),
    ]
    const rows = await listNewInbox()
    expect(rows.map(r => r.id)).toEqual(['2', '1', '3'])
    expect(rows.map(r => r.frontedBy)).toEqual(['a', 'a', 'b'])
    expect(rows[0].charge).toBe(-50)
  })

  it('listNewInbox skips rows whose account is unknown rather than guessing a person', async () => {
    state.mock.tables.bank_inbox = [inbox('1', 'ffffffff-0000-4000-8000-000000000000', '2026-11-28', 5, '2026-12-01T10:00:00Z')]
    expect(await listNewInbox()).toEqual([])
  })

  it('listNewInbox throws on a failed inbox read', async () => {
    state.mock.control.failing.add('bank_inbox')
    await expect(listNewInbox()).rejects.toMatchObject({ code: 'db_error' })
  })

  it('listDecidedInbox returns only dismissed rows with their account person and decision time', async () => {
    state.mock.tables.bank_inbox = [
      inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:00Z', 'dismissed'),
      inbox('2', ACC_B, '2026-11-29', -50, '2026-12-01T10:00:01Z', 'dismissed'),
      inbox('3', ACC_A, '2026-11-30', 10, '2026-12-01T10:00:02Z', 'imported'),
      inbox('4', ACC_A, '2026-11-30', 10, '2026-12-01T10:00:03Z'),
      inbox('5', 'ffffffff-0000-4000-8000-000000000000', '2026-11-30', 10, '2026-12-01T10:00:04Z', 'dismissed'),
    ]
    expect(await listDecidedInbox('dismissed')).toEqual([
      { id: '1', account_id: ACC_A, accountName: expect.any(String), date_purchased: '2026-11-28', description: 'Rad 1', charge: 249, frontedBy: 'a', decided_at: '2026-12-02T00:00:00Z' },
      { id: '2', account_id: ACC_B, accountName: expect.any(String), date_purchased: '2026-11-29', description: 'Rad 2', charge: -50, frontedBy: 'b', decided_at: '2026-12-02T00:00:00Z' },
    ])
  })

  it('redecideInbox moves a decided row between shared and not shared, and never an undecided one', async () => {
    state.mock.tables.bank_inbox = [
      inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:00Z', 'dismissed'),
      inbox('2', ACC_A, '2026-11-29', 10, '2026-12-01T10:00:01Z'),
    ]
    await redecideInbox('1', 'imported')
    await redecideInbox('2', 'imported')
    expect((await listDecidedInbox('imported')).map((r) => r.id)).toEqual(['1'])
    expect((await listNewInbox()).map((r) => r.id)).toEqual(['2'])
  })

  it('listDecidedInbox throws on a failed read', async () => {
    state.mock.control.failing.add('bank_inbox')
    await expect(listDecidedInbox('dismissed')).rejects.toMatchObject({ code: 'db_error' })
  })

  it('markInbox stamps decided_at together with the state', async () => {
    state.mock.tables.bank_inbox = [
      inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:00Z'),
      inbox('2', ACC_A, '2026-11-29', 10, '2026-12-01T10:00:01Z'),
      inbox('3', ACC_A, '2026-11-30', 10, '2026-12-01T10:00:02Z'),
    ]
    await markInbox(['1', '2'], 'imported')
    const t = state.mock.tables.bank_inbox
    expect(t.filter(r => r.state === 'imported').map(r => r.id)).toEqual(['1', '2'])
    expect(t.filter(r => r.state === 'imported').every(r => typeof r.decided_at === 'string')).toBe(true)
    expect(t.find(r => r.id === '3')).toMatchObject({ state: 'new', decided_at: null })
  })

  it('markInbox with no ids is a no-op and a failure throws', async () => {
    await expect(markInbox([], 'dismissed')).resolves.toBeUndefined()
    state.mock.control.failing.add('bank_inbox')
    await expect(markInbox(['1'], 'dismissed')).rejects.toMatchObject({ code: 'db_error' })
  })

  describe('markInbox with a long list', () => {
    const fill = (count: number) => {
      const rows = Array.from({ length: count }, (_, n) => inbox(`r${n}`, ACC_A, '2026-11-28', 10, '2026-12-01T10:00:00Z'))
      state.mock.tables.bank_inbox = [...rows, inbox('other', ACC_A, '2026-11-28', 10, '2026-12-01T10:00:00Z')]
      return rows.map((row) => row.id)
    }
    const marked = () => state.mock.tables.bank_inbox.filter((row) => row.state !== 'new')

    it.each([[1, [1]], [100, [100]], [101, [100, 1]], [250, [100, 100, 50]]])(
      'sends %i ids, at most 100 in each request, with one time for all', async (count, sizes) => {
        const ids = fill(count)
        await markInbox(ids, 'dismissed')
        expect(state.marked.map((part) => part.length)).toEqual(sizes)
        expect(state.marked.flat()).toEqual(ids)
        expect(marked().map((row) => row.id)).toEqual(ids)
        expect(new Set(marked().map((row) => row.decided_at)).size).toBe(1)
      })

    it('never changes a row that is decided already', async () => {
      const ids = fill(101)
      Object.assign(state.mock.tables.bank_inbox[100], { state: 'imported', decided_at: '2026-12-02T00:00:00Z' })
      await markInbox(ids, 'dismissed')
      expect(state.mock.tables.bank_inbox[100]).toMatchObject({ state: 'imported', decided_at: '2026-12-02T00:00:00Z' })
    })

    it('stops at the first error: the first part is marked, the rest are still new', async () => {
      const ids = fill(250)
      state.failMark = 2
      await expect(markInbox(ids, 'imported')).rejects.toMatchObject({ code: 'db_error' })
      expect(state.marked).toHaveLength(2)
      expect(marked().map((row) => row.id)).toEqual(ids.slice(0, 100))

      state.mock.control.failing.clear()
      expect((await listNewInbox()).map((row) => row.id).sort()).toEqual([...ids.slice(100), 'other'].sort())
    })
  })

  describe('restoreInbox, the undo of a decision', () => {
    beforeEach(() => {
      state.mock.tables.bank_inbox = [
        inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:00Z'),
        inbox('2', ACC_A, '2026-11-29', 10, '2026-12-01T10:00:01Z'),
      ]
    })
    it('makes the rows undecided again, without the time of the decision', async () => {
      await markInbox(['1', '2'], 'dismissed')
      expect(await listNewInbox()).toEqual([])
      await restoreInbox(['1'])
      expect((await listNewInbox()).map((row) => row.id)).toEqual(['1'])
      expect(state.mock.tables.bank_inbox[0]).toMatchObject({ state: 'new', decided_at: null })
      expect(state.mock.tables.bank_inbox[1]).toMatchObject({ state: 'dismissed' })
    })
    it('does nothing without ids, and throws when it fails', async () => {
      await expect(restoreInbox([])).resolves.toBeUndefined()
      state.mock.control.failing.add('bank_inbox')
      await expect(restoreInbox(['1'])).rejects.toMatchObject({ code: 'db_error' })
    })
  })

  it('updateBankAccount writes the patch', async () => {
    await updateBankAccount(ACC_A, { display_name: 'Mitt kort', fronted_by: 'b' })
    expect(state.mock.tables.bank_accounts[0]).toMatchObject({ display_name: 'Mitt kort', fronted_by: 'b' })
  })

  it('updateBankAccount throws on a DB error and when no row was updated (RLS filtered it)', async () => {
    await expect(updateBankAccount('00000000-0000-4000-8000-00000000dead', { display_name: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    state.mock.control.failing.add('bank_accounts')
    await expect(updateBankAccount(ACC_A, { display_name: 'x' })).rejects.toMatchObject({ code: 'db_error' })
  })
})

// The database hides the inbox from a session that still needs a code: no rows on
// a read, nothing changed by an update, and no error in either case. The mock
// does the same, so without the check these lists are simply empty.
describe('partnerLeft', () => {
  const answer = (result: { data: unknown; error: { message: string } | null }) => state.rpc.mockResolvedValueOnce(result)
  it('gives the counts by month, asked for without saying whose', async () => {
    answer({ data: { '2026-11': 3 }, error: null })
    await expect(partnerLeft()).resolves.toEqual({ '2026-11': 3 })
    expect(state.rpc).toHaveBeenCalledWith('bank_left_to_sort')
  })
  it('null when the database does not tell, or tells something else', async () => {
    answer({ data: null, error: null })
    await expect(partnerLeft()).resolves.toBeNull()
    answer({ data: { november: 'many' }, error: null })
    await expect(partnerLeft()).resolves.toBeNull()
  })
  it('throws when it could not be asked, e.g. before the function is there', async () => {
    answer({ data: null, error: { message: 'Could not find the function' } })
    await expect(partnerLeft()).rejects.toMatchObject({ code: 'db_error' })
  })
})

describe('the inbox and the second factor (plan 170)', () => {
  const turnedOn = { id: 'app', factor_type: 'totp' as const, status: 'verified' as const }
  const calls = [
    ['listNewInbox', () => listNewInbox()],
    ['listDecidedInbox', () => listDecidedInbox('dismissed')],
    ['redecideInbox', () => redecideInbox('1', 'dismissed')],
    ['markInbox', () => markInbox(['1'], 'imported')],
    ['restoreInbox', () => restoreInbox(['2'])],
    ['requireBankAccess', () => requireBankAccess()],
  ] as const
  beforeEach(() => {
    state.mock.tables.bank_inbox = [
      inbox('1', ACC_A, '2026-11-28', 249, '2026-12-01T10:00:00Z'),
      inbox('2', ACC_A, '2026-11-29', 10, '2026-12-01T10:00:01Z', 'dismissed'),
    ]
  })

  it.each(calls)('%s throws mfa_required when a code is needed, before it touches the inbox', async (_name, call) => {
    state.mock.control.factors = [turnedOn]
    await expect(call()).rejects.toMatchObject({ name: 'BankFeedClientError', code: 'mfa_required' })
    expect(state.selects.filter(([table]) => table === 'bank_inbox')).toEqual([])
    expect(state.marked).toEqual([])
  })

  it.each(calls)('%s throws when the check itself fails, instead of assuming that no code is needed', async (_name, call) => {
    const { failing, errors } = state.mock.control
    failing.add('listFactors')
    errors.listFactors = Object.assign({ message: 'Failed to fetch', status: 0 }, { name: 'AuthRetryableFetchError' })
    await expect(call()).rejects.toMatchObject({ name: 'BankFeedClientError', code: 'network' })
    errors.listFactors = Object.assign({ message: 'Auth session missing!', status: 400 }, { name: 'AuthSessionMissingError' })
    await expect(call()).rejects.toMatchObject({ code: 'unauthorized' })
    errors.listFactors = { message: 'something new', status: 400 }
    await expect(call()).rejects.toMatchObject({ code: 'unknown' })
    expect(state.marked).toEqual([])
  })

  it.each([
    ['without a factor', [], 'aal1'],
    ['with a setup that was never finished', [{ ...turnedOn, status: 'unverified' as const }], 'aal1'],
    ['once a code has been entered', [turnedOn], 'aal2'],
  ] as const)('works as before %s', async (_what, factors, aal) => {
    Object.assign(state.mock.control, { factors: [...factors], aal })
    expect((await listNewInbox()).map((r) => r.id)).toEqual(['1'])
    expect((await listDecidedInbox('dismissed')).map((r) => r.description)).toEqual(['Rad 2'])
    await markInbox(['1'], 'imported')
    expect(state.mock.tables.bank_inbox[0]).toMatchObject({ state: 'imported' })
  })

  it('leaves the accounts readable without a code', async () => {
    state.mock.control.factors = [turnedOn]
    expect(await listBankAccounts()).toHaveLength(2)
    await updateBankAccount(ACC_A, { display_name: 'Mitt kort' })
  })
})

describe('long inbox lists (plan 204)', () => {
  const many = (state: 'new' | 'dismissed') => Array.from({ length: 1001 }, (_, n) =>
    inbox(`r${String(n).padStart(4, '0')}`, ACC_A, new Date(Date.UTC(2024, 0, 1 + n)).toISOString().slice(0, 10), 10, '2026-12-01T10:00:00+00:00', state))

  it('listNewInbox returns all 1 001 rows, oldest purchase first', async () => {
    state.mock.tables.bank_inbox = many('new').reverse()
    const ids = (await listNewInbox()).map((r) => r.id)
    expect(ids).toEqual(many('new').map((r) => r.id))
  })

  it('listDecidedInbox returns all 1 001 rows', async () => {
    state.mock.tables.bank_inbox = many('dismissed')
    expect(await listDecidedInbox('dismissed')).toHaveLength(1001)
  })

  it('throws, without a part of the list, when a later page fails', async () => {
    state.mock.tables.bank_inbox = many('new')
    state.mock.control.inTransit = (table) => { if (table === 'bank_inbox') state.mock.control.failing.add('bank_inbox') }
    await expect(listNewInbox()).rejects.toMatchObject({ code: 'db_error' })
    state.mock.control.inTransit = null
  })

  it('never stores the inbox on the device', async () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem, removeItem: () => {}, key: () => null, length: 0, clear: () => {} })
    state.mock.tables.bank_inbox = many('new')
    await listNewInbox()
    expect(setItem).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
