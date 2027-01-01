// salary-transfer-confirm — plan 172. PUBLIC, UNAUTHENTICATED endpoint
// (verify_jwt = false in supabase/config.toml) behind the emailed
// `<APP_ORIGIN>/#/overforing/<token>` page. Structural copy of
// salary-reminder/index.ts with the same guarantees. The bearer link token is
// the only credential: 32 random bytes (256 bits), minted by salary-email-send
// for ONE month row's figure and its payer, only its sha256 stored, valid for
// 60 days unless revoked (a newer link sent, in-app confirm, undo).
//
//   POST {action:'context', token}
//     → {month, payerName, payeeName, amount, status:'awaiting'|'confirmed'|'changed', confirmedAt?}
//     READ-ONLY: it never confirms (link scanners and previews open the page).
//   POST {action:'confirm', token}
//     → {status:'confirmed'|'already_confirmed'|'changed', confirmedAt?}
//     Idempotent: a second press writes nothing and answers already_confirmed.
//
// The same link and page confirm a settlement in Månadsavslut. Its context has
// kind:'monthend', label and currency in place of month; confirm is the same. A
// token is looked up among Löner's first, then among Månadsavslut's.
//
// `amount` is the MINTED figure (what the email said). 'changed' means the
// month's figure was edited since the email went out: the token can never
// confirm a different figure.
//
// Response-code ordering is chosen so an unauthenticated caller can learn
// nothing about token validity: method (405), size (413), JSON shape and
// action (400) are all decided BEFORE the token is looked at and never depend
// on it. Every token failure — bad format, unknown, revoked, expired, payer
// slot reassigned, payer no longer a member, revoked between context and
// confirm — returns the byte-identical 404 {"error":"invalid_link"}. Only a
// valid token holder ever sees 200/500. (A malformed token skips the DB round
// trip, so timing can reveal "not even the right shape" — public knowledge.)
//
// The token checks live in the database: public.salary_transfer_token_context
// returns NULL for every unusable token, and
// public.confirm_salary_transfer_by_token re-checks under the month lock and
// raises P0002 for one that died in between. Both are service-role only.
//
// Logging: token row id + household id only; never the token, a hash, an
// address, a name or an amount. DB errors return a generic 500.
import { createClient, type SupabaseClient } from '../_shared/supabase.ts'
import {
  adminKey,
  isTokenFormat,
  monthEndContextResponse,
  resultTokenId,
  toHex,
  transferConfirmResponse,
  transferContextResponse,
} from '../_shared/salary-reminder-logic.ts'

const MAX_BODY_BYTES = 4 * 1024

class HttpError extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) {
    super(String(body.error))
  }
}
const INVALID_LINK = () => new HttpError(404, { error: 'invalid_link' })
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

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return toHex(new Uint8Array(digest))
}

interface TokenRef { id: string; household_id: string; of: 'salary' | 'monthend' }

function dbFail(where: string, code: string | undefined, token?: TokenRef): never {
  const ctx = token ? ` token ${token.id} household ${token.household_id}` : ''
  console.error(`salary-transfer-confirm: ${where} failed${ctx}: ${code ?? 'error'}`)
  throw SERVER_ERROR()
}

// Resolve a token to its context. Any unusable token → INVALID_LINK.
async function resolveToken(supabase: SupabaseClient, token: unknown): Promise<{ ref: TokenRef; raw: unknown }> {
  if (!isTokenFormat(token)) throw INVALID_LINK()
  const p_token_hash = await sha256Hex(token)
  for (const of of ['salary', 'monthend'] as const) {
    const { data, error } = await supabase.rpc(`${of}_transfer_token_context`, { p_token_hash })
    if (error) dbFail(`${of} token lookup`, error.code)
    if (data === null || data === undefined) continue
    const id = resultTokenId(data)
    const householdId = (data as Record<string, unknown>)?.household_id
    if (!id || typeof householdId !== 'string') dbFail(`${of} token lookup`, 'malformed result')
    return { ref: { id, household_id: householdId, of }, raw: data }
  }
  throw INVALID_LINK()
}

function handleContext(ref: TokenRef, raw: unknown) {
  const out = ref.of === 'monthend' ? monthEndContextResponse(raw) : transferContextResponse(raw)
  if (!out) dbFail('context', 'malformed result', ref)
  return out
}

async function handleConfirm(supabase: SupabaseClient, ref: TokenRef) {
  const { data, error } = await supabase.rpc(`confirm_${ref.of}_transfer_by_token`, { p_token_id: ref.id })
  // P0002: the token died between the lookup and the confirm (revoked,
  // expired, payer no longer a member) — the same 404 as every other failure.
  if (error?.code === 'P0002') throw INVALID_LINK()
  if (error) dbFail('confirm', error.code, ref)
  const out = transferConfirmResponse(data)
  if (!out) dbFail('confirm', 'malformed result', ref)
  console.log(`salary-transfer-confirm: confirm token ${ref.id} household ${ref.household_id} → ${out.status}`)
  return out
}

Deno.serve(async (req: Request) => {
  const appOriginRaw = Deno.env.get('APP_ORIGIN')
  if (!appOriginRaw) {
    console.error('salary-transfer-confirm: APP_ORIGIN is not set')
    return new Response(JSON.stringify({ error: 'server_error' }), {
      status: 500, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  }
  const appOrigin = appOriginRaw.replace(/\/$/, '')

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(appOrigin) })

  try {
    if (req.method !== 'POST') throw new HttpError(405, { error: 'method_not_allowed' })

    const raw = await readCappedBody(req)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw new HttpError(400, { error: 'bad_request' })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, { error: 'bad_request' })
    const payload = body as Record<string, unknown>
    if (payload.action !== 'context' && payload.action !== 'confirm') throw new HttpError(400, { error: 'bad_request' })

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceKey = adminKey({
      SUPABASE_SECRET_KEYS: Deno.env.get('SUPABASE_SECRET_KEYS'),
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    })
    if (!supabaseUrl || !serviceKey) {
      console.error('salary-transfer-confirm: SUPABASE_URL / SUPABASE_SECRET_KEYS are not set')
      throw SERVER_ERROR()
    }
    const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

    const { ref, raw: context } = await resolveToken(supabase, payload.token)
    const result = payload.action === 'context'
      ? handleContext(ref, context)
      : await handleConfirm(supabase, ref)
    return respond(appOrigin, 200, result)
  } catch (err) {
    if (err instanceof HttpError) return respond(appOrigin, err.status, err.body)
    console.error(`salary-transfer-confirm: unexpected error: ${err instanceof Error ? err.name : 'unknown'}`)
    return respond(appOrigin, 500, { error: 'server_error' })
  }
})
