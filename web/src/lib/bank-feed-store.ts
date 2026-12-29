// bank-feed-store.ts — client side of plan 169 (bank feed → Månadsavslut).
//
// Reads go straight to the RLS-guarded tables (bank_accounts is household-
// readable, bank_inbox is user-private); everything that talks to the bank
// goes through the `bank-feed` Edge Function. Nothing here swallows an error:
// every failure throws a BankFeedClientError carrying the server's fixed error
// code, so callers can show the user what actually went wrong.
import { supabase } from './supabase'
import { fetchAllRows } from './cloud-read'
import { readLeftCounts } from './month-end-page'
import { needsCode } from './second-factor'
import { secondFactorProblem } from './second-factor-error'

export type BankCountry = 'SE' | 'NO'
export type BankPerson = 'a' | 'b'

export interface BankAccount {
  id: string
  user_id: string
  household_id: string
  display_name: string
  masked_identifier: string | null
  currency: string
  fronted_by: BankPerson
  synced_through: string | null
  last_sync_at: string | null
  last_sync_error: string | null
  /** Bank and consent expiry of the linking session (non-secret copies, written
      server-side). Null when unknown; renewal then falls back to picking a bank. */
  aspsp_name: string | null
  aspsp_country: BankCountry | null
  consent_valid_until: string | null
}

export interface InboxRow {
  id: string
  account_id: string
  date_purchased: string
  description: string
  /** Positive = spend, negative = refund (same sign as TriageRow.charge). */
  charge: number
  frontedBy: BankPerson
  accountName: string
}

export interface BankInfo { name: string; country: BankCountry; max_validity_days: number }
export interface SkippedAccount { name: string; currency: string; reason: 'currency' | 'unavailable' }
export interface CompleteResult { linked: number; renewed: number; skipped: SkippedAccount[] }
export type SyncAccountError = 'consent_expired' | 'bank_unavailable' | 'server_error'
export interface SyncAccountResult { id: string; inserted: number; pending: number; skipped: number; error?: SyncAccountError }

export type BankFeedErrorCode =
  | 'bad_request' | 'invalid_state' | 'unauthorized' | 'not_found' | 'too_large'
  | 'bank_unavailable' | 'server_error'
  | 'rate_limited' // too many link attempts still open; they expire after 15 minutes
  | 'mfa_required' // this session has to enter a code from the authenticator app first
  | 'network'   // the request never reached the function (offline, relay failure)
  | 'db_error'  // a direct table read/write failed
  | 'unknown'

const FUNCTION_CODES: ReadonlySet<string> = new Set([
  'bad_request', 'invalid_state', 'unauthorized', 'not_found', 'too_large', 'bank_unavailable', 'server_error',
  'rate_limited', 'mfa_required',
])

export class BankFeedClientError extends Error {
  readonly code: BankFeedErrorCode
  constructor(code: BankFeedErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'BankFeedClientError'
    this.code = code
  }
}

interface InvokeErrorLike { name?: string; message?: string; context?: unknown }

// supabase-js reports a non-2xx function response as FunctionsHttpError whose
// `context` is the raw Response; the server's fixed code is in the JSON body.
async function toFunctionError(error: InvokeErrorLike): Promise<BankFeedClientError> {
  const ctx = error.context as { json?: () => Promise<unknown>; status?: number } | undefined
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = await ctx.json() as { error?: unknown } | null
      const code = body && typeof body.error === 'string' ? body.error : ''
      if (FUNCTION_CODES.has(code)) return new BankFeedClientError(code as BankFeedErrorCode)
    } catch { /* unreadable body: fall through */ }
    return new BankFeedClientError('unknown', `bank-feed http ${ctx.status ?? '?'}`)
  }
  // FunctionsFetchError / FunctionsRelayError: the function was never reached.
  return new BankFeedClientError('network', error.message)
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('bank-feed', { body })
  if (error) throw await toFunctionError(error as InvokeErrorLike)
  if (data == null) throw new BankFeedClientError('unknown', 'bank-feed: empty response')
  return data
}

export async function listBanks(country: BankCountry): Promise<BankInfo[]> {
  const res = await invoke<{ banks: BankInfo[] }>({ action: 'list_banks', country })
  return Array.isArray(res.banks) ? res.banks : []
}

export async function startLink(args: { aspsp_name: string; country: BankCountry; fronted_by: BankPerson }): Promise<string> {
  const res = await invoke<{ url: string }>({ action: 'start', ...args })
  if (typeof res.url !== 'string' || !res.url) throw new BankFeedClientError('unknown', 'bank-feed: missing url')
  return res.url
}

export async function completeLink(code: string, state: string): Promise<CompleteResult> {
  const res = await invoke<Partial<CompleteResult>>({ action: 'complete', code, state })
  return {
    linked: Number(res.linked) || 0,
    renewed: Number(res.renewed) || 0,
    skipped: Array.isArray(res.skipped) ? res.skipped : [],
  }
}

export async function syncBanks(accountId?: string): Promise<SyncAccountResult[]> {
  const res = await invoke<{ accounts: SyncAccountResult[] }>({ action: 'sync', ...(accountId ? { account_id: accountId } : {}) })
  return Array.isArray(res.accounts) ? res.accounts : []
}

/** Disconnects the whole bank login the account belongs to. */
export async function disconnectBank(accountId: string): Promise<number> {
  const res = await invoke<{ removed_accounts: number }>({ action: 'disconnect', account_id: accountId })
  return Number(res.removed_accounts) || 0
}

// ── Direct table access (RLS-guarded) ────────────────────────────────────────

function dbError(message: string | undefined): BankFeedClientError {
  return new BankFeedClientError('db_error', message)
}

export async function currentUserId(): Promise<string | null> {
  const { data, error } = await supabase.auth.getUser()
  if (error) throw dbError(error.message)
  return data.user?.id ?? null
}

/** Throws `mfa_required` if this session has to enter a code before it may see
    bank purchases (plan 170). The database hides `bank_inbox` from it WITHOUT an
    error, so every use of that table asks here first: otherwise "you need a code"
    would look like "nothing new", or like a decision that was saved. */
export async function requireBankAccess(): Promise<void> {
  let needed: boolean
  try {
    needed = await needsCode()
  } catch (error) {
    // Not knowing is an error of its own, never "no code needed".
    const problem = secondFactorProblem(error)
    throw new BankFeedClientError(problem === 'network' ? 'network' : problem === 'signedOut' ? 'unauthorized' : 'unknown', 'second factor check failed')
  }
  if (needed) throw new BankFeedClientError('mfa_required')
}

const asPerson = (v: unknown): BankPerson => (v === 'b' ? 'b' : 'a')

function toAccount(r: Record<string, unknown>): BankAccount {
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    household_id: String(r.household_id),
    display_name: typeof r.display_name === 'string' ? r.display_name : '',
    masked_identifier: typeof r.masked_identifier === 'string' ? r.masked_identifier : null,
    currency: typeof r.currency === 'string' ? r.currency : 'SEK',
    fronted_by: asPerson(r.fronted_by),
    synced_through: typeof r.synced_through === 'string' ? r.synced_through : null,
    last_sync_at: typeof r.last_sync_at === 'string' ? r.last_sync_at : null,
    last_sync_error: typeof r.last_sync_error === 'string' ? r.last_sync_error : null,
    aspsp_name: typeof r.aspsp_name === 'string' && r.aspsp_name ? r.aspsp_name : null,
    aspsp_country: r.aspsp_country === 'SE' || r.aspsp_country === 'NO' ? r.aspsp_country : null,
    consent_valid_until: typeof r.consent_valid_until === 'string' ? r.consent_valid_until : null,
  }
}

/** The columns a client may read. The database grants exactly these (migration
    20261223010000_bank_feed_hardening.sql); '*' or any other column is refused
    with "permission denied". Adding one here needs a new grant as well. */
export const BANK_ACCOUNT_COLUMNS =
  'id, user_id, household_id, display_name, masked_identifier, currency, fronted_by, synced_through, last_sync_at, last_sync_error, aspsp_name, aspsp_country, consent_valid_until, created_at, updated_at'

export async function listBankAccounts(): Promise<BankAccount[]> {
  const { data, error } = await supabase.from('bank_accounts').select(BANK_ACCOUNT_COLUMNS).order('created_at', { ascending: true })
  if (error) throw dbError(error.message)
  return ((data ?? []) as Record<string, unknown>[]).map(toAccount)
}

/** The caller's undecided inbox rows, oldest purchase first, each carrying the
    owning account's person (`frontedBy`) so triage needs no second lookup. */
export async function listNewInbox(): Promise<InboxRow[]> {
  await requireBankAccess()
  const [accounts, res] = await Promise.all([
    listBankAccounts(),
    fetchAllRows('bank_inbox', { eq: ['state', 'new'] }),
  ])
  if (!res.data) throw dbError(res.error?.message)
  const byId = new Map(accounts.map(a => [a.id, a]))
  const rows: (InboxRow & { created: string })[] = []
  for (const r of res.data) {
    const account = byId.get(String(r.account_id))
    const charge = Number(r.charge)
    // The FK, the NOT NULL columns and the charge <> 0 CHECK make these
    // unreachable; skipping (never guessing a person/amount) is the safe fallback.
    if (!account || !Number.isFinite(charge) || charge === 0 || typeof r.date_purchased !== 'string') continue
    rows.push({
      id: String(r.id), account_id: account.id, date_purchased: r.date_purchased,
      description: typeof r.description === 'string' ? r.description : '',
      charge, frontedBy: account.fronted_by, accountName: account.display_name,
      created: typeof r.created_at === 'string' ? r.created_at : '',
    })
  }
  rows.sort((x, y) => x.date_purchased.localeCompare(y.date_purchased) || x.created.localeCompare(y.created))
  return rows.map(({ created: _created, ...row }) => row)
}

/** How many purchases the other person in the household has left to sort, by month
    (YYYY-MM). Only the numbers: the database never tells which they are. Null when
    it doesn't tell at all, e.g. before this session has entered a code. */
export async function partnerLeft(): Promise<Readonly<Record<string, number>> | null> {
  const { data, error } = await supabase.rpc('bank_left_to_sort')
  if (error) throw dbError(error.message)
  return readLeftCounts(data)
}

/** A bank row the caller has decided about. */
export interface DecidedRow extends InboxRow { decided_at: string }

/** The caller's decided inbox rows, each with its account's person: to learn which
    merchants are left out of the split, and to show what happened to a purchase.
    Rows of an unknown account are left out rather than given a guessed person. */
export async function listDecidedInbox(state: 'imported' | 'dismissed'): Promise<DecidedRow[]> {
  await requireBankAccess()
  const [accounts, res] = await Promise.all([
    listBankAccounts(),
    fetchAllRows('bank_inbox', { columns: 'id, account_id, date_purchased, description, charge, decided_at', eq: ['state', state] }),
  ])
  if (!res.data) throw dbError(res.error?.message)
  const byId = new Map(accounts.map(a => [a.id, a]))
  const rows: DecidedRow[] = []
  for (const r of res.data) {
    const account = byId.get(String(r.account_id))
    const charge = Number(r.charge)
    if (!account || !Number.isFinite(charge) || typeof r.date_purchased !== 'string') continue
    rows.push({
      id: String(r.id), account_id: account.id, date_purchased: r.date_purchased,
      description: typeof r.description === 'string' ? r.description : '',
      charge, frontedBy: account.fronted_by, accountName: account.display_name,
      decided_at: typeof r.decided_at === 'string' ? r.decided_at : '',
    })
  }
  return rows
}

/** The ids go in the address of the request. The server took 220 and refused 250 (414). */
const IDS_PER_REQUEST = 100

/** After an error, the rows from there on are still new. */
export async function markInbox(ids: string[], state: 'imported' | 'dismissed'): Promise<void> {
  if (!ids.length) return
  await requireBankAccess()
  // The table CHECK ties decided_at to state, so a decision always stamps it.
  const decided_at = new Date().toISOString()
  for (let start = 0; start < ids.length; start += IDS_PER_REQUEST) {
    const { error } = await supabase.from('bank_inbox')
      .update({ state, decided_at })
      .in('id', ids.slice(start, start + IDS_PER_REQUEST)).eq('state', 'new')
    if (error) throw dbError(error.message)
  }
}

/** Changes a decision that is made. The row is never undecided in between. */
export async function redecideInbox(id: string, state: 'imported' | 'dismissed'): Promise<void> {
  await requireBankAccess()
  const { error } = await supabase.from('bank_inbox')
    .update({ state, decided_at: new Date().toISOString() })
    .in('id', [id]).in('state', ['imported', 'dismissed'])
  if (error) throw dbError(error.message)
}

/** Undo of a decision: the rows are undecided again. Those that already are don't change. */
export async function restoreInbox(ids: string[]): Promise<void> {
  if (!ids.length) return
  await requireBankAccess()
  for (let start = 0; start < ids.length; start += IDS_PER_REQUEST) {
    const { error } = await supabase.from('bank_inbox')
      .update({ state: 'new', decided_at: null })
      .in('id', ids.slice(start, start + IDS_PER_REQUEST)).in('state', ['imported', 'dismissed'])
    if (error) throw dbError(error.message)
  }
}

export async function updateBankAccount(id: string, patch: { display_name?: string; fronted_by?: BankPerson }): Promise<void> {
  // RLS silently filters a row the caller does not own, so ask for the row back
  // and treat "nothing updated" as a failure instead of a phantom success.
  const { data, error } = await supabase.from('bank_accounts').update(patch).eq('id', id).select('id')
  if (error) throw dbError(error.message)
  if (!Array.isArray(data) || data.length === 0) throw new BankFeedClientError('not_found', 'bank account not updated')
}
