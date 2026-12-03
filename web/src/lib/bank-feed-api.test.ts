// Tests plan 169's Enable Banking client and sync orchestration by importing
// the Edge Function's shared module directly (Web APIs only, same pattern as
// bank-feed-logic.test.ts). fetch is stubbed at the Enable Banking boundary.
// The RSA key pair is generated per run — never a real application key.
// All fixtures are fictional.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  BankFeedError,
  consentValidUntil,
  createEbClient,
  mapHttpError,
  maskIdentifier,
  partitionAccounts,
  parseIdentificationHash,
  signJwt,
  importPrivateKey,
  syncAccount,
  type SyncDeps,
  type SyncableAccount,
} from '../../../supabase/functions/_shared/bank-feed-api.ts'
import type { InboxDraft } from '../../../supabase/functions/_shared/bank-feed-logic.ts'

const APP_ID = '00000000-1111-4222-8333-444444444444'
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0)

let pem: string
let publicKey: CryptoKey

function b64(bytes: ArrayBuffer): string {
  let s = ''
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b)
  return btoa(s)
}

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

function decodeJson(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlDecode(part)))
}

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const der = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  const lines = b64(der).match(/.{1,64}/g) ?? []
  pem = `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`
  publicKey = pair.publicKey
})

interface Call { method: string; url: URL; body: unknown; auth: string | null }

/** fetch stub answering from a queue of responses (or a function). */
function stubFetch(responses: Array<Response | Error | (() => Response | Error)>) {
  const calls: Call[] = []
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    calls.push({
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      auth: headers.get('Authorization'),
    })
    const next = responses.shift()
    if (next === undefined) throw new Error('unexpected fetch')
    const r = typeof next === 'function' ? next() : next
    if (r instanceof Error) throw r
    return r
  }) as typeof fetch
  return { fn, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function client(fetchFn: typeof fetch, maxPages?: number) {
  return createEbClient({ appId: APP_ID, privateKeyPem: pem, fetch: fetchFn, now: () => NOW, maxPages })
}

function tx(ref: string, over: Record<string, unknown> = {}) {
  return {
    entry_reference: ref,
    transaction_amount: { amount: '249.00', currency: 'SEK' },
    credit_debit_indicator: 'DBIT',
    status: 'BOOK',
    booking_date: '2026-12-02',
    transaction_date: '2026-11-30',
    creditor: { name: 'Exempelbutiken AB' },
    ...over,
  }
}

async function expectCode(p: Promise<unknown>, code: string) {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(BankFeedError)
  expect((err as BankFeedError).code).toBe(code)
}

// ── JWT ─────────────────────────────────────────────────────────────────────

describe('signJwt', () => {
  it('builds the Enable Banking header/body with a ≤ 1 h lifetime and a verifiable RS256 signature', async () => {
    const jwt = await signJwt(APP_ID, await importPrivateKey(pem), NOW)
    const [h, b, s] = jwt.split('.')
    expect(decodeJson(h)).toEqual({ typ: 'JWT', alg: 'RS256', kid: APP_ID })
    const body = decodeJson(b)
    expect(body).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: NOW / 1000, exp: NOW / 1000 + 3600 })
    expect((body.exp as number) - (body.iat as number)).toBeLessThanOrEqual(3600)
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, b64urlDecode(s), new TextEncoder().encode(`${h}.${b}`))
    expect(ok).toBe(true)
  })

  it('a tampered body no longer verifies', async () => {
    const [h, , s] = (await signJwt(APP_ID, await importPrivateKey(pem), NOW)).split('.')
    const forged = btoa(JSON.stringify({ iss: 'enablebanking.com', exp: 9999999999 })).replace(/=+$/, '')
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, b64urlDecode(s), new TextEncoder().encode(`${h}.${forged}`))
    expect(ok).toBe(false)
  })

  it('refuses a lifetime above 3600 s', async () => {
    await expectCode(signJwt(APP_ID, await importPrivateKey(pem), NOW, 3601), 'server_error')
  })

  it('accepts a PEM whose newlines arrive as literal \\n escapes', async () => {
    await expect(importPrivateKey(pem.replace(/\n/g, '\\n'))).resolves.toBeDefined()
  })

  it('a garbage key is server_error, never echoed', async () => {
    const err = await importPrivateKey('-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----').catch((e) => e)
    expect(err).toBeInstanceOf(BankFeedError)
    expect(err.code).toBe('server_error')
    expect(err.message).not.toContain('not-a-key')
  })

  it('the client sends the JWT as a Bearer token', async () => {
    const { fn, calls } = stubFetch([json({ aspsps: [] })])
    await client(fn).listAspsps('SE')
    expect(calls[0].auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  })
})

// ── Banks and auth ──────────────────────────────────────────────────────────

describe('listAspsps', () => {
  it('trims to name/country/max_validity_days and drops malformed entries', async () => {
    const { fn, calls } = stubFetch([json({ aspsps: [
      { name: 'Fiktiv Bank', country: 'SE', maximum_consent_validity: 15_552_000, logo: 'x', sandbox: { users: [{ password: 'p' }] } },
      { name: 'Utan giltighet', country: 'SE' },
      { name: '', country: 'SE', maximum_consent_validity: 100 },
      'nonsense',
    ] })])
    const banks = await client(fn).listAspsps('SE')
    expect(banks).toEqual([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180, max_validity_seconds: 15_552_000 }])
    expect(calls[0].url.pathname).toBe('/aspsps')
    expect(calls[0].url.searchParams.get('country')).toBe('SE')
  })

  it('a non-array payload is server_error', async () => {
    const { fn } = stubFetch([json({ aspsps: 'x' })])
    await expectCode(client(fn).listAspsps('SE'), 'server_error')
  })

  it('a 401 on an app-level call is server_error (our key), not consent_expired', async () => {
    const { fn } = stubFetch([json({ error: 'UNAUTHORIZED_ACCESS' }, 401)])
    await expectCode(client(fn).listAspsps('SE'), 'server_error')
  })
})

describe('startAuth', () => {
  const input = { aspspName: 'Fiktiv Bank', country: 'SE', state: 'a'.repeat(64), redirectUrl: 'https://app.example.invalid/' }

  it('valid_until = now + the bank maximum when that is under 180 days', async () => {
    const { fn, calls } = stubFetch([json({ url: 'https://auth.example.invalid/start' })])
    const out = await client(fn).startAuth({ ...input, maxConsentSeconds: 90 * 86_400 })
    expect(out).toEqual({ url: 'https://auth.example.invalid/start', validUntil: '2027-03-03T12:00:00.000Z' })
    expect(calls[0].method).toBe('POST')
    expect(calls[0].url.pathname).toBe('/auth')
    expect(calls[0].body).toEqual({
      access: { valid_until: '2027-03-03T12:00:00.000Z' },
      aspsp: { name: 'Fiktiv Bank', country: 'SE' },
      state: 'a'.repeat(64),
      redirect_url: 'https://app.example.invalid/',
      psu_type: 'personal',
    })
  })

  it('valid_until is capped at 180 days when the bank allows more', async () => {
    const { fn, calls } = stubFetch([json({ url: 'https://auth.example.invalid/start' })])
    await client(fn).startAuth({ ...input, maxConsentSeconds: 730 * 86_400 })
    expect((calls[0].body as { access: { valid_until: string } }).access.valid_until).toBe('2027-06-01T12:00:00.000Z')
    expect(consentValidUntil(NOW, 180 * 86_400)).toBe('2027-06-01T12:00:00.000Z')
  })

  it('a non-https redirect url from the API is refused', async () => {
    const { fn } = stubFetch([json({ url: 'javascript:alert(1)' })])
    await expectCode(client(fn).startAuth({ ...input, maxConsentSeconds: 86_400 }), 'server_error')
  })
})

// ── Sessions and accounts ───────────────────────────────────────────────────

describe('createSession + partitionAccounts', () => {
  it('parses the session and links only SEK accounts with a uid (D5)', async () => {
    const { fn, calls } = stubFetch([json({
      session_id: 'fict-session',
      access: { valid_until: '2027-06-01T12:00:00Z' },
      accounts: [
        { uid: 'u-1', currency: 'SEK', name: 'Testperson Ett', product: 'Fiktivt Kreditkort', account_id: { iban: 'SE4550000000058398257466' } },
        { uid: 'u-2', currency: 'NOK', product: 'Fiktiv NOK-konto', account_id: { other: { identification: '1234.56.78903' } } },
        { uid: null, currency: 'SEK', details: 'Sparkonto' },
        { uid: 'u-4', currency: 'SEK', name: 'Testperson Ett' },
      ],
    })])
    const session = await client(fn).createSession('fict-code')
    expect(calls[0].body).toEqual({ code: 'fict-code' })
    expect(session.sessionId).toBe('fict-session')
    expect(session.validUntil).toBe('2027-06-01T12:00:00.000Z')

    const { link, skipped } = partitionAccounts(session.accounts, 'Fiktiv Bank')
    expect(link).toEqual([
      { eb_account_uid: 'u-1', display_name: 'Fiktivt Kreditkort', masked_identifier: '•••• 7466', currency: 'SEK', identification_hash: null },
      // The holder's name is never used as a display name.
      { eb_account_uid: 'u-4', display_name: 'Fiktiv Bank', masked_identifier: null, currency: 'SEK', identification_hash: null },
    ])
    expect(skipped).toEqual([
      { name: 'Fiktiv NOK-konto', currency: 'NOK', reason: 'currency' },
      { name: 'Sparkonto', currency: 'SEK', reason: 'unavailable' },
    ])
  })

  it('passes a valid identification_hash through to the account to link', async () => {
    const hash = 'WwpbCiJhY2NvdW50IiwKImFjY291bnRfaWQiLAoiaWJhbiIKXQpd.E8GzhnnsFC7K+4e3YMYYKpyM83Zx6toXrjgcvPP/Lqc='
    const { fn } = stubFetch([json({
      session_id: 'fict-session',
      access: { valid_until: '2027-06-01T12:00:00Z' },
      accounts: [
        { uid: 'u-1', currency: 'SEK', product: 'Kort A', identification_hash: hash },
        { uid: 'u-2', currency: 'SEK', product: 'Kort B' },
        { uid: 'u-3', currency: 'SEK', product: 'Kort C', identification_hash: '' },
        { uid: 'u-4', currency: 'SEK', product: 'Kort D', identification_hash: 'x'.repeat(257) },
        { uid: 'u-5', currency: 'SEK', product: 'Kort E', identification_hash: 42 },
      ],
    })])
    const session = await client(fn).createSession('fict-code')
    const { link } = partitionAccounts(session.accounts, 'Fiktiv Bank')
    expect(link.map((l) => [l.eb_account_uid, l.identification_hash])).toEqual([
      ['u-1', hash],
      ['u-2', null],
      ['u-3', null],
      ['u-4', null],
      ['u-5', null],
    ])
  })

  it('parseIdentificationHash: present, absent, empty, too long', () => {
    expect(parseIdentificationHash('fict-hash')).toBe('fict-hash')
    expect(parseIdentificationHash('x'.repeat(256))).toBe('x'.repeat(256))
    expect(parseIdentificationHash('x'.repeat(257))).toBeNull()
    expect(parseIdentificationHash('')).toBeNull()
    expect(parseIdentificationHash(undefined)).toBeNull()
    expect(parseIdentificationHash(null)).toBeNull()
    expect(parseIdentificationHash(['fict-hash'])).toBeNull()
  })

  it('a hash shared by two accounts of one session is dropped for both', () => {
    const acc = (uid: string, identificationHash: string | null) =>
      ({ uid, currency: 'SEK', label: 'Kort', identification: null, identificationHash })
    const { link } = partitionAccounts([acc('u-1', 'dup'), acc('u-2', 'dup'), acc('u-3', 'own')], 'Fiktiv Bank')
    expect(link.map((l) => l.identification_hash)).toEqual([null, null, 'own'])
  })

  it('a session without session_id or valid_until is server_error', async () => {
    const { fn } = stubFetch([json({ accounts: [] })])
    await expectCode(client(fn).createSession('fict-code'), 'server_error')
  })

  it('masks to the last four digits, satisfying the DB check', () => {
    expect(maskIdentifier('SE45 5000 0000 0583 9825 7466')).toBe('•••• 7466')
    expect(maskIdentifier('12')).toBe('•••• 12')
    expect(maskIdentifier('ABC')).toBeNull()
    expect(maskIdentifier(null)).toBeNull()
    expect(/^[^0-9]*[0-9]{0,4}$/.test(maskIdentifier('5000000005839825')!)).toBe(true)
  })
})

// ── Transactions paging and errors ──────────────────────────────────────────

describe('fetchTransactionsAllPages', () => {
  it('follows continuation_key across two pages and concatenates', async () => {
    const { fn, calls } = stubFetch([
      json({ transactions: [tx('r-1'), tx('r-2')], continuation_key: 'k-2' }),
      json({ transactions: [tx('r-3')], continuation_key: null }),
    ])
    const all = await client(fn).fetchTransactionsAllPages('u-1', '2026-11-21')
    expect(all.map((t) => (t as { entry_reference: string }).entry_reference)).toEqual(['r-1', 'r-2', 'r-3'])
    expect(calls[0].url.pathname).toBe('/accounts/u-1/transactions')
    expect(calls[0].url.searchParams.get('date_from')).toBe('2026-11-21')
    expect(calls[0].url.searchParams.has('continuation_key')).toBe(false)
    expect(calls[1].url.searchParams.get('continuation_key')).toBe('k-2')
  })

  it('stops at the page cap with an error instead of looping forever', async () => {
    const pages = Array.from({ length: 5 }, () => () => json({ transactions: [], continuation_key: 'same' }))
    const { fn, calls } = stubFetch(pages)
    await expectCode(client(fn, 3).fetchTransactionsAllPages('u-1', '2026-11-21'), 'server_error')
    expect(calls).toHaveLength(3)
  })

  it('a 503 mid-paging is bank_unavailable', async () => {
    const { fn } = stubFetch([
      json({ transactions: [tx('r-1')], continuation_key: 'k-2' }),
      new Response('Service Unavailable', { status: 503 }),
    ])
    await expectCode(client(fn).fetchTransactionsAllPages('u-1', '2026-11-21'), 'bank_unavailable')
  })

  it('401 on an account call is consent_expired', async () => {
    const { fn } = stubFetch([json({ error: 'UNAUTHORIZED_ACCESS' }, 401)])
    await expectCode(client(fn).fetchTransactionsAllPages('u-1', '2026-11-21'), 'consent_expired')
  })

  it('malformed JSON is server_error', async () => {
    const { fn } = stubFetch([new Response('{"transactions": [', { status: 200 })])
    await expectCode(client(fn).fetchTransactionsAllPages('u-1', '2026-11-21'), 'server_error')
  })

  it('a timeout or network failure is bank_unavailable', async () => {
    const timeout = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' })
    const a = stubFetch([timeout])
    await expectCode(client(a.fn).fetchTransactionsAllPages('u-1', '2026-11-21'), 'bank_unavailable')
    const b = stubFetch([new TypeError('fetch failed')])
    await expectCode(client(b.fn).fetchTransactionsAllPages('u-1', '2026-11-21'), 'bank_unavailable')
  })

  it('error messages never carry the response body', async () => {
    const { fn } = stubFetch([new Response('secret-body-1183.40', { status: 400 })])
    const err = await client(fn).fetchTransactionsAllPages('u-1', '2026-11-21').catch((e) => e)
    expect(String(err.message)).not.toContain('secret-body')
  })
})

describe('mapHttpError', () => {
  it.each([
    [500, null, 'account', 'bank_unavailable'],
    [502, null, 'app', 'bank_unavailable'],
    [429, null, 'account', 'bank_unavailable'],
    [408, null, 'account', 'bank_unavailable'],
    [422, 'ASPSP_ERROR', 'account', 'bank_unavailable'],
    [403, null, 'account', 'consent_expired'],
    [422, 'EXPIRED_SESSION', 'account', 'consent_expired'],
    [400, 'REVOKED_SESSION', 'account', 'consent_expired'],
    [401, null, 'app', 'server_error'],
    [422, 'WRONG_REQUEST_PARAMETERS', 'account', 'server_error'],
  ] as const)('%i %s (%s) → %s', (status, ebError, scope, code) => {
    expect(mapHttpError(status, ebError, scope).code).toBe(code)
  })
})

describe('deleteSession', () => {
  it('sends DELETE /sessions/{id} and accepts an empty body', async () => {
    const { fn, calls } = stubFetch([new Response('', { status: 200 })])
    await client(fn).deleteSession('fict-session')
    expect(calls[0].method).toBe('DELETE')
    expect(calls[0].url.pathname).toBe('/sessions/fict-session')
  })
})

// ── syncAccount ─────────────────────────────────────────────────────────────

/** In-memory stand-in for the RPCs: inbox keyed by (account, ext_id), cursor. */
function fakeDb(synced_through: string | null = '2026-12-01') {
  const inbox = new Map<string, InboxDraft>()
  const account = { synced_through, last_sync_error: null as string | null, last_sync_at: null as number | null }
  const deps = (fetchTransactions: SyncDeps['fetchTransactions']): SyncDeps => ({
    fetchTransactions,
    async insertInbox(accountId, drafts) {
      let n = 0
      for (const d of drafts) {
        const key = `${accountId}|${d.ext_id}`
        if (!inbox.has(key)) { inbox.set(key, d); n++ }
      }
      return n
    },
    async recordSync(_id, through, error) {
      if (error) account.last_sync_error = error
      else { account.synced_through = through; account.last_sync_error = null; account.last_sync_at = NOW }
    },
    today: '2026-12-03',
    nowMs: NOW,
  })
  return { inbox, account, deps }
}

function acc(over: Partial<SyncableAccount> = {}): SyncableAccount {
  return { id: 'acc-1', eb_account_uid: 'u-1', currency: 'SEK', synced_through: '2026-12-01', valid_until: '2027-06-01T00:00:00Z', ...over }
}

describe('syncAccount', () => {
  it('pages, maps, inserts and only then moves the cursor; counts pending and skipped separately', async () => {
    const db = fakeDb()
    const { fn, calls } = stubFetch([
      json({ transactions: [tx('r-1'), tx('r-2', { status: 'PDNG' })], continuation_key: 'k-2' }),
      json({ transactions: [
        tx('r-3', { credit_debit_indicator: 'CRDT', transaction_amount: { amount: '120.50', currency: 'SEK' } }),
        tx('r-4', { transaction_amount: { amount: '12,3,4', currency: 'SEK' } }),
        tx('r-5', { transaction_amount: { amount: '99.00', currency: 'NOK' } }),
      ] }),
    ])
    const eb = client(fn)
    const out = await syncAccount(acc(), db.deps((uid, from) => eb.fetchTransactionsAllPages(uid, from)))
    expect(out).toEqual({ id: 'acc-1', inserted: 2, pending: 1, skipped: 2 })
    // nextDateFrom('2026-12-01', '2026-12-03') = 10-day overlap.
    expect(calls[0].url.searchParams.get('date_from')).toBe('2026-11-21')
    expect(db.account.synced_through).toBe('2026-12-03')
    expect(db.account.last_sync_error).toBeNull()
    expect([...db.inbox.values()].map((d) => [d.ext_id, d.date_purchased, d.charge])).toEqual([
      ['r-1', '2026-11-30', 249],
      ['r-3', '2026-11-30', -120.5],
    ])
  })

  it('a re-sync of the same window inserts 0 duplicates', async () => {
    const db = fakeDb()
    const page = () => json({ transactions: [tx('r-1'), tx('r-2')] })
    const { fn } = stubFetch([page, page])
    const eb = client(fn)
    const deps = db.deps((uid, from) => eb.fetchTransactionsAllPages(uid, from))
    expect((await syncAccount(acc(), deps)).inserted).toBe(2)
    expect((await syncAccount(acc({ synced_through: db.account.synced_through }), deps)).inserted).toBe(0)
    expect(db.inbox.size).toBe(2)
  })

  it('a 503 mid-paging inserts nothing and leaves synced_through unchanged', async () => {
    const db = fakeDb('2026-12-01')
    const { fn } = stubFetch([
      json({ transactions: [tx('r-1')], continuation_key: 'k-2' }),
      new Response('', { status: 503 }),
    ])
    const eb = client(fn)
    const out = await syncAccount(acc(), db.deps((uid, from) => eb.fetchTransactionsAllPages(uid, from)))
    expect(out).toEqual({ id: 'acc-1', inserted: 0, pending: 0, skipped: 0, error: 'bank_unavailable' })
    expect(db.account.synced_through).toBe('2026-12-01')
    expect(db.account.last_sync_error).toBe('bank_unavailable')
    expect(db.inbox.size).toBe(0)
  })

  it('expired consent → consent_expired without calling the bank', async () => {
    const db = fakeDb()
    const { fn, calls } = stubFetch([])
    const eb = client(fn)
    const out = await syncAccount(acc({ valid_until: '2026-12-03T11:59:59Z' }),
      db.deps((uid, from) => eb.fetchTransactionsAllPages(uid, from)))
    expect(out.error).toBe('consent_expired')
    expect(calls).toHaveLength(0)
    expect(db.account.synced_through).toBe('2026-12-01')
    expect(db.account.last_sync_error).toBe('consent_expired')
  })

  it('an insert failure is server_error and leaves the cursor', async () => {
    const db = fakeDb('2026-12-01')
    const deps = db.deps(async () => [tx('r-1')])
    deps.insertInbox = async () => { throw new Error('db down') }
    const out = await syncAccount(acc(), deps)
    expect(out.error).toBe('server_error')
    expect(db.account.synced_through).toBe('2026-12-01')
  })

  it('first sync starts 90 days back', async () => {
    const db = fakeDb(null)
    let from = ''
    await syncAccount(acc({ synced_through: null }), db.deps(async (_u, f) => { from = f; return [] }))
    expect(from).toBe('2026-09-04')
    expect(db.account.synced_through).toBe('2026-12-03')
  })
})
