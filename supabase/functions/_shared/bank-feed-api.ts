// Enable Banking client + sync orchestration for plan 169's bank-feed Edge
// Function. Runtime-agnostic on purpose: Web APIs only (fetch, crypto.subtle,
// AbortSignal, TextEncoder, btoa) and no esm.sh/Deno imports, so Vitest in
// web/ tests it directly (web/src/lib/bank-feed-api.test.ts). `fetch` and the
// clock are injectable.
//
// Every Enable Banking payload is UNTRUSTED: it is shape-checked here and only
// the fields we use are passed on. Errors surface as BankFeedError with one of
// three fixed codes plus a fixed, value-free `reason` that is safe to log:
//   consent_expired   account-scoped call got 401/403 or a session error code
//                     (EXPIRED/CLOSED/REVOKED_SESSION, SESSION_DOES_NOT_EXIST),
//                     or the stored valid_until has passed (no call made)
//   bank_unavailable  5xx, 408, 429, ASPSP_* errors, timeout, network failure
//   server_error      anything else: our key/JWT, malformed or oversized
//                     responses, the page cap, 4xx on app-level calls
// Never put an EB body, session id, code, state, token, amount or account
// number in an error message.
import { mapTransaction, nextDateFrom, type EbTransaction, type InboxDraft } from './bank-feed-logic.ts'

export const EB_BASE_URL = 'https://api.enablebanking.com'
export const JWT_MAX_TTL_SECONDS = 3600
export const DEFAULT_TIMEOUT_MS = 20_000
export const DEFAULT_MAX_PAGES = 50
export const MAX_CONSENT_DAYS = 180
const MAX_RESPONSE_CHARS = 5 * 1024 * 1024
const DAY_SECONDS = 86_400
const INBOX_CHUNK = 500

export type BankFeedErrorCode = 'consent_expired' | 'bank_unavailable' | 'server_error'

export class BankFeedError extends Error {
  readonly code: BankFeedErrorCode
  /** Fixed, value-free token (e.g. 'http 503', 'timeout') — safe to log. */
  readonly reason: string
  constructor(code: BankFeedErrorCode, reason: string) {
    super(`${code} (${reason})`)
    this.name = 'BankFeedError'
    this.code = code
    this.reason = reason
  }
}

// ── JWT (RS256 via Web Crypto) ──────────────────────────────────────────────

function base64UrlFromBytes(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlFromJson(value: unknown): string {
  return base64UrlFromBytes(new TextEncoder().encode(JSON.stringify(value)))
}

/** PKCS#8 PEM → DER bytes. Tolerates literal "\n" escapes from secret stores. */
export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '')
  if (!body || !/^[A-Za-z0-9+/]+=*$/.test(body)) throw new BankFeedError('server_error', 'bad key')
  const bin = atob(body)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function importPrivateKey(pem: string): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey(
      'pkcs8',
      pemToDer(pem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    )
  } catch {
    throw new BankFeedError('server_error', 'bad key')
  }
}

/** Enable Banking application JWT. exp − iat = ttlSeconds (≤ 3600). */
export async function signJwt(
  appId: string,
  key: CryptoKey,
  nowMs: number,
  ttlSeconds: number = JWT_MAX_TTL_SECONDS,
): Promise<string> {
  if (!(ttlSeconds > 0 && ttlSeconds <= JWT_MAX_TTL_SECONDS)) throw new BankFeedError('server_error', 'bad jwt ttl')
  const iat = Math.floor(nowMs / 1000)
  const header = base64UrlFromJson({ typ: 'JWT', alg: 'RS256', kid: appId })
  const body = base64UrlFromJson({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + ttlSeconds })
  const signingInput = `${header}.${body}`
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput))
  return `${signingInput}.${base64UrlFromBytes(new Uint8Array(sig))}`
}

// ── Pure helpers ────────────────────────────────────────────────────────────

/** Consent end for POST /auth: now + min(bank maximum, 180 days). */
export function consentValidUntil(nowMs: number, maxConsentSeconds: number): string {
  const seconds = Math.min(maxConsentSeconds, MAX_CONSENT_DAYS * DAY_SECONDS)
  return new Date(nowMs + seconds * 1000).toISOString()
}

/** '•••• ' + the last four digits of an account identifier, or null. */
export function maskIdentifier(identification: string | null | undefined): string | null {
  if (typeof identification !== 'string') return null
  const digits = identification.replace(/\D/g, '')
  return digits ? `•••• ${digits.slice(-4)}` : null
}

function nonEmpty(s: unknown, max = 200): string | null {
  if (typeof s !== 'string') return null
  const t = s.replace(/\s+/g, ' ').trim()
  if (!t) return null
  return Array.from(t).slice(0, max).join('').trim()
}

// ── Response shapes (validated) ─────────────────────────────────────────────

export interface Aspsp { name: string; country: string; max_validity_days: number; max_validity_seconds: number }

export interface EbAccount {
  uid: string | null
  currency: string | null
  /** Bank product name or PSU description; never the holder's name. */
  label: string | null
  identification: string | null
  /**
   * Enable Banking's primary `identification_hash`: an opaque hash of the
   * account number that stays the same across sessions, so a consent renewal
   * (new session, new uid) can be matched to the account already linked.
   * Null when absent or malformed.
   */
  identificationHash: string | null
}

export interface EbSession { sessionId: string; validUntil: string; accounts: EbAccount[] }

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function parseAspsps(json: unknown): Aspsp[] {
  if (!isObject(json) || !Array.isArray(json.aspsps)) throw new BankFeedError('server_error', 'invalid response')
  const out: Aspsp[] = []
  for (const a of json.aspsps) {
    if (!isObject(a)) continue
    const name = nonEmpty(a.name)
    const country = typeof a.country === 'string' ? a.country : null
    const max = a.maximum_consent_validity
    if (!name || !country || typeof max !== 'number' || !Number.isInteger(max) || max <= 0) continue
    out.push({ name, country, max_validity_days: Math.floor(max / DAY_SECONDS), max_validity_seconds: max })
  }
  return out
}

export const MAX_IDENTIFICATION_HASH_CHARS = 256

/** A usable identification_hash: a non-empty string of at most 256 chars. */
export function parseIdentificationHash(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_IDENTIFICATION_HASH_CHARS ? v : null
}

function parseAccount(a: unknown): EbAccount | null {
  if (!isObject(a)) return null
  const accountId = isObject(a.account_id) ? a.account_id : {}
  const other = isObject(accountId.other) ? accountId.other : {}
  const identification =
    typeof accountId.iban === 'string' ? accountId.iban
    : typeof other.identification === 'string' ? other.identification
    : null
  return {
    uid: typeof a.uid === 'string' && a.uid ? a.uid : null,
    currency: typeof a.currency === 'string' ? a.currency : null,
    label: nonEmpty(a.product) ?? nonEmpty(a.details),
    identification,
    identificationHash: parseIdentificationHash(a.identification_hash),
  }
}

function parseSession(json: unknown): EbSession {
  if (!isObject(json)) throw new BankFeedError('server_error', 'invalid response')
  const sessionId = typeof json.session_id === 'string' && json.session_id ? json.session_id : null
  const access = isObject(json.access) ? json.access : {}
  const validMs = typeof access.valid_until === 'string' ? Date.parse(access.valid_until) : NaN
  if (!sessionId || !Number.isFinite(validMs) || !Array.isArray(json.accounts)) {
    throw new BankFeedError('server_error', 'invalid response')
  }
  return {
    sessionId,
    validUntil: new Date(validMs).toISOString(),
    accounts: json.accounts.map(parseAccount).filter((a): a is EbAccount => a !== null),
  }
}

// ── Linking (D5: SEK only) ──────────────────────────────────────────────────

export interface AccountToLink {
  eb_account_uid: string
  display_name: string
  masked_identifier: string | null
  currency: 'SEK'
  /**
   * Renewal match key (see EbAccount.identificationHash). Null → the account
   * is linked as a new row, exactly as before renewal matching existed.
   */
  identification_hash: string | null
}
export interface SkippedAccount { name: string; currency: string | null; reason: 'currency' | 'unavailable' }

/**
 * Split a new session's accounts into SEK accounts to store and the rest.
 * A hash shared by two accounts of the same session cannot identify either,
 * so it is dropped for both (they link as new rows instead of failing the
 * whole session on the per-user unique index).
 */
export function partitionAccounts(accounts: EbAccount[], aspspName: string): { link: AccountToLink[]; skipped: SkippedAccount[] } {
  const link: AccountToLink[] = []
  const skipped: SkippedAccount[] = []
  const fallback = nonEmpty(aspspName) ?? 'Bankkonto'
  for (const a of accounts) {
    const name = a.label ?? fallback
    if (a.currency !== 'SEK') skipped.push({ name, currency: a.currency, reason: 'currency' })
    else if (!a.uid) skipped.push({ name, currency: a.currency, reason: 'unavailable' })
    else link.push({
      eb_account_uid: a.uid,
      display_name: name,
      masked_identifier: maskIdentifier(a.identification),
      currency: 'SEK',
      identification_hash: a.identificationHash,
    })
  }
  const seen = new Map<string, number>()
  for (const l of link) if (l.identification_hash) seen.set(l.identification_hash, (seen.get(l.identification_hash) ?? 0) + 1)
  for (const l of link) if (l.identification_hash && seen.get(l.identification_hash)! > 1) l.identification_hash = null
  return { link, skipped }
}

// ── HTTP client ─────────────────────────────────────────────────────────────

type Scope = 'app' | 'account'

const UNAVAILABLE_CODES = new Set(['ASPSP_ERROR', 'ASPSP_TIMEOUT', 'ASPSP_RATE_LIMIT_EXCEEDED'])
const SESSION_CODES = new Set(['EXPIRED_SESSION', 'CLOSED_SESSION', 'REVOKED_SESSION', 'SESSION_DOES_NOT_EXIST'])

/** HTTP status (+ EB's `error` code, if any) → fixed error code. */
export function mapHttpError(status: number, ebError: string | null, scope: Scope): BankFeedError {
  const reason = `http ${status}`
  if (status >= 500 || status === 408 || status === 429) return new BankFeedError('bank_unavailable', reason)
  if (ebError && UNAVAILABLE_CODES.has(ebError)) return new BankFeedError('bank_unavailable', reason)
  if (scope === 'account' && (status === 401 || status === 403 || (ebError !== null && SESSION_CODES.has(ebError)))) {
    return new BankFeedError('consent_expired', reason)
  }
  return new BankFeedError('server_error', reason)
}

export interface EbClientConfig {
  appId: string
  privateKeyPem: string
  fetch?: typeof fetch
  baseUrl?: string
  now?: () => number
  timeoutMs?: number
  maxPages?: number
}

export interface StartAuthInput {
  aspspName: string
  country: string
  state: string
  redirectUrl: string
  maxConsentSeconds: number
}

export interface EbClient {
  listAspsps(country: string): Promise<Aspsp[]>
  startAuth(input: StartAuthInput): Promise<{ url: string; validUntil: string }>
  createSession(code: string): Promise<EbSession>
  fetchTransactionsAllPages(accountUid: string, dateFrom: string): Promise<unknown[]>
  deleteSession(sessionId: string): Promise<void>
}

export function createEbClient(cfg: EbClientConfig): EbClient {
  const doFetch = cfg.fetch ?? fetch
  const baseUrl = (cfg.baseUrl ?? EB_BASE_URL).replace(/\/$/, '')
  const now = cfg.now ?? Date.now
  const timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxPages = cfg.maxPages ?? DEFAULT_MAX_PAGES
  let jwt: Promise<string> | null = null

  // One JWT per client; a client lives for one function invocation.
  function token(): Promise<string> {
    if (!jwt) jwt = importPrivateKey(cfg.privateKeyPem).then((key) => signJwt(cfg.appId, key, now()))
    return jwt
  }

  async function request(method: string, path: string, scope: Scope, body?: unknown): Promise<unknown> {
    const auth = await token()
    let res: Response
    let text: string
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${auth}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      text = await res.text()
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      throw new BankFeedError('bank_unavailable', name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network')
    }
    if (text.length > MAX_RESPONSE_CHARS) throw new BankFeedError('server_error', 'response too large')
    if (!res.ok) {
      let ebError: string | null = null
      try {
        const parsed: unknown = JSON.parse(text)
        if (isObject(parsed) && typeof parsed.error === 'string') ebError = parsed.error
      } catch { /* non-JSON error body: status alone decides */ }
      throw mapHttpError(res.status, ebError, scope)
    }
    if (method === 'DELETE' && text.trim() === '') return null
    try {
      return JSON.parse(text)
    } catch {
      throw new BankFeedError('server_error', 'invalid json')
    }
  }

  return {
    async listAspsps(country) {
      return parseAspsps(await request('GET', `/aspsps?${new URLSearchParams({ country })}`, 'app'))
    },

    async startAuth({ aspspName, country, state, redirectUrl, maxConsentSeconds }) {
      const validUntil = consentValidUntil(now(), maxConsentSeconds)
      const json = await request('POST', '/auth', 'app', {
        access: { valid_until: validUntil },
        aspsp: { name: aspspName, country },
        state,
        redirect_url: redirectUrl,
        psu_type: 'personal',
      })
      const url = isObject(json) && typeof json.url === 'string' ? json.url : null
      if (!url || !/^https:\/\//.test(url)) throw new BankFeedError('server_error', 'invalid response')
      return { url, validUntil }
    },

    async createSession(code) {
      return parseSession(await request('POST', '/sessions', 'app', { code }))
    },

    async fetchTransactionsAllPages(accountUid, dateFrom) {
      const all: unknown[] = []
      let continuationKey: string | null = null
      for (let page = 0; page < maxPages; page++) {
        const params = new URLSearchParams({ date_from: dateFrom })
        if (continuationKey) params.set('continuation_key', continuationKey)
        const json = await request('GET', `/accounts/${encodeURIComponent(accountUid)}/transactions?${params}`, 'account')
        if (!isObject(json) || !Array.isArray(json.transactions)) throw new BankFeedError('server_error', 'invalid response')
        all.push(...json.transactions)
        const next = json.continuation_key
        if (next === undefined || next === null || next === '') return all
        if (typeof next !== 'string') throw new BankFeedError('server_error', 'invalid response')
        continuationKey = next
      }
      // Still more pages: refuse rather than advance the cursor past data we
      // never read.
      throw new BankFeedError('server_error', 'page cap')
    },

    async deleteSession(sessionId) {
      await request('DELETE', `/sessions/${encodeURIComponent(sessionId)}`, 'account')
    },
  }
}

// ── Sync orchestration (one account) ────────────────────────────────────────

export interface SyncableAccount {
  id: string
  eb_account_uid: string
  currency: string
  synced_through: string | null
  valid_until: string
}

export interface SyncDeps {
  fetchTransactions(accountUid: string, dateFrom: string): Promise<unknown[]>
  /** Inserts drafts (on conflict do nothing); resolves to rows inserted. */
  insertInbox(accountId: string, drafts: InboxDraft[]): Promise<number>
  /** error null = full success: cursor → syncedThrough. Otherwise error only. */
  recordSync(accountId: string, syncedThrough: string | null, error: BankFeedErrorCode | null): Promise<void>
  today: string
  nowMs: number
}

export interface AccountSyncResult {
  id: string
  inserted: number
  /** PDNG rows: expected, not an error (D4); they arrive once booked. */
  pending: number
  /** Non-pending rows mapTransaction rejected (wrong currency, bad amount/date…). */
  skipped: number
  error?: BankFeedErrorCode
}

/**
 * Fetch every page since nextDateFrom(cursor), map, insert, and only after a
 * complete fetch + insert move the cursor to `today`. Any failure records the
 * error code and leaves the cursor, so the retry re-reads the same window
 * (the (account_id, ext_id) key keeps that idempotent). Never throws.
 */
export async function syncAccount(acc: SyncableAccount, deps: SyncDeps): Promise<AccountSyncResult> {
  const result: AccountSyncResult = { id: acc.id, inserted: 0, pending: 0, skipped: 0 }
  let code: BankFeedErrorCode
  try {
    const validMs = Date.parse(acc.valid_until)
    if (!(validMs > deps.nowMs)) throw new BankFeedError('consent_expired', 'valid_until passed')

    const txs = await deps.fetchTransactions(acc.eb_account_uid, nextDateFrom(acc.synced_through, deps.today))
    const drafts: InboxDraft[] = []
    for (const tx of txs) {
      const draft = await mapTransaction(tx as EbTransaction, acc.currency)
      if (draft) drafts.push(draft)
      else if (isObject(tx) && tx.status === 'PDNG') result.pending++
      else result.skipped++
    }
    for (let i = 0; i < drafts.length; i += INBOX_CHUNK) {
      result.inserted += await deps.insertInbox(acc.id, drafts.slice(i, i + INBOX_CHUNK))
    }
    await deps.recordSync(acc.id, deps.today, null)
    return result
  } catch (err) {
    code = err instanceof BankFeedError ? err.code : 'server_error'
  }
  try {
    await deps.recordSync(acc.id, null, code)
  } catch {
    // The response still carries the error; the stored status is best-effort.
  }
  return { ...result, error: code }
}
