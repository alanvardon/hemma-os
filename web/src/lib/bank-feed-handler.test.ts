// Tests plan 169's bank-feed request handler (auth, dispatch, actions, error
// vocabulary, logging) by importing the Edge Function's shared module directly
// (Web APIs only, same pattern as bank-feed-api.test.ts). Plan 170 F7: this is
// the safety net that would catch a refactor reading the user id from the
// body, skipping the Auth check or logging a secret.
//
// Every dependency is injected: env, Auth (getUser), the service-role RPC
// caller and the Enable Banking client. No network, no real keys; all
// fixtures are fictional. Sentinel values are distinctive strings so a leak
// into any console argument is detectable.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import {
  handleRequest,
  type GetUserResult,
  type HandlerDeps,
  type RpcError,
  type RpcFn,
} from '../../../supabase/functions/_shared/bank-feed-handler.ts'
import {
  BankFeedError,
  type Aspsp,
  type EbClient,
  type EbSession,
} from '../../../supabase/functions/_shared/bank-feed-api.ts'

// ── Sentinels and fixtures ──────────────────────────────────────────────────

const USER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999'
const HOUSEHOLD_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'

const APP_ORIGIN = 'https://hemma.example.test'
const SUPABASE_URL = 'https://project.example.test'
const SENTINEL_JWT = 'eyJSENTINELJWT.eyJzdWIiOiJTRU5USU5FTCJ9.SENTINELSIG'
const SENTINEL_ANON_KEY = 'sb_publishable_SENTINEL_ANON_KEY'
const SENTINEL_SECRET_KEY = 'sb_secret_SENTINEL_SECRET_KEY'
const SENTINEL_SERVICE_ROLE = 'eyJSENTINELSERVICEROLE'
const SENTINEL_APP_ID = 'SENTINEL-APP-ID-0000'
const SENTINEL_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\nSENTINELPRIVATEKEYMATERIAL\n-----END PRIVATE KEY-----'
const SENTINEL_CODE = 'SENTINEL-AUTH-CODE-7f3a'
const SENTINEL_STATE = 'feedface'.repeat(8) // matches the handler's 64-hex rule
const SENTINEL_SESSION_ID = 'SENTINEL-SESSION-ID-aa11'
const SENTINEL_STALE_SESSION_ID = 'SENTINEL-STALE-SESSION-bb22'
const SENTINEL_ACCOUNT_UID = 'SENTINEL-EB-ACCOUNT-UID-cc33'
const SENTINEL_REDIRECT = 'https://auth.example.test/SENTINEL-REDIRECT'
const SENTINEL_FACTOR_ID = 'SENTINEL-FACTOR-ID-dd44'
const SENTINEL_FACTOR_NAME = 'SENTINEL-FACTOR-NAME'

const BANK: Aspsp = { name: 'Exempelbanken', country: 'SE', max_validity_days: 180, max_validity_seconds: 180 * 86400 }

type Env = Record<string, string | undefined>
const BASE_ENV: Env = {
  APP_ORIGIN: `${APP_ORIGIN}/`, // trailing slash is stripped by the handler
  SUPABASE_URL,
  SUPABASE_ANON_KEY: SENTINEL_ANON_KEY,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SENTINEL_SECRET_KEY }),
  ENABLE_BANKING_APP_ID: SENTINEL_APP_ID,
  ENABLE_BANKING_PRIVATE_KEY: SENTINEL_PRIVATE_KEY,
}

function session(over: Partial<EbSession> = {}): EbSession {
  return {
    sessionId: SENTINEL_SESSION_ID,
    validUntil: '2027-06-01T00:00:00.000Z',
    accounts: [
      { uid: SENTINEL_ACCOUNT_UID, currency: 'SEK', label: 'Kreditkort', identification: 'SE4550000000058398257466', identificationHash: 'hash-1' },
      { uid: 'eb-nok', currency: 'NOK', label: 'NOK-konto', identification: null, identificationHash: null },
    ],
    ...over,
  }
}

function bookedTx(ref: string) {
  return {
    entry_reference: ref,
    transaction_amount: { amount: '249.00', currency: 'SEK' },
    credit_debit_indicator: 'DBIT',
    status: 'BOOK',
    booking_date: '2026-12-02',
    transaction_date: '2026-11-30',
    creditor: { name: 'Exempelbutiken AB' },
  }
}

// ── Mock dependencies ───────────────────────────────────────────────────────

type RpcResult = { data: unknown; error: RpcError | null }
type RpcHandler = (args: Record<string, unknown>) => RpcResult | Promise<RpcResult>

/** Default RPC answers: the caller owns ACCOUNT_ID and nothing else. */
function defaultRpc(): Record<string, RpcHandler> {
  return {
    bank_feed_create_auth_state: () => ({ data: null, error: null }),
    bank_feed_consume_auth_state: () => ({
      data: [{ household_id: HOUSEHOLD_ID, aspsp_name: BANK.name, aspsp_country: 'SE', fronted_by: 'a' }],
      error: null,
    }),
    bank_feed_create_session: () => ({
      data: { linked_new: 1, renewed: 0, stale_eb_session_ids: [SENTINEL_STALE_SESSION_ID] },
      error: null,
    }),
    bank_feed_syncable_accounts: (a) => ({
      data:
        a.p_account_id === null || a.p_account_id === ACCOUNT_ID
          ? [{
              id: ACCOUNT_ID,
              eb_account_uid: SENTINEL_ACCOUNT_UID,
              eb_session_id: SENTINEL_SESSION_ID,
              currency: 'SEK',
              synced_through: '2026-11-30',
              valid_until: '2099-01-01T00:00:00.000Z',
            }]
          : [],
      error: null,
    }),
    bank_feed_insert_inbox: (a) => ({ data: (a.p_rows as unknown[]).length, error: null }),
    bank_feed_record_sync: () => ({ data: null, error: null }),
    bank_feed_disconnect: (a) => ({
      data: a.p_account_id === ACCOUNT_ID ? [{ eb_session_id: SENTINEL_SESSION_ID, removed_accounts: 2 }] : [],
      error: null,
    }),
  }
}

interface Harness {
  deps: HandlerDeps
  env: Env
  getUser: MockInstance<HandlerDeps['getUser']>
  rpcFactory: MockInstance<HandlerDeps['rpc']>
  rpc: MockInstance<RpcFn>
  ebFactory: MockInstance<HandlerDeps['eb']>
  eb: { [K in keyof EbClient]: MockInstance<EbClient[K]> }
  rpcAnswers: Record<string, RpcHandler>
}

function harness(): Harness {
  const env: Env = { ...BASE_ENV }
  const rpcAnswers = defaultRpc()
  const rpc = vi.fn<RpcFn>(async (fn, args) => {
    const answer = rpcAnswers[fn]
    if (!answer) throw new Error(`unexpected rpc ${fn}`)
    return answer(args)
  })
  const eb = {
    listAspsps: vi.fn<EbClient['listAspsps']>(async () => [BANK, { ...BANK, name: 'Annan bank' }]),
    startAuth: vi.fn<EbClient['startAuth']>(async () => ({ url: SENTINEL_REDIRECT, validUntil: '2027-06-01T00:00:00.000Z' })),
    createSession: vi.fn<EbClient['createSession']>(async () => session()),
    fetchTransactionsAllPages: vi.fn<EbClient['fetchTransactionsAllPages']>(async () => [bookedTx('r-1'), bookedTx('r-2')]),
    deleteSession: vi.fn<EbClient['deleteSession']>(async () => {}),
  }
  const getUser = vi.fn<HandlerDeps['getUser']>(async (): Promise<GetUserResult> => ({ data: { user: { id: USER_ID } }, error: null }))
  const rpcFactory = vi.fn<HandlerDeps['rpc']>(() => rpc)
  const ebFactory = vi.fn<HandlerDeps['eb']>(() => eb)
  return {
    deps: { env: (name) => env[name], getUser, rpc: rpcFactory, eb: ebFactory },
    env,
    getUser,
    rpcFactory,
    rpc,
    ebFactory,
    eb,
    rpcAnswers,
  }
}

interface CallOpts {
  method?: string
  auth?: string | null
  headers?: Record<string, string>
  rawBody?: BodyInit | null
}

function makeRequest(body: unknown, opts: CallOpts = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...opts.headers }
  const auth = opts.auth === undefined ? `Bearer ${SENTINEL_JWT}` : opts.auth
  if (auth !== null) headers.Authorization = auth
  const method = opts.method ?? 'POST'
  const hasBody = method !== 'GET' && method !== 'HEAD'
  return new Request('https://project.example.test/functions/v1/bank-feed', {
    method,
    headers,
    body: hasBody ? (opts.rawBody !== undefined ? opts.rawBody : JSON.stringify(body)) : undefined,
  })
}

async function call(h: Harness, body: unknown, opts: CallOpts = {}) {
  const res = await handleRequest(makeRequest(body, opts), h.deps)
  const text = await res.text()
  return { res, status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null }
}

let consoleSpies: MockInstance[] = []
beforeEach(() => {
  consoleSpies = (['log', 'error', 'warn', 'info', 'debug', 'trace'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  )
})
afterEach(() => {
  vi.restoreAllMocks()
})

function loggedText(): string {
  return consoleSpies
    .flatMap((s) => s.mock.calls.flat())
    .map((a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.name} ${a.message} ${a.stack}` : JSON.stringify(a)))
    .join('\n')
}

// ── CORS, method, config ────────────────────────────────────────────────────

describe('bank-feed handler — CORS, method and config', () => {
  it('answers an OPTIONS preflight with 204 and the CORS headers, without auth', async () => {
    const h = harness()
    const res = await handleRequest(makeRequest(null, { method: 'OPTIONS', auth: null, rawBody: null }), h.deps)
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP_ORIGIN)
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS')
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('authorization, x-client-info, apikey, content-type')
    expect(res.headers.get('Access-Control-Max-Age')).toBe('600')
    expect(res.headers.get('Vary')).toBe('Origin')
    expect(await res.text()).toBe('')
    expect(h.getUser).not.toHaveBeenCalled()
    expect(h.rpcFactory).not.toHaveBeenCalled()
  })

  it('always allows only APP_ORIGIN (trailing slash stripped), whatever Origin the request sends', async () => {
    const h = harness()
    const { res, status } = await call(h, { action: 'list_banks', country: 'SE' }, { headers: { Origin: 'https://evil.example.test' } })
    expect(status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP_ORIGIN)
    expect(res.headers.get('Vary')).toBe('Origin')
    expect(res.headers.get('Content-Type')).toBe('application/json')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('carries the CORS headers on error responses too', async () => {
    const h = harness()
    const { res, status } = await call(h, { action: 'list_banks', country: 'SE' }, { auth: null })
    expect(status).toBe(401)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP_ORIGIN)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('returns 500 server_error without CORS headers when APP_ORIGIN is missing', async () => {
    const h = harness()
    h.env.APP_ORIGIN = undefined
    const { res, status, json } = await call(h, { action: 'list_banks', country: 'SE' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(h.getUser).not.toHaveBeenCalled()
  })

  it('rejects a non-POST method with 405 before checking auth', async () => {
    const h = harness()
    const { status, json } = await call(h, null, { method: 'GET' })
    expect(status).toBe(405)
    expect(json).toEqual({ error: 'method_not_allowed' })
    expect(h.getUser).not.toHaveBeenCalled()
  })

  it.each(['SUPABASE_URL', 'SUPABASE_ANON_KEY'])('returns 500 when %s is missing, before calling Auth', async (name) => {
    const h = harness()
    h.env[name] = undefined
    const { status, json } = await call(h, { action: 'list_banks', country: 'SE' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.getUser).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each(['ENABLE_BANKING_APP_ID', 'ENABLE_BANKING_PRIVATE_KEY'])('returns 500 when %s is missing', async (name) => {
    const h = harness()
    h.env[name] = undefined
    const { status, json } = await call(h, { action: 'list_banks', country: 'SE' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.ebFactory).not.toHaveBeenCalled()
  })

  it('returns 500 when no service key is configured', async () => {
    const h = harness()
    h.env.SUPABASE_SECRET_KEYS = undefined
    const { status, json } = await call(h, { action: 'list_banks', country: 'SE' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.rpcFactory).not.toHaveBeenCalled()
  })

  it('binds the service-role RPC client with the secret key, falling back to the legacy service_role key', async () => {
    const h = harness()
    await call(h, { action: 'list_banks', country: 'SE' })
    expect(h.rpcFactory).toHaveBeenCalledWith({ supabaseUrl: SUPABASE_URL, serviceKey: SENTINEL_SECRET_KEY })
    expect(h.ebFactory).toHaveBeenCalledWith({ appId: SENTINEL_APP_ID, privateKeyPem: SENTINEL_PRIVATE_KEY })

    const legacy = harness()
    legacy.env.SUPABASE_SECRET_KEYS = undefined
    legacy.env.SUPABASE_SERVICE_ROLE_KEY = SENTINEL_SERVICE_ROLE
    expect((await call(legacy, { action: 'list_banks', country: 'SE' })).status).toBe(200)
    expect(legacy.rpcFactory).toHaveBeenCalledWith({ supabaseUrl: SUPABASE_URL, serviceKey: SENTINEL_SERVICE_ROLE })
  })
})

// ── Authentication ──────────────────────────────────────────────────────────

describe('bank-feed handler — authentication', () => {
  it('returns 401 without an Authorization header and never calls Auth or an RPC', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'sync', user_id: USER_ID }, { auth: null })
    expect(status).toBe(401)
    expect(json).toEqual({ error: 'unauthorized' })
    expect(h.getUser).not.toHaveBeenCalled()
    expect(h.rpcFactory).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['a non-Bearer scheme', `Basic ${SENTINEL_JWT}`],
    ['an empty Bearer token', 'Bearer '],
    ['a bare token', SENTINEL_JWT],
  ])('returns 401 for %s and never calls an RPC', async (_label, auth) => {
    const h = harness()
    const { status, json } = await call(h, { action: 'sync' }, { auth })
    expect(status).toBe(401)
    expect(json).toEqual({ error: 'unauthorized' })
    expect(h.getUser).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('passes the bearer token (case-insensitive scheme) and the anon config to Auth', async () => {
    const h = harness()
    await call(h, { action: 'list_banks', country: 'SE' }, { auth: `bearer   ${SENTINEL_JWT}` })
    expect(h.getUser).toHaveBeenCalledWith(SENTINEL_JWT, { supabaseUrl: SUPABASE_URL, anonKey: SENTINEL_ANON_KEY })
  })

  it.each([
    ['the anon key as bearer', { data: { user: null }, error: { name: 'AuthApiError', message: 'invalid claim: missing sub claim', status: 403 } }],
    ['an expired token', { data: { user: null }, error: { name: 'AuthApiError', message: 'token is expired', status: 401 } }],
    ['a forged token', { data: { user: null }, error: { name: 'AuthApiError', message: 'invalid JWT: signature is invalid', status: 401 } }],
    ['no user and no error', { data: { user: null }, error: null }],
    ['a user without an id', { data: { user: { id: '' } }, error: null }],
    ['no data at all', { data: null, error: null }],
  ] as [string, GetUserResult][])('returns 401 for %s and never calls an RPC', async (_label, result) => {
    for (const action of ['list_banks', 'start', 'complete', 'sync', 'disconnect']) {
      const h = harness()
      h.getUser.mockResolvedValue(result)
      const { status, json } = await call(h, { action, country: 'SE', account_id: ACCOUNT_ID, user_id: USER_ID })
      expect(status).toBe(401)
      expect(json).toEqual({ error: 'unauthorized' })
      expect(h.rpcFactory).not.toHaveBeenCalled()
      expect(h.rpc).not.toHaveBeenCalled()
      expect(h.ebFactory).not.toHaveBeenCalled()
    }
  })

  it('returns 500 (not 401, not 200) when Auth itself throws, and never calls an RPC', async () => {
    const h = harness()
    h.getUser.mockRejectedValue(new TypeError('fetch failed'))
    const { status, json } = await call(h, { action: 'sync' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

// ── Second factor (plan 170 F1) ─────────────────────────────────────────────

/** One base64url segment, without padding, as in a real JWT. */
function segment(text: string): string {
  const binary = Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join('')
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** A token as Auth issues it. `getUser` is mocked, so the signature is a dummy. */
function token(claims: unknown): string {
  return `${segment('{"alg":"ES256","typ":"JWT"}')}.${segment(JSON.stringify(claims))}.SENTINELSIG`
}
const AAL1_TOKEN = token({ sub: USER_ID, role: 'authenticated', aal: 'aal1' })
const AAL2_TOKEN = token({ sub: USER_ID, role: 'authenticated', aal: 'aal2' })

type Factors = NonNullable<NonNullable<GetUserResult['data']>['user']>['factors']
const factor = (status: string) => ({ id: SENTINEL_FACTOR_ID, friendly_name: SENTINEL_FACTOR_NAME, factor_type: 'totp', status })

function harnessWithFactors(factors: Factors): Harness {
  const h = harness()
  h.getUser.mockResolvedValue({ data: { user: { id: USER_ID, factors } }, error: null })
  return h
}

describe('bank-feed handler — second factor', () => {
  const actions: [string, Record<string, unknown>][] = [
    ['list_banks', { action: 'list_banks', country: 'SE' }],
    ['start', { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' }],
    ['complete', { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }],
    ['sync (all)', { action: 'sync' }],
    ['sync (one)', { action: 'sync', account_id: ACCOUNT_ID }],
    ['disconnect', { action: 'disconnect', account_id: ACCOUNT_ID }],
  ]

  function expectRefusedUntouched(h: Harness, answer: { status: number; json: Record<string, unknown> | null }) {
    expect(answer.status).toBe(403)
    expect(answer.json).toEqual({ error: 'mfa_required' })
    // Neither the service-role client nor the Enable Banking client is built.
    expect(h.rpcFactory).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.ebFactory).not.toHaveBeenCalled()
    for (const call of Object.values(h.eb)) expect(call).not.toHaveBeenCalled()
  }

  it.each(actions)('refuses %s for a verified factor + aal1, with no RPC and no Enable Banking call', async (_label, body) => {
    const h = harnessWithFactors([factor('verified')])
    const answer = await call(h, body, { auth: `Bearer ${AAL1_TOKEN}` })
    expectRefusedUntouched(h, answer)
    // The app has to be able to read the answer.
    expect(answer.res.headers.get('Access-Control-Allow-Origin')).toBe(APP_ORIGIN)
    expect(answer.res.headers.get('Cache-Control')).toBe('no-store')
  })

  it.each(actions)('allows %s for a verified factor + aal2', async (_label, body) => {
    const h = harnessWithFactors([factor('verified')])
    expect((await call(h, body, { auth: `Bearer ${AAL2_TOKEN}` })).status).toBe(200)
  })

  describe.each([
    ['factors left out (as Auth does without any)', undefined],
    ['factors null', null],
    ['an empty list', []],
    ['only an unverified factor', [factor('unverified')]],
  ] as [string, Factors][])('a user without a verified factor: %s', (_label, factors) => {
    it.each(actions)('may use %s at aal1', async (_action, body) => {
      const h = harnessWithFactors(factors)
      expect((await call(h, body, { auth: `Bearer ${AAL1_TOKEN}` })).status).toBe(200)
    })

    it('is not refused for a token without an aal claim either', async () => {
      const h = harnessWithFactors(factors)
      expect((await call(h, { action: 'sync' }, { auth: `Bearer ${SENTINEL_JWT}` })).status).toBe(200)
    })
  })

  it('counts the verified factor when an unverified one is listed first', async () => {
    const h = harnessWithFactors([factor('unverified'), factor('verified')])
    expectRefusedUntouched(h, await call(h, { action: 'sync' }, { auth: `Bearer ${AAL1_TOKEN}` }))
  })

  it.each([
    ['is not a JWT', 'SENTINEL-opaque-token'],
    ['has two segments', AAL2_TOKEN.split('.').slice(0, 2).join('.')],
    ['has four segments', `${AAL2_TOKEN}.extra`],
    ['has an empty payload', 'eyJhbGciOiJFUzI1NiJ9..SENTINELSIG'],
    ['has a payload that is not base64url', 'eyJhbGciOiJFUzI1NiJ9.%%%%.SENTINELSIG'],
    ['has a payload that is not JSON', `eyJhbGciOiJFUzI1NiJ9.${segment('aal2')}.SENTINELSIG`],
    ['has a null payload', token(null)],
    ['has a list as payload', token(['aal2'])],
    ['has a string as payload', token('aal2')],
    ['has no aal claim', token({ sub: USER_ID })],
    ['has aal null', token({ aal: null })],
    ['has aal as a number', token({ aal: 2 })],
    ['has aal as a boolean', token({ aal: true })],
    ['has aal as a list', token({ aal: ['aal2'] })],
    ['has aal as an object', token({ aal: { level: 'aal2' } })],
    ['has aal in capitals', token({ aal: 'AAL2' })],
    ['has a space after aal2', token({ aal: 'aal2 ' })],
    ['has an unknown level', token({ aal: 'aal3' })],
    ['has aal2 only in the metadata', token({ aal: 'aal1', user_metadata: { aal: 'aal2' }, app_metadata: { aal: 'aal2' } })],
    ['has aal2 only in the header', `${segment('{"alg":"ES256","aal":"aal2"}')}.${segment('{"aal":"aal1"}')}.SENTINELSIG`],
  ])('refuses an enrolled user whose token %s', async (_label, jwt) => {
    const h = harnessWithFactors([factor('verified')])
    expectRefusedUntouched(h, await call(h, { action: 'sync' }, { auth: `Bearer ${jwt}` }))
  })

  it('reads aal from a payload with non-ASCII text and the base64url characters - and _', async () => {
    const jwt = token({ aal: 'aal2', user_metadata: { name: 'Åsa Öberg ???>>>' } })
    expect(jwt.split('.')[1]).toMatch(/-/)
    expect(jwt.split('.')[1]).toMatch(/_/)
    const h = harnessWithFactors([factor('verified')])
    expect((await call(h, { action: 'sync' }, { auth: `Bearer ${jwt}` })).status).toBe(200)
  })

  it('ignores aal and factors sent in the body', async () => {
    const h = harnessWithFactors([factor('verified')])
    const body = { action: 'sync', aal: 'aal2', factors: [], user: { factors: [] } }
    expectRefusedUntouched(h, await call(h, body, { auth: `Bearer ${AAL1_TOKEN}` }))
  })

  it.each([
    ['invalid JSON', '{"action":'],
    ['an unknown action', '{"action":"delete_everything"}'],
    ['an oversized body', JSON.stringify({ action: 'sync', pad: 'x'.repeat(17 * 1024) })],
  ])('answers mfa_required before looking at the body: %s', async (_label, rawBody) => {
    const h = harnessWithFactors([factor('verified')])
    expectRefusedUntouched(h, await call(h, null, { rawBody, auth: `Bearer ${AAL1_TOKEN}` }))
  })

  it('still answers 401, not mfa_required, when Auth rejects the token', async () => {
    const h = harness()
    h.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403 } })
    expect(await call(h, { action: 'sync' }, { auth: `Bearer ${AAL1_TOKEN}` })).toMatchObject({ status: 401, json: { error: 'unauthorized' } })
  })

  it('leaves the state of a refused complete unused: the same code and state work after the code is entered', async () => {
    const h = harnessWithFactors([factor('verified')])
    // Single use, like the real RPC.
    const open = new Set([SENTINEL_STATE])
    const consume = h.rpcAnswers.bank_feed_consume_auth_state
    h.rpcAnswers.bank_feed_consume_auth_state = (args) => (open.delete(String(args.p_state)) ? consume(args) : { data: [], error: null })
    const body = { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }

    expectRefusedUntouched(h, await call(h, body, { auth: `Bearer ${AAL1_TOKEN}` }))
    expect(await call(h, body, { auth: `Bearer ${AAL2_TOKEN}` })).toMatchObject({ status: 200, json: { linked: 1 } })
    expect(h.eb.createSession.mock.calls).toEqual([[SENTINEL_CODE]])
    expect(await call(h, body, { auth: `Bearer ${AAL2_TOKEN}` })).toMatchObject({ status: 400, json: { error: 'invalid_state' } })
  })

  it('logs one fixed line for a refusal and nothing else', async () => {
    const jwts = [AAL1_TOKEN, SENTINEL_JWT, 'SENTINEL-opaque-token', 'a.%%%%.c']
    for (const jwt of jwts) {
      const h = harnessWithFactors([factor('verified')])
      expect((await call(h, { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }, { auth: `Bearer ${jwt}` })).status).toBe(403)
    }
    expect(loggedText().split('\n')).toEqual(jwts.map(() => 'bank-feed: refused: mfa_required'))
  })
})

// ── Body parsing and dispatch ───────────────────────────────────────────────

describe('bank-feed handler — body and dispatch', () => {
  it.each([
    ['invalid JSON', '{"action":'],
    ['an empty body', ''],
    ['a JSON array', '[{"action":"sync"}]'],
    ['JSON null', 'null'],
    ['a JSON string', '"sync"'],
    ['no action', '{"country":"SE"}'],
    ['a non-string action', '{"action":1}'],
    ['an unknown action', '{"action":"delete_everything"}'],
    ['an inherited property as action', '{"action":"constructor"}'],
  ])('returns 400 bad_request for %s', async (_label, rawBody) => {
    const h = harness()
    const { status, json } = await call(h, null, { rawBody })
    expect(status).toBe(400)
    expect(json).toEqual({ error: 'bad_request' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('returns 413 when the streamed body exceeds 16 KiB', async () => {
    const h = harness()
    const big = JSON.stringify({ action: 'list_banks', country: 'SE', pad: 'x'.repeat(16 * 1024) })
    const { status, json } = await call(h, null, { rawBody: big })
    expect(status).toBe(413)
    expect(json).toEqual({ error: 'too_large' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('returns 413 when the streamed body exceeds 16 KiB across several chunks', async () => {
    const h = harness()
    const chunk = new TextEncoder().encode('x'.repeat(4096))
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 10) controller.enqueue(chunk)
        else controller.close()
      },
    })
    const req = new Request('https://project.example.test/functions/v1/bank-feed', {
      method: 'POST',
      headers: { Authorization: `Bearer ${SENTINEL_JWT}` },
      body: stream,
      duplex: 'half',
    } as RequestInit)
    const res = await handleRequest(req, h.deps)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'too_large' })
  })

  it('accepts a body exactly at the 16 KiB cap', async () => {
    const h = harness()
    const base = JSON.stringify({ action: 'list_banks', country: 'SE', pad: '' })
    const body = JSON.stringify({ action: 'list_banks', country: 'SE', pad: 'x'.repeat(16 * 1024 - base.length) })
    expect(new TextEncoder().encode(body).byteLength).toBe(16 * 1024)
    const { status } = await call(h, null, { rawBody: body })
    expect(status).toBe(200)
  })

  it('returns 413 when Content-Length declares more than 16 KiB', async () => {
    const h = harness()
    const req = makeRequest({ action: 'list_banks', country: 'SE' })
    // Request normally owns Content-Length; a Headers-backed wrapper lets the
    // test present a lying header, as a raw HTTP client could.
    const lying = new Proxy(req, {
      get(target, prop) {
        if (prop === 'headers') {
          const hs = new Headers(target.headers)
          hs.set('Content-Length', String(16 * 1024 + 1))
          return hs
        }
        const v = Reflect.get(target, prop, target)
        return typeof v === 'function' ? v.bind(target) : v
      },
    })
    const res = await handleRequest(lying, h.deps)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'too_large' })
  })

  it('maps an unexpected Enable Banking failure to 502 bank_unavailable or 500 server_error', async () => {
    const h = harness()
    h.eb.listAspsps.mockRejectedValueOnce(new BankFeedError('bank_unavailable', 'http 503'))
    expect(await call(h, { action: 'list_banks', country: 'SE' })).toMatchObject({ status: 502, json: { error: 'bank_unavailable' } })
    h.eb.listAspsps.mockRejectedValueOnce(new BankFeedError('server_error', 'invalid response'))
    expect(await call(h, { action: 'list_banks', country: 'SE' })).toMatchObject({ status: 500, json: { error: 'server_error' } })
    h.eb.listAspsps.mockRejectedValueOnce(new Error('boom'))
    expect(await call(h, { action: 'list_banks', country: 'SE' })).toMatchObject({ status: 500, json: { error: 'server_error' } })
  })
})

// ── Actions: happy paths and validation ─────────────────────────────────────

describe('bank-feed handler — list_banks', () => {
  it('returns the banks with only name, country and max_validity_days', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'list_banks', country: 'SE' })
    expect(status).toBe(200)
    expect(json).toEqual({
      banks: [
        { name: BANK.name, country: 'SE', max_validity_days: 180 },
        { name: 'Annan bank', country: 'SE', max_validity_days: 180 },
      ],
    })
    expect(h.eb.listAspsps).toHaveBeenCalledWith('SE')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each([undefined, 'DK', 'se', 1])('rejects country %s with 400', async (country) => {
    const h = harness()
    const { status, json } = await call(h, { action: 'list_banks', country })
    expect(status).toBe(400)
    expect(json).toEqual({ error: 'bad_request' })
    expect(h.eb.listAspsps).not.toHaveBeenCalled()
  })
})

describe('bank-feed handler — start', () => {
  it('stores a fresh 64-hex state for the caller and returns the bank redirect', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'b' })
    expect(status).toBe(200)
    expect(json).toEqual({ url: SENTINEL_REDIRECT })

    expect(h.rpc).toHaveBeenCalledTimes(1)
    const [fn, args] = h.rpc.mock.calls[0]
    expect(fn).toBe('bank_feed_create_auth_state')
    expect(args).toEqual({
      p_user_id: USER_ID,
      p_state: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_aspsp_name: BANK.name,
      p_aspsp_country: 'SE',
      p_fronted_by: 'b',
    })
    expect(h.eb.startAuth).toHaveBeenCalledWith({
      aspspName: BANK.name,
      country: 'SE',
      state: args.p_state,
      redirectUrl: `${APP_ORIGIN}/`,
      maxConsentSeconds: BANK.max_validity_seconds,
    })
  })

  it.each([
    ['an unknown bank', { aspsp_name: 'Påhittad bank', country: 'SE', fronted_by: 'a' }],
    ['a missing bank name', { country: 'SE', fronted_by: 'a' }],
    ['a bad country', { aspsp_name: BANK.name, country: 'DK', fronted_by: 'a' }],
    ['a bad fronted_by', { aspsp_name: BANK.name, country: 'SE', fronted_by: 'c' }],
  ])('rejects %s with 400 and stores no state', async (_label, p) => {
    const h = harness()
    const { status, json } = await call(h, { action: 'start', ...p })
    expect(status).toBe(400)
    expect(json).toEqual({ error: 'bad_request' })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.eb.startAuth).not.toHaveBeenCalled()
  })

  it('returns 500 and does not start auth when storing the state fails', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_create_auth_state = () => ({ data: null, error: { code: '23514' } })
    const { status, json } = await call(h, { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.eb.startAuth).not.toHaveBeenCalled()
  })

  it('answers 429 rate_limited and does not start auth when the user has too many open attempts (P0001)', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_create_auth_state = () => ({ data: null, error: { code: 'P0001' } })
    const { res, status, json } = await call(h, { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' })
    expect(status).toBe(429)
    expect(json).toEqual({ error: 'rate_limited' })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP_ORIGIN)
    expect(h.eb.startAuth).not.toHaveBeenCalled()
  })

  it.each(['P0002', '22023', '23505', '42501', undefined])('keeps answering 500 server_error for database code %s', async (code) => {
    const h = harness()
    h.rpcAnswers.bank_feed_create_auth_state = () => ({ data: null, error: { code } })
    const { status, json } = await call(h, { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' })
    expect(status).toBe(500)
    expect(json).toEqual({ error: 'server_error' })
    expect(h.eb.startAuth).not.toHaveBeenCalled()
  })

  it('maps P0001 to 429 for start only', async () => {
    const h = harness()
    const p0001: RpcHandler = () => ({ data: null, error: { code: 'P0001' } })
    h.rpcAnswers.bank_feed_consume_auth_state = p0001
    h.rpcAnswers.bank_feed_syncable_accounts = p0001
    h.rpcAnswers.bank_feed_disconnect = p0001
    for (const body of [
      { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE },
      { action: 'sync' },
      { action: 'disconnect', account_id: ACCOUNT_ID },
    ]) expect(await call(h, body)).toMatchObject({ status: 500, json: { error: 'server_error' } })
  })
})

describe('bank-feed handler — complete', () => {
  const body = { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }

  it('consumes the state, links the SEK accounts and revokes stale sessions', async () => {
    const h = harness()
    const { status, json } = await call(h, body)
    expect(status).toBe(200)
    expect(json).toEqual({ linked: 1, renewed: 0, skipped: [{ name: 'NOK-konto', currency: 'NOK', reason: 'currency' }] })

    expect(h.rpc.mock.calls.map(([fn]) => fn)).toEqual(['bank_feed_consume_auth_state', 'bank_feed_create_session'])
    expect(h.rpc.mock.calls[0][1]).toEqual({ p_user_id: USER_ID, p_state: SENTINEL_STATE })
    expect(h.rpc.mock.calls[1][1]).toEqual({
      p_user_id: USER_ID,
      p_eb_session_id: SENTINEL_SESSION_ID,
      p_aspsp_name: BANK.name,
      p_aspsp_country: 'SE',
      p_valid_until: '2027-06-01T00:00:00.000Z',
      p_fronted_by: 'a',
      p_accounts: [{
        eb_account_uid: SENTINEL_ACCOUNT_UID,
        display_name: 'Kreditkort',
        masked_identifier: expect.any(String),
        currency: 'SEK',
        identification_hash: 'hash-1',
      }],
    })
    expect(h.eb.createSession).toHaveBeenCalledWith(SENTINEL_CODE)
    expect(h.eb.deleteSession.mock.calls).toEqual([[SENTINEL_STALE_SESSION_ID]])
  })

  it('returns 400 invalid_state when the state is not the caller\'s (no row), without creating a session', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_consume_auth_state = () => ({ data: [], error: null })
    const { status, json } = await call(h, body)
    expect(status).toBe(400)
    expect(json).toEqual({ error: 'invalid_state' })
    expect(h.eb.createSession).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing code', { state: SENTINEL_STATE }],
    ['a non-hex state', { code: SENTINEL_CODE, state: 'Z'.repeat(64) }],
    ['a short state', { code: SENTINEL_CODE, state: 'ab' }],
    ['an oversized code', { code: 'c'.repeat(2049), state: SENTINEL_STATE }],
  ])('rejects %s with 400 bad_request and calls no RPC', async (_label, p) => {
    const h = harness()
    const { status, json } = await call(h, { action: 'complete', ...p })
    expect(status).toBe(400)
    expect(json).toEqual({ error: 'bad_request' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('returns 500 when the consumed state row is incomplete', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_consume_auth_state = () => ({
      data: [{ household_id: HOUSEHOLD_ID, aspsp_name: null, aspsp_country: 'SE', fronted_by: 'a' }],
      error: null,
    })
    expect(await call(h, body)).toMatchObject({ status: 500, json: { error: 'server_error' } })
    expect(h.eb.createSession).not.toHaveBeenCalled()
  })

  it('stores nothing and deletes the new session when no SEK account is offered', async () => {
    const h = harness()
    h.eb.createSession.mockResolvedValue(session({ accounts: [{ uid: 'eb-nok', currency: 'NOK', label: null, identification: null, identificationHash: null }] }))
    const { status, json } = await call(h, body)
    expect(status).toBe(200)
    expect(json).toEqual({ linked: 0, renewed: 0, skipped: [{ name: BANK.name, currency: 'NOK', reason: 'currency' }] })
    expect(h.rpc.mock.calls.map(([fn]) => fn)).toEqual(['bank_feed_consume_auth_state'])
    expect(h.eb.deleteSession.mock.calls).toEqual([[SENTINEL_SESSION_ID]])
  })

  it('revokes the new session and returns 500 when storing it fails', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_create_session = () => ({ data: null, error: { code: '23505' } })
    expect(await call(h, body)).toMatchObject({ status: 500, json: { error: 'server_error' } })
    expect(h.eb.deleteSession.mock.calls).toEqual([[SENTINEL_SESSION_ID]])
  })

  it('returns 500 when create_session answers an unexpected shape', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_create_session = () => ({ data: { linked_new: '1' }, error: null })
    expect(await call(h, body)).toMatchObject({ status: 500, json: { error: 'server_error' } })
  })

  it('still answers 200 when the best-effort remote revoke fails', async () => {
    const h = harness()
    h.eb.deleteSession.mockRejectedValue(new BankFeedError('bank_unavailable', 'timeout'))
    expect(await call(h, body)).toMatchObject({ status: 200, json: { linked: 1, renewed: 0 } })
  })

  it('maps a bank_unavailable session exchange to 502', async () => {
    const h = harness()
    h.eb.createSession.mockRejectedValue(new BankFeedError('bank_unavailable', 'http 503'))
    expect(await call(h, body)).toMatchObject({ status: 502, json: { error: 'bank_unavailable' } })
  })
})

describe('bank-feed handler — sync', () => {
  it('syncs every syncable account of the caller', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'sync' })
    expect(status).toBe(200)
    expect(json).toEqual({ accounts: [{ id: ACCOUNT_ID, inserted: 2, pending: 0, skipped: 0 }] })
    expect(h.rpc.mock.calls.map(([fn]) => fn)).toEqual([
      'bank_feed_syncable_accounts',
      'bank_feed_insert_inbox',
      'bank_feed_record_sync',
    ])
    expect(h.rpc.mock.calls[0][1]).toEqual({ p_user_id: USER_ID, p_account_id: null })
    expect(h.rpc.mock.calls[1][1]).toMatchObject({ p_user_id: USER_ID, p_account_id: ACCOUNT_ID })
    expect(h.rpc.mock.calls[2][1]).toMatchObject({ p_user_id: USER_ID, p_account_id: ACCOUNT_ID, p_error: null })
    expect(h.eb.fetchTransactionsAllPages).toHaveBeenCalledWith(SENTINEL_ACCOUNT_UID, expect.any(String))
  })

  it('syncs one account of the caller when account_id is given', async () => {
    const h = harness()
    const { status } = await call(h, { action: 'sync', account_id: ACCOUNT_ID })
    expect(status).toBe(200)
    expect(h.rpc.mock.calls[0][1]).toEqual({ p_user_id: USER_ID, p_account_id: ACCOUNT_ID })
  })

  it('returns 404 for another user\'s account_id (the RPC returns no row) and fetches nothing', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'sync', account_id: OTHER_ACCOUNT_ID })
    expect(status).toBe(404)
    expect(json).toEqual({ error: 'not_found' })
    expect(h.rpc.mock.calls).toEqual([['bank_feed_syncable_accounts', { p_user_id: USER_ID, p_account_id: OTHER_ACCOUNT_ID }]])
    expect(h.eb.fetchTransactionsAllPages).not.toHaveBeenCalled()
  })

  it.each(['not-a-uuid', 42, ''])('rejects account_id %s with 400', async (account_id) => {
    const h = harness()
    expect(await call(h, { action: 'sync', account_id })).toMatchObject({ status: 400, json: { error: 'bad_request' } })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('reports a per-account error without failing the request', async () => {
    const h = harness()
    h.eb.fetchTransactionsAllPages.mockRejectedValue(new BankFeedError('consent_expired', 'http 401'))
    const { status, json } = await call(h, { action: 'sync' })
    expect(status).toBe(200)
    expect(json).toEqual({ accounts: [{ id: ACCOUNT_ID, inserted: 0, pending: 0, skipped: 0, error: 'consent_expired' }] })
  })

  it('reports server_error for an account whose inbox insert fails', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_insert_inbox = () => ({ data: null, error: { code: '42501' } })
    const { status, json } = await call(h, { action: 'sync' })
    expect(status).toBe(200)
    expect(json).toEqual({ accounts: [{ id: ACCOUNT_ID, inserted: 0, pending: 0, skipped: 0, error: 'server_error' }] })
  })

  describe('an account that was just synced (synced_recently)', () => {
    const SECOND_ACCOUNT_ID = '55555555-5555-4555-8555-555555555555'
    const row = (id: string, uid: string, extra: Record<string, unknown> = {}) => ({
      id, eb_account_uid: uid, eb_session_id: SENTINEL_SESSION_ID, currency: 'SEK',
      synced_through: '2026-11-30', valid_until: '2099-01-01T00:00:00.000Z', ...extra,
    })
    const rpcNames = (h: Harness) => h.rpc.mock.calls.map(([fn]) => fn)

    it.each([
      ['a sync of every account', { action: 'sync' }],
      ['a sync of that account by id (not a 404)', { action: 'sync', account_id: ACCOUNT_ID }],
    ])('is left alone in %s: no bank call, nothing written, no error', async (_label, body) => {
      const h = harness()
      h.rpcAnswers.bank_feed_syncable_accounts = () => ({ data: [row(ACCOUNT_ID, SENTINEL_ACCOUNT_UID, { synced_recently: true })], error: null })
      const { status, json } = await call(h, body)
      expect(status).toBe(200)
      expect(json).toEqual({ accounts: [{ id: ACCOUNT_ID, inserted: 0, pending: 0, skipped: 0 }] })
      expect(h.eb.fetchTransactionsAllPages).not.toHaveBeenCalled()
      expect(rpcNames(h)).toEqual(['bank_feed_syncable_accounts'])
      const lines = loggedText().split('\n').filter((l) => l.includes(ACCOUNT_ID))
      expect(lines).toEqual([`bank-feed: sync account ${ACCOUNT_ID} not fetched: synced recently`])
    })

    it('does not hold back the other accounts', async () => {
      const h = harness()
      h.rpcAnswers.bank_feed_syncable_accounts = () => ({
        data: [
          row(ACCOUNT_ID, SENTINEL_ACCOUNT_UID, { synced_recently: true }),
          row(SECOND_ACCOUNT_ID, 'eb-second', { synced_recently: false }),
        ],
        error: null,
      })
      const { json } = await call(h, { action: 'sync' })
      expect(json).toEqual({
        accounts: [
          { id: ACCOUNT_ID, inserted: 0, pending: 0, skipped: 0 },
          { id: SECOND_ACCOUNT_ID, inserted: 2, pending: 0, skipped: 0 },
        ],
      })
      expect(h.eb.fetchTransactionsAllPages.mock.calls.map(([uid]) => uid)).toEqual(['eb-second'])
      expect(h.rpc.mock.calls.slice(1).map(([, args]) => args.p_account_id)).toEqual([SECOND_ACCOUNT_ID, SECOND_ACCOUNT_ID])
    })

    it.each([
      ['missing (a database without the column)', {}],
      ['null', { synced_recently: null }],
      ['the string "true"', { synced_recently: 'true' }],
    ])('is fetched as usual when the flag is %s', async (_label, extra) => {
      const h = harness()
      h.rpcAnswers.bank_feed_syncable_accounts = () => ({ data: [row(ACCOUNT_ID, SENTINEL_ACCOUNT_UID, extra)], error: null })
      const { json } = await call(h, { action: 'sync' })
      expect(json).toEqual({ accounts: [{ id: ACCOUNT_ID, inserted: 2, pending: 0, skipped: 0 }] })
      expect(h.eb.fetchTransactionsAllPages).toHaveBeenCalledTimes(1)
    })
  })

  it('returns 500 when listing syncable accounts fails', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_syncable_accounts = () => ({ data: null, error: { code: '42501' } })
    expect(await call(h, { action: 'sync' })).toMatchObject({ status: 500, json: { error: 'server_error' } })
  })
})

describe('bank-feed handler — disconnect', () => {
  it('revokes the caller\'s session locally, then remotely', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'disconnect', account_id: ACCOUNT_ID })
    expect(status).toBe(200)
    expect(json).toEqual({ removed_accounts: 2 })
    expect(h.rpc.mock.calls).toEqual([['bank_feed_disconnect', { p_user_id: USER_ID, p_account_id: ACCOUNT_ID }]])
    expect(h.eb.deleteSession.mock.calls).toEqual([[SENTINEL_SESSION_ID]])
  })

  it('returns 404 for another user\'s account_id (the RPC returns no row) and revokes nothing remotely', async () => {
    const h = harness()
    const { status, json } = await call(h, { action: 'disconnect', account_id: OTHER_ACCOUNT_ID })
    expect(status).toBe(404)
    expect(json).toEqual({ error: 'not_found' })
    expect(h.eb.deleteSession).not.toHaveBeenCalled()
  })

  it.each([undefined, 'not-a-uuid', 7])('rejects account_id %s with 400', async (account_id) => {
    const h = harness()
    expect(await call(h, { action: 'disconnect', account_id })).toMatchObject({ status: 400, json: { error: 'bad_request' } })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('returns 500 when the disconnect RPC fails', async () => {
    const h = harness()
    h.rpcAnswers.bank_feed_disconnect = () => ({ data: null, error: { code: '40001' } })
    expect(await call(h, { action: 'disconnect', account_id: ACCOUNT_ID })).toMatchObject({ status: 500, json: { error: 'server_error' } })
    expect(h.eb.deleteSession).not.toHaveBeenCalled()
  })
})

// ── The caller's identity comes only from Auth ──────────────────────────────

describe('bank-feed handler — user id comes only from Auth', () => {
  const spoof = { user_id: OTHER_USER_ID, p_user_id: OTHER_USER_ID, userId: OTHER_USER_ID }
  const actions: [string, Record<string, unknown>][] = [
    ['start', { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' }],
    ['complete', { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }],
    ['sync (all)', { action: 'sync' }],
    ['sync (one)', { action: 'sync', account_id: ACCOUNT_ID }],
    ['disconnect', { action: 'disconnect', account_id: ACCOUNT_ID }],
  ]

  it.each(actions)('%s ignores user_id/p_user_id in the body: every RPC gets the Auth user id', async (_label, body) => {
    const h = harness()
    const { status } = await call(h, { ...body, ...spoof })
    expect(status).toBe(200)
    expect(h.rpc).toHaveBeenCalled()
    for (const [, args] of h.rpc.mock.calls) {
      expect(args.p_user_id).toBe(USER_ID)
      expect(Object.values(args)).not.toContain(OTHER_USER_ID)
    }
  })

  it('follows whichever user Auth resolves, not the body', async () => {
    const h = harness()
    h.getUser.mockResolvedValue({ data: { user: { id: OTHER_USER_ID } }, error: null })
    await call(h, { action: 'sync', user_id: USER_ID, p_user_id: USER_ID })
    expect(h.rpc.mock.calls.length).toBeGreaterThan(0)
    for (const [, args] of h.rpc.mock.calls) expect(args.p_user_id).toBe(OTHER_USER_ID)
  })
})

// ── Logging never carries secrets ───────────────────────────────────────────

describe('bank-feed handler — logging', () => {
  type Scenario = [string, (h: Harness) => void, unknown, CallOpts?]
  const startBody = { action: 'start', aspsp_name: BANK.name, country: 'SE', fronted_by: 'a' }
  const completeBody = { action: 'complete', code: SENTINEL_CODE, state: SENTINEL_STATE }
  const dbError = (code: string): RpcHandler => () => ({ data: null, error: { code, message: `${SENTINEL_CODE} ${SENTINEL_STATE}`, details: SENTINEL_SESSION_ID } as RpcError })
  const ebLeak = () => new Error(`${SENTINEL_SESSION_ID} ${SENTINEL_CODE} ${SENTINEL_PRIVATE_KEY}`)

  const scenarios: Scenario[] = [
    ['list_banks ok', () => {}, { action: 'list_banks', country: 'SE' }],
    ['list_banks eb down', (h) => { h.eb.listAspsps.mockRejectedValue(new BankFeedError('bank_unavailable', 'http 503')) }, { action: 'list_banks', country: 'SE' }],
    ['list_banks eb raw error', (h) => { h.eb.listAspsps.mockRejectedValue(ebLeak()) }, { action: 'list_banks', country: 'SE' }],
    ['start ok', () => {}, startBody],
    ['start db error', (h) => { h.rpcAnswers.bank_feed_create_auth_state = dbError('23514') }, startBody],
    ['start rate limited', (h) => { h.rpcAnswers.bank_feed_create_auth_state = dbError('P0001') }, startBody],
    ['start eb error', (h) => { h.eb.startAuth.mockRejectedValue(new BankFeedError('server_error', 'http 400')) }, startBody],
    ['complete ok', () => {}, completeBody],
    ['complete invalid state', (h) => { h.rpcAnswers.bank_feed_consume_auth_state = () => ({ data: [], error: null }) }, completeBody],
    ['complete consume db error', (h) => { h.rpcAnswers.bank_feed_consume_auth_state = dbError('40001') }, completeBody],
    ['complete session eb error', (h) => { h.eb.createSession.mockRejectedValue(new BankFeedError('server_error', 'invalid response')) }, completeBody],
    ['complete session raw error', (h) => { h.eb.createSession.mockRejectedValue(ebLeak()) }, completeBody],
    ['complete no SEK + delete fails', (h) => {
      h.eb.createSession.mockResolvedValue(session({ accounts: [] }))
      h.eb.deleteSession.mockRejectedValue(ebLeak())
    }, completeBody],
    ['complete store fails', (h) => { h.rpcAnswers.bank_feed_create_session = dbError('23505') }, completeBody],
    ['complete bad shape', (h) => { h.rpcAnswers.bank_feed_create_session = () => ({ data: { stale_eb_session_ids: [SENTINEL_STALE_SESSION_ID] }, error: null }) }, completeBody],
    ['complete stale delete fails', (h) => { h.eb.deleteSession.mockRejectedValue(new BankFeedError('bank_unavailable', 'timeout')) }, completeBody],
    ['sync ok', () => {}, { action: 'sync' }],
    ['sync synced recently', (h) => {
      h.rpcAnswers.bank_feed_syncable_accounts = () => ({
        data: [{ id: ACCOUNT_ID, eb_account_uid: SENTINEL_ACCOUNT_UID, eb_session_id: SENTINEL_SESSION_ID, currency: 'SEK', synced_through: null, valid_until: '2099-01-01T00:00:00.000Z', synced_recently: true }],
        error: null,
      })
    }, { action: 'sync' }],
    ['sync list db error', (h) => { h.rpcAnswers.bank_feed_syncable_accounts = dbError('42501') }, { action: 'sync' }],
    ['sync fetch error', (h) => { h.eb.fetchTransactionsAllPages.mockRejectedValue(ebLeak()) }, { action: 'sync' }],
    ['sync insert error', (h) => { h.rpcAnswers.bank_feed_insert_inbox = dbError('42501') }, { action: 'sync' }],
    ['sync record error', (h) => { h.rpcAnswers.bank_feed_record_sync = dbError('42501') }, { action: 'sync' }],
    ['sync not found', () => {}, { action: 'sync', account_id: OTHER_ACCOUNT_ID }],
    ['disconnect ok', () => {}, { action: 'disconnect', account_id: ACCOUNT_ID }],
    ['disconnect remote fails', (h) => { h.eb.deleteSession.mockRejectedValue(ebLeak()) }, { action: 'disconnect', account_id: ACCOUNT_ID }],
    ['disconnect db error', (h) => { h.rpcAnswers.bank_feed_disconnect = dbError('40001') }, { action: 'disconnect', account_id: ACCOUNT_ID }],
    ['disconnect not found', () => {}, { action: 'disconnect', account_id: OTHER_ACCOUNT_ID }],
    ['no auth', () => {}, completeBody, { auth: null }],
    ['auth rejected', (h) => { h.getUser.mockResolvedValue({ data: { user: null }, error: { message: SENTINEL_JWT } }) }, completeBody],
    ['auth throws', (h) => { h.getUser.mockRejectedValue(new Error(SENTINEL_JWT)) }, completeBody],
    ['second factor missing', (h) => {
      h.getUser.mockResolvedValue({ data: { user: { id: USER_ID, factors: [factor('verified')] } }, error: null })
    }, completeBody],
    ['missing private key', (h) => { h.env.ENABLE_BANKING_PRIVATE_KEY = undefined }, completeBody],
    ['missing service key', (h) => { h.env.SUPABASE_SECRET_KEYS = undefined }, completeBody],
    ['missing app origin', (h) => { h.env.APP_ORIGIN = undefined }, completeBody],
    ['bad json', () => {}, null, { rawBody: `{"code":"${SENTINEL_CODE}"` }],
    ['too large', () => {}, { ...completeBody, pad: 'x'.repeat(17 * 1024) }],
  ]

  it('never logs the code, state, session id, JWT, keys or redirect in any action or error path', async () => {
    const generatedStates: string[] = []
    for (const [, setup, body, opts] of scenarios) {
      const h = harness()
      setup(h)
      await call(h, body, opts)
      for (const [fn, args] of h.rpc.mock.calls) {
        if (fn === 'bank_feed_create_auth_state') generatedStates.push(String(args.p_state))
      }
    }
    expect(generatedStates.length).toBeGreaterThan(0)

    const logged = loggedText()
    // The sentinels must be absent while the log is non-empty (the spies work).
    expect(logged).toContain('bank-feed:')
    const sentinels = [
      SENTINEL_JWT,
      SENTINEL_ANON_KEY,
      SENTINEL_SECRET_KEY,
      SENTINEL_APP_ID,
      'SENTINELPRIVATEKEYMATERIAL',
      SENTINEL_CODE,
      SENTINEL_STATE,
      SENTINEL_SESSION_ID,
      SENTINEL_STALE_SESSION_ID,
      SENTINEL_ACCOUNT_UID,
      SENTINEL_REDIRECT,
      SENTINEL_FACTOR_ID,
      SENTINEL_FACTOR_NAME,
      ...generatedStates,
    ]
    for (const s of sentinels) expect(logged).not.toContain(s)
  })
})
