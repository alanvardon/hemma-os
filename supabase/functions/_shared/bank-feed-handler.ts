// bank-feed request handler — plan 169, extracted from bank-feed/index.ts by
// plan 170 (F7). Månadsavslut's bank feed via Enable Banking (PSD2 AIS).
// AUTHENTICATED endpoint (verify_jwt = true in supabase/config.toml). The
// caller is resolved from their own JWT (anon-key client + auth.getUser); the
// service-role client is used ONLY for the bank_feed_* RPCs
// (20261203110000_bank_feed_rpc.sql), each of which is scoped to that user id.
//
//   POST {action:'list_banks', country:'SE'|'NO'}
//     → {banks:[{name, country, max_validity_days}]}
//   POST {action:'start', aspsp_name, country:'SE'|'NO', fronted_by:'a'|'b'}
//     → {url}            (browser goes there for BankID; returns to APP_ORIGIN/)
//        429 rate_limited when the caller already has five link attempts that
//        were neither completed nor expired (15 minutes).
//   POST {action:'complete', code, state}
//     → {linked:n, renewed:n, skipped:[{name, currency, reason:'currency'|'unavailable'}]}
//        Only SEK accounts are stored (D5). Zero SEK accounts → nothing stored
//        and the Enable Banking session is deleted again.
//        Consent renewal: an account whose identification_hash matches one the
//        caller already linked in their current household is re-pointed to the
//        new session (counted in `renewed`; same id, cursor, fronted_by, name
//        and inbox history). `linked` counts only NEW account rows. Previous
//        sessions left without accounts are revoked and deleted at Enable
//        Banking (best effort).
//   POST {action:'sync', account_id?}
//     → {accounts:[{id, inserted, pending, skipped, error?}]}
//        One account's failure never stops the others. The cursor moves only
//        after a fully paged fetch + insert. An account fetched successfully
//        less than 60 seconds ago is not fetched again: it is reported with
//        zero counts and no error.
//   POST {action:'disconnect', account_id}
//     → {removed_accounts:n}
//        Per SESSION (consent is per bank login): every account of that login
//        and their inbox rows go; imported monthend_items stay.
//
// Response errors (fixed set): 400 bad_request | invalid_state, 401
// unauthorized, 403 mfa_required, 404 not_found, 405 method_not_allowed,
// 413 too_large, 429 rate_limited, 502 bank_unavailable, 500 server_error.
// Per-account sync errors: consent_expired | bank_unavailable | server_error.
//
// Second factor (plan 170 F1): 403 mfa_required, for every action, when the
// caller has a verified authenticator factor and the session has not used it
// (the token's `aal` is not 'aal2'). A caller without a verified factor is
// never refused. The check comes before the body is read, so a refused
// `complete` leaves the state unused: the client retries with the same code
// and state once the user has entered a code from the app. The database has
// the same rule for reading the inbox directly
// (20261223210000_bank_feed_require_aal2.sql).
//
// Logging: ONLY the action, row ids (account ids), counts and fixed error
// codes/reasons (DB errors by SQLSTATE only). NEVER session ids, auth codes,
// state, tokens, keys, amounts, descriptions, account numbers or Enable
// Banking bodies.
//
// Runtime-agnostic on purpose: Web APIs only, no Deno globals and no
// esm.sh/npm imports, so Vitest in web/ tests the auth/dispatch path directly
// (web/src/lib/bank-feed-handler.test.ts). Everything that touches the
// runtime — environment, Supabase clients, the Enable Banking client — comes
// in through HandlerDeps; bank-feed/index.ts wires the real ones.
import { adminKey } from './salary-reminder-logic.ts'
import {
  BankFeedError,
  partitionAccounts,
  syncAccount,
  type AccountSyncResult,
  type EbClient,
  type EbClientConfig,
  type SyncableAccount,
} from './bank-feed-api.ts'

/** A Supabase RPC error; only `code` (SQLSTATE) is ever read or logged. */
export interface RpcError { code?: string }
export type RpcFn = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError | null }>

/** Shape of supabase-js `auth.getUser()`'s result, reduced to what is read. */
export interface GetUserResult {
  data: { user: { id?: string | null; factors?: { status?: string }[] | null } | null } | null
  error: unknown
}

export interface HandlerDeps {
  /** Environment lookup (Deno.env.get in production). Read per request. */
  env: (name: string) => string | undefined
  /** Resolve the caller from their JWT via Auth, using an anon-key client. */
  getUser: (jwt: string, cfg: { supabaseUrl: string; anonKey: string }) => Promise<GetUserResult>
  /** Bind the service-role RPC caller for one request. */
  rpc: (cfg: { supabaseUrl: string; serviceKey: string }) => RpcFn
  /** Build the Enable Banking client for one request. */
  eb: (cfg: Pick<EbClientConfig, 'appId' | 'privateKeyPem'>) => EbClient
}

const MAX_BODY_BYTES = 16 * 1024
const COUNTRIES = new Set(['SE', 'NO'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATE_RE = /^[0-9a-f]{64}$/
/** Raised by bank_feed_create_auth_state only for its cap on open attempts. */
const RATE_LIMITED_SQLSTATE = 'P0001'
const ACTIONS = new Set(['list_banks', 'start', 'complete', 'sync', 'disconnect'])

class HttpError extends Error {
  readonly status: number
  readonly body: Record<string, unknown>
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error))
    this.status = status
    this.body = body
  }
}
const BAD_REQUEST = () => new HttpError(400, { error: 'bad_request' })
const SERVER_ERROR = () => new HttpError(500, { error: 'server_error' })

function corsHeaders(appOrigin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': appOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  }
}

function respond(appOrigin: string, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(appOrigin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

// Read the body with a hard byte cap (Content-Length may be absent or lie).
async function readCappedBody(req: Request): Promise<string> {
  const declared = Number(req.headers.get('Content-Length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, { error: 'too_large' })
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      throw new HttpError(413, { error: 'too_large' })
    }
    chunks.push(value)
  }
  const buf = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) { buf.set(c, offset); offset += c.byteLength }
  return new TextDecoder().decode(buf)
}

function requireEnv(env: HandlerDeps['env'], name: string): string {
  const v = env(name)
  if (!v) {
    console.error(`bank-feed: missing config ${name}`)
    throw SERVER_ERROR()
  }
  return v
}

/** Log an RPC failure by SQLSTATE only (messages/details can carry values). */
function dbFail(action: string, rpc: string, error: { code?: string }): never {
  console.error(`bank-feed: ${action} ${rpc} failed: ${error.code ?? 'unknown'}`)
  throw SERVER_ERROR()
}

/** An Enable Banking failure on an app-level call → HTTP error. */
function ebFail(action: string, err: unknown): never {
  if (err instanceof BankFeedError) {
    console.error(`bank-feed: ${action} enable banking ${err.code} (${err.reason})`)
    throw err.code === 'bank_unavailable'
      ? new HttpError(502, { error: 'bank_unavailable' })
      : SERVER_ERROR()
  }
  throw err
}

/**
 * One claim from a JWT's payload, or null when the token can't be read or has
 * no such claim. It does NOT check the signature: call it only with a token
 * that Auth has already accepted (getUser).
 */
function jwtClaim(jwt: string, name: string): unknown {
  try {
    const parts = jwt.split('.')
    if (parts.length !== 3) return null
    const binary = atob(parts[1].replaceAll('-', '+').replaceAll('_', '/'))
    const text = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))
    const claims: unknown = JSON.parse(text)
    if (!claims || typeof claims !== 'object') return null
    return (claims as Record<string, unknown>)[name] ?? null
  } catch {
    return null
  }
}

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null
}

function randomStateHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

interface Ctx {
  userId: string
  db: { rpc: RpcFn }
  eb: EbClient
  appOrigin: string
}

async function listBanks(ctx: Ctx, p: Record<string, unknown>) {
  const country = typeof p.country === 'string' && COUNTRIES.has(p.country) ? p.country : null
  if (!country) throw BAD_REQUEST()
  const banks = await ctx.eb.listAspsps(country).catch((e) => ebFail('list_banks', e))
  console.log(`bank-feed: list_banks ${country} → ${banks.length}`)
  return { banks: banks.map(({ name, country, max_validity_days }) => ({ name, country, max_validity_days })) }
}

async function start(ctx: Ctx, p: Record<string, unknown>) {
  const aspspName = str(p.aspsp_name, 200)
  const country = typeof p.country === 'string' && COUNTRIES.has(p.country) ? p.country : null
  const frontedBy = p.fronted_by === 'a' || p.fronted_by === 'b' ? p.fronted_by : null
  if (!aspspName || !country || !frontedBy) throw BAD_REQUEST()

  // The bank must exist in Enable Banking's list; its maximum consent sets
  // valid_until (capped at 180 days).
  const banks = await ctx.eb.listAspsps(country).catch((e) => ebFail('start', e))
  const bank = banks.find((b) => b.name === aspspName && b.country === country)
  if (!bank) throw BAD_REQUEST()

  const state = randomStateHex()
  const { error } = await ctx.db.rpc('bank_feed_create_auth_state', {
    p_user_id: ctx.userId,
    p_state: state,
    p_aspsp_name: bank.name,
    p_aspsp_country: bank.country,
    p_fronted_by: frontedBy,
  })
  if (error?.code === RATE_LIMITED_SQLSTATE) {
    console.error('bank-feed: start refused: rate_limited')
    throw new HttpError(429, { error: 'rate_limited' })
  }
  if (error) dbFail('start', 'create_auth_state', error)

  const { url } = await ctx.eb
    .startAuth({
      aspspName: bank.name,
      country: bank.country,
      state,
      // Root, not a /callback path: production hosting has no SPA fallback.
      redirectUrl: `${ctx.appOrigin}/`,
      maxConsentSeconds: bank.max_validity_seconds,
    })
    .catch((e) => ebFail('start', e))
  console.log('bank-feed: start → redirect issued')
  return { url }
}

interface ConsumedState { household_id: string; aspsp_name: string | null; aspsp_country: string | null; fronted_by: string | null }

async function bestEffortDeleteSession(ctx: Ctx, action: string, sessionId: string) {
  try {
    await ctx.eb.deleteSession(sessionId)
  } catch (err) {
    const code = err instanceof BankFeedError ? `${err.code} (${err.reason})` : 'unknown'
    console.error(`bank-feed: ${action} remote session delete failed: ${code}`)
  }
}

async function complete(ctx: Ctx, p: Record<string, unknown>) {
  const code = str(p.code, 2048)
  const state = typeof p.state === 'string' && STATE_RE.test(p.state) ? p.state : null
  if (!code || !state) throw BAD_REQUEST()

  // Single use, the caller's own, unexpired, same household. Every failure
  // looks the same to the client.
  const { data, error } = await ctx.db.rpc('bank_feed_consume_auth_state', { p_user_id: ctx.userId, p_state: state })
  if (error) dbFail('complete', 'consume_auth_state', error)
  const row = (Array.isArray(data) ? data[0] : null) as ConsumedState | null
  if (!row) throw new HttpError(400, { error: 'invalid_state' })
  if (!row.aspsp_name || !row.aspsp_country || (row.fronted_by !== 'a' && row.fronted_by !== 'b')) {
    console.error('bank-feed: complete state row incomplete')
    throw SERVER_ERROR()
  }

  const session = await ctx.eb.createSession(code).catch((e) => ebFail('complete', e))
  const { link, skipped } = partitionAccounts(session.accounts, row.aspsp_name)

  if (link.length === 0) {
    // Nothing usable (e.g. only NOK accounts): keep no consent around.
    await bestEffortDeleteSession(ctx, 'complete', session.sessionId)
    console.log(`bank-feed: complete → linked 0 renewed 0 skipped ${skipped.length}`)
    return { linked: 0, renewed: 0, skipped }
  }

  // Accounts without an identification_hash always become new rows. That is
  // not a double-charge path: the re-offered transactions go through triage,
  // where flagDuplicates pre-excludes rows matching already-imported items.
  const { data: created, error: insertError } = await ctx.db.rpc('bank_feed_create_session', {
    p_user_id: ctx.userId,
    p_eb_session_id: session.sessionId,
    p_aspsp_name: row.aspsp_name,
    p_aspsp_country: row.aspsp_country,
    p_valid_until: session.validUntil,
    p_fronted_by: row.fronted_by,
    p_accounts: link,
  })
  if (insertError) {
    // Nothing was stored (the RPC is atomic): revoke the consent we just got.
    await bestEffortDeleteSession(ctx, 'complete', session.sessionId)
    dbFail('complete', 'create_session', insertError)
  }
  const result = parseCreateSession(created)
  if (!result) {
    console.error('bank-feed: complete create_session returned an unexpected shape')
    throw SERVER_ERROR()
  }
  // The stale sessions are already revoked locally; the remote revoke is best
  // effort, as in disconnect.
  for (const staleId of result.stale_eb_session_ids) await bestEffortDeleteSession(ctx, 'complete', staleId)
  console.log(
    `bank-feed: complete → linked ${result.linked_new} renewed ${result.renewed} ` +
      `stale ${result.stale_eb_session_ids.length} skipped ${skipped.length}`,
  )
  return { linked: result.linked_new, renewed: result.renewed, skipped }
}

interface CreateSessionResult { linked_new: number; renewed: number; stale_eb_session_ids: string[] }

function parseCreateSession(v: unknown): CreateSessionResult | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const ids = o.stale_eb_session_ids
  if (!Number.isInteger(o.linked_new) || !Number.isInteger(o.renewed) || !Array.isArray(ids)) return null
  if (!ids.every((id) => typeof id === 'string' && id.length > 0)) return null
  return { linked_new: o.linked_new as number, renewed: o.renewed as number, stale_eb_session_ids: ids as string[] }
}

interface SyncRow extends SyncableAccount {
  eb_session_id: string
  /** Successfully fetched in the last 60 seconds. Absent before migration
      20261223010000, which means false. */
  synced_recently?: boolean
}

async function sync(ctx: Ctx, p: Record<string, unknown>) {
  let accountId: string | null = null
  if (p.account_id !== undefined && p.account_id !== null) {
    if (typeof p.account_id !== 'string' || !UUID_RE.test(p.account_id)) throw BAD_REQUEST()
    accountId = p.account_id
  }

  const { data, error } = await ctx.db.rpc('bank_feed_syncable_accounts', {
    p_user_id: ctx.userId,
    p_account_id: accountId,
  })
  if (error) dbFail('sync', 'syncable_accounts', error)
  const accounts = (Array.isArray(data) ? data : []) as SyncRow[]
  if (accountId && accounts.length === 0) throw new HttpError(404, { error: 'not_found' })

  const today = todayUtc()
  const results: AccountSyncResult[] = []
  // Sequential: two people's handful of cards; keeps load on the bank low.
  for (const acc of accounts) {
    // Banks limit how often a consent may be used, so a repeated sync does not
    // reach the bank again. A failed fetch never sets this flag.
    if (acc.synced_recently === true) {
      console.log(`bank-feed: sync account ${acc.id} not fetched: synced recently`)
      results.push({ id: acc.id, inserted: 0, pending: 0, skipped: 0 })
      continue
    }
    const result = await syncAccount(acc, {
      fetchTransactions: (uid, dateFrom) => ctx.eb.fetchTransactionsAllPages(uid, dateFrom),
      insertInbox: async (id, drafts) => {
        const { data: n, error: e } = await ctx.db.rpc('bank_feed_insert_inbox', {
          p_user_id: ctx.userId,
          p_account_id: id,
          p_rows: drafts,
        })
        if (e) {
          console.error(`bank-feed: sync insert_inbox failed account ${id}: ${e.code ?? 'unknown'}`)
          throw e
        }
        return Number(n)
      },
      recordSync: async (id, syncedThrough, code) => {
        const { error: e } = await ctx.db.rpc('bank_feed_record_sync', {
          p_user_id: ctx.userId,
          p_account_id: id,
          p_synced_through: syncedThrough,
          p_error: code,
        })
        if (e) {
          console.error(`bank-feed: sync record_sync failed account ${id}: ${e.code ?? 'unknown'}`)
          throw e
        }
      },
      today,
      nowMs: Date.now(),
    })
    console.log(
      `bank-feed: sync account ${result.id} inserted ${result.inserted} pending ${result.pending} skipped ${result.skipped}` +
        (result.error ? ` error ${result.error}` : ''),
    )
    results.push(result)
  }
  return { accounts: results }
}

async function disconnect(ctx: Ctx, p: Record<string, unknown>) {
  if (typeof p.account_id !== 'string' || !UUID_RE.test(p.account_id)) throw BAD_REQUEST()
  const { data, error } = await ctx.db.rpc('bank_feed_disconnect', { p_user_id: ctx.userId, p_account_id: p.account_id })
  if (error) dbFail('disconnect', 'disconnect', error)
  const row = (Array.isArray(data) ? data[0] : null) as { eb_session_id: string; removed_accounts: number } | null
  if (!row) throw new HttpError(404, { error: 'not_found' })

  // Local revoke already happened; the remote revoke is best effort.
  await bestEffortDeleteSession(ctx, 'disconnect', row.eb_session_id)
  console.log(`bank-feed: disconnect account ${p.account_id} → removed ${row.removed_accounts}`)
  return { removed_accounts: Number(row.removed_accounts) }
}

export async function handleRequest(req: Request, deps: HandlerDeps): Promise<Response> {
  const appOriginRaw = deps.env('APP_ORIGIN')
  if (!appOriginRaw) {
    console.error('bank-feed: missing config APP_ORIGIN')
    return new Response(JSON.stringify({ error: 'server_error' }), {
      status: 500, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  }
  const appOrigin = appOriginRaw.replace(/\/$/, '')

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(appOrigin) })

  let action = 'unknown'
  try {
    if (req.method !== 'POST') throw new HttpError(405, { error: 'method_not_allowed' })

    // Who is calling: their JWT, checked against Auth (not only the gateway).
    const jwt = /^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1]?.trim()
    if (!jwt) throw new HttpError(401, { error: 'unauthorized' })
    const supabaseUrl = requireEnv(deps.env, 'SUPABASE_URL')
    const anonKey = requireEnv(deps.env, 'SUPABASE_ANON_KEY')
    const { data: userData, error: userError } = await deps.getUser(jwt, { supabaseUrl, anonKey })
    if (userError || !userData?.user?.id) throw new HttpError(401, { error: 'unauthorized' })
    const userId = userData.user.id

    // Anything but exactly 'aal2' is refused, also a token that can't be read.
    const enrolled = (userData.user.factors ?? []).some((f) => f.status === 'verified')
    if (enrolled && jwtClaim(jwt, 'aal') !== 'aal2') {
      console.error('bank-feed: refused: mfa_required')
      throw new HttpError(403, { error: 'mfa_required' })
    }

    const raw = await readCappedBody(req)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw BAD_REQUEST()
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw BAD_REQUEST()
    const payload = body as Record<string, unknown>
    if (typeof payload.action !== 'string' || !ACTIONS.has(payload.action)) throw BAD_REQUEST()
    action = payload.action

    // Secrets are read per call so a rotation needs no redeploy.
    const serviceKey = adminKey({
      SUPABASE_SECRET_KEYS: deps.env('SUPABASE_SECRET_KEYS'),
      SUPABASE_SERVICE_ROLE_KEY: deps.env('SUPABASE_SERVICE_ROLE_KEY'),
    })
    if (!serviceKey) {
      console.error('bank-feed: missing config SUPABASE_SECRET_KEYS')
      throw SERVER_ERROR()
    }
    const appId = requireEnv(deps.env, 'ENABLE_BANKING_APP_ID')
    const privateKeyPem = requireEnv(deps.env, 'ENABLE_BANKING_PRIVATE_KEY')

    const ctx: Ctx = {
      userId,
      appOrigin,
      db: { rpc: deps.rpc({ supabaseUrl, serviceKey }) },
      eb: deps.eb({ appId, privateKeyPem }),
    }

    const result =
      action === 'list_banks' ? await listBanks(ctx, payload)
      : action === 'start' ? await start(ctx, payload)
      : action === 'complete' ? await complete(ctx, payload)
      : action === 'sync' ? await sync(ctx, payload)
      : await disconnect(ctx, payload)
    return respond(appOrigin, 200, result)
  } catch (err) {
    if (err instanceof HttpError) return respond(appOrigin, err.status, err.body)
    const what = err instanceof BankFeedError ? `${err.code} (${err.reason})` : err instanceof Error ? err.name : 'unknown'
    console.error(`bank-feed: ${action} unexpected error: ${what}`)
    return respond(appOrigin, 500, { error: 'server_error' })
  }
}
