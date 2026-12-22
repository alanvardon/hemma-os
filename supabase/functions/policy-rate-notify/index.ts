// policy-rate-notify — plan 72. Scheduled DAILY (via prod-only pg_cron, see
// README.md) to email every household when the policy rate (styrränta)
// value differs from the last one that household was emailed. No decision
// calendar (see logic.ts header): the email arrives on the rate's effective
// date, and the fetched window gives the "gällande från" date.
//
// Not invoked from the browser — no CORS handling needed. Invoked by pg_cron,
// or manually by the owner, with one of the project's secret keys
// (`sb_secret_…`) in the apikey header or as Bearer. verify_jwt is OFF for this
// function (those keys aren't JWTs, and the gateway's check lets the public anon
// key through anyway), so the in-function isTrustedServerCaller check is the
// only gate (plan 147). The legacy service_role key also passes;
// anon/publishable keys get 403. Every run is idempotent via notification_state.
//
// Logging: household ids, counts, the public rate and error messages only.
// NEVER an address, a key, a raw error object or another service's reply. The
// caller gets `server_error`; the reason is in the log.
//
// SWEA must be called server-side (it 200s with an empty body when an Origin
// header is present — see riksbank-proxy/index.ts).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  buildNotificationEmail,
  currentRate,
  errorText,
  parseObservations,
  parsePoint,
  serializePoint,
  shouldNotify,
  type RatePoint,
} from './logic.ts'
import { sendEmail } from '../_shared/resend.ts'
import { adminKey, isTrustedServerCaller } from '../_shared/salary-reminder-logic.ts'

const SERIES = 'SECBREPOEFF'
const SWEA_BASE = 'https://api.riksbank.se/swea/v1'
// Long enough that the latest rate's effective date is inside the window for
// any realistic gap between moves; the rate itself is always the latest value.
const WINDOW_DAYS = 400

function stockholmToday(): string {
  // en-CA formats as YYYY-MM-DD, the SWEA date format.
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Stockholm' })
}

function daysBefore(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

async function fetchCurrentRate(today: string): Promise<RatePoint> {
  const res = await fetch(`${SWEA_BASE}/Observations/${SERIES}/${daysBefore(today, WINDOW_DAYS)}/${today}`)
  if (!res.ok) throw new Error(`riksbank SWEA observations fetch failed: ${res.status}`)
  return currentRate(parseObservations(await res.json()))
}

Deno.serve(async (req: Request) => {
  try {
    const keyEnv = {
      SUPABASE_SECRET_KEYS: Deno.env.get('SUPABASE_SECRET_KEYS'),
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    }
    if (!isTrustedServerCaller({ apikey: req.headers.get('apikey'), authorization: req.headers.get('Authorization') }, keyEnv)) {
      return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const today = stockholmToday()

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceKey = adminKey(keyEnv)
    if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL / SUPABASE_SECRET_KEYS are not set')

    // Owner-facing link in the email body (plan 130). Read at call time
    // rather than hard-coded, since the prod origin moved once already
    // (plan 130) and plan 132 reuses the same secret. Fail loud rather than
    // silently linking somewhere wrong.
    const appOriginRaw = Deno.env.get('APP_ORIGIN')
    if (!appOriginRaw) throw new Error('APP_ORIGIN is not set')
    const appOrigin = appOriginRaw.replace(/\/$/, '')
    const appUrl = `${appOrigin}/#/bolanekoll`

    const current = await fetchCurrentRate(today)
    const supabase = createClient(supabaseUrl, serviceKey)

    // household_members is in the exposed `public` schema (queryable via the
    // normal REST client); auth.users is NOT exposed via PostgREST (only
    // `public`/`graphql_public` are, per supabase/config.toml [api].schemas),
    // so member emails must come from the Admin Auth API instead of a
    // PostgREST embed — the same reason household_roster() exists as a
    // security-definer RPC for the browser client (20260705190000_household_roster.sql).
    const { data: members, error: membersError } = await supabase.from('household_members').select('household_id, user_id')
    if (membersError) throw new Error(`failed to load household_members: ${membersError.message}`)

    const emailByUserId = new Map<string, string>()
    for (let page = 1; ; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 })
      if (error) throw new Error(`failed to list users: ${error.message}`)
      for (const user of data.users) if (user.email) emailByUserId.set(user.id, user.email)
      if (data.users.length < 200) break
    }

    const emailsByHousehold = new Map<string, string[]>()
    for (const row of members ?? []) {
      const email = emailByUserId.get(row.user_id)
      if (!email) continue
      const list = emailsByHousehold.get(row.household_id) ?? []
      list.push(email)
      emailsByHousehold.set(row.household_id, list)
    }

    const { data: stateRows, error: stateError } = await supabase
      .from('notification_state')
      .select('household_id, value')
      .eq('key', 'policy_rate')
    if (stateError) throw new Error(`failed to load notification_state: ${stateError.message}`)

    const storedByHousehold = new Map<string, string>()
    for (const row of stateRows ?? []) storedByHousehold.set(row.household_id, row.value)

    let notified = 0
    let failures = 0

    for (const [householdId, recipients] of emailsByHousehold) {
      const stored = storedByHousehold.get(householdId) ?? null
      if (!shouldNotify(stored, current)) continue

      try {
        const previous = parsePoint(stored)
        const email = buildNotificationEmail(previous, current, appUrl)
        const env = {
          apiKey: Deno.env.get('RESEND_API_KEY'),
          from: Deno.env.get('RESEND_FROM'),
          dryRun: Deno.env.get('EMAIL_DRY_RUN') === '1',
        }
        await sendEmail(env, recipients, email)

        const { error: upsertError } = await supabase
          .from('notification_state')
          .upsert(
            { household_id: householdId, key: 'policy_rate', value: serializePoint(current), notified_at: new Date().toISOString() },
            { onConflict: 'household_id,key' },
          )
        if (upsertError) throw new Error(`failed to record notification_state: ${upsertError.message}`)

        notified++
      } catch (err) {
        // Fail loud per plan 44: never swallow — log and keep going so one
        // household's failure doesn't block the rest, but surface it via a
        // non-2xx response so cron logs show it.
        console.error(`policy-rate-notify: failed for household ${householdId}: ${errorText(err)}`)
        failures++
      }
    }

    const summary = { ok: failures === 0, notified, failures, ratePoint: current }
    console.log('policy-rate-notify:', JSON.stringify(summary))
    return new Response(JSON.stringify(summary), {
      status: failures === 0 ? 200 : 500,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error(`policy-rate-notify: fatal error: ${errorText(err)}`)
    return new Response(JSON.stringify({ ok: false, error: 'server_error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
