// Pure logic for plan 132's monthly salary-submission emails: send-day and
// month arithmetic, token expiry, the modal's prefill split, payload
// validation and the reminder email body. Plan 139 adds the salary-email
// outbox decision and the partner / month-results email bodies.
//
// NO IMPORTS, on purpose: both the Deno Edge Functions
// (salary-reminder-send, salary-reminder, salary-email-send) and Vitest in web/ load this file
// directly by relative path (web/src/lib/salary-reminder-logic.test.ts).
// Every function is pure and deterministic — callers pass `now` in; nothing
// here reads the clock or the environment.
//
// The salary transfer is deliberately NOT computed here: it lives only in
// private.finalize_salary_month (SQL), so there is a single server-side source.
// The results email only DISPLAYS the stored row's figures.

const STOCKHOLM = 'Europe/Stockholm'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

const DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

/** Default when a household has no salary_reminder_settings row (plan 132 D10). */
export const DEFAULT_SEND_DAY = 25

// ── Time zone helpers ───────────────────────────────────────────────────────

interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number }

// Wall-clock fields of `instant` in Europe/Stockholm. formatToParts with
// numeric fields is locale-independent in both V8 (Node) and Deno.
function stockholmWallClock(instant: Date): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: STOCKHOLM,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') }
}

// Stockholm's UTC offset (ms) at `instant`: +1 h (CET) or +2 h (CEST).
function stockholmOffsetMs(instant: Date): number {
  const w = stockholmWallClock(instant)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  const truncated = instant.getTime() - (instant.getTime() % 1000 + 1000) % 1000
  return asUtc - truncated
}

// The UTC instant at which Stockholm's wall clock reads 00:00 on the given
// date. Only used for the 1st of a month, which is never inside a DST
// transition (those happen on the last Sunday of March/October at 01:00 UTC),
// so the wall-clock time always exists and is unambiguous.
function stockholmMidnight(year: number, month: number, day: number): Date {
  const naive = Date.UTC(year, month - 1, day)
  // Two passes converge: the first guess may sit on the other side of a DST
  // change relative to the target, the second uses the offset at the target.
  let guess = naive - stockholmOffsetMs(new Date(naive))
  guess = naive - stockholmOffsetMs(new Date(guess))
  return new Date(guess)
}

const pad2 = (n: number) => String(n).padStart(2, '0')

// ── Dates and send day ─────────────────────────────────────────────────────

/** Today's calendar date in Europe/Stockholm as `YYYY-MM-DD`. */
export function stockholmToday(now: Date): string {
  const w = stockholmWallClock(now)
  return `${w.year}-${pad2(w.month)}-${pad2(w.day)}`
}

/**
 * Whether `today` (a Stockholm `YYYY-MM-DD`) is this household's send day.
 * `null` settings (no row) means enabled on day 25 (D10). A disabled row
 * never sends. A malformed `today` never sends.
 */
export function isSendDay(today: string, settings: { enabled: boolean; send_day: number } | null): boolean {
  const m = DATE_RE.exec(today)
  if (!m) return false
  const effective = settings ?? { enabled: true, send_day: DEFAULT_SEND_DAY }
  if (!effective.enabled) return false
  return Number(m[3]) === effective.send_day
}

/** The `YYYY-MM` month a reminder sent on `today` (`YYYY-MM-DD`) is for. Throws on malformed input. */
export function monthFor(today: string): string {
  if (!DATE_RE.test(today)) throw new Error(`monthFor: expected YYYY-MM-DD, got ${JSON.stringify(today)}`)
  return today.slice(0, 7)
}

/**
 * When a token for `month` (`YYYY-MM`) stops being valid (D8: "until the end
 * of the following month", Europe/Stockholm).
 *
 * EXCLUSIVE bound: returns 00:00 Stockholm time on the 1st of month+2. The
 * token is valid while `expires_at > now()`, so the whole last day of month+1
 * (up to 23:59:59.999 Stockholm) is still valid and the first instant of
 * month+2 is not. Example: month 2026-10 → 2026-12-01T00:00 CET =
 * 2026-11-30T23:00:00Z. Handles CET/CEST and year rollover. Throws on a
 * malformed month.
 */
export function tokenExpiry(month: string): Date {
  const m = MONTH_RE.exec(month)
  if (!m) throw new Error(`tokenExpiry: expected YYYY-MM, got ${JSON.stringify(month)}`)
  const zeroBased = Number(m[2]) - 1 + 2
  const year = Number(m[1]) + Math.floor(zeroBased / 12)
  return stockholmMidnight(year, (zeroBased % 12) + 1, 1)
}

// ── Prefill ─────────────────────────────────────────────────────────────────

export interface SalaryHalfItem { label: string; amount: number }

export const PREFILL_FALLBACK: SalaryHalfItem = { label: 'Lön / Salary', amount: 0 }

/**
 * Split the Hushållsbudget baseline incomes (`tool_state.hushallsbudget
 * .data.incomes`) into one slot's prefill rows, mirroring SalaryModal's
 * prefillItems (web/src/routes/Hushallsbudget.tsx) exactly:
 *   - slot 'b' gets rows with `owner === 'b'`;
 *   - slot 'a' gets every other row (`owner !== 'b'`), INCLUDING 'joint' and
 *     rows with a missing/unknown owner — the modal's deliberate quirk;
 *   - each row maps to `{label, amount}` as stored (no trimming, like the modal);
 *   - no rows for the slot → a single `{label: 'Lön / Salary', amount: 0}`.
 *
 * Defensive (raw jsonb, never throws): a non-array `incomes` is treated as
 * empty (→ fallback). Entries that are not plain objects, whose `label` is not
 * a string, or whose `amount` is not a finite number are skipped — the typed
 * client store would never produce them, and passing junk into a financial
 * form is worse than leaving the row out.
 */
export function splitPrefill(incomes: unknown, slot: 'a' | 'b'): SalaryHalfItem[] {
  const rows = Array.isArray(incomes) ? incomes : []
  const out: SalaryHalfItem[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const { owner, label, amount } = row as Record<string, unknown>
    if (typeof label !== 'string') continue
    if (typeof amount !== 'number' || !Number.isFinite(amount)) continue
    const isB = owner === 'b'
    if (slot === 'b' ? !isB : isB) continue
    out.push({ label, amount })
  }
  return out.length ? out : [{ ...PREFILL_FALLBACK }]
}

// ── Validation ──────────────────────────────────────────────────────────────

export const MAX_ITEMS = 20
export const MAX_LABEL_LENGTH = 80
export const MAX_ABS_AMOUNT = 10_000_000
export const MAX_NOTE_LENGTH = 200

export type ValidateHalfResult =
  | { ok: true; items: SalaryHalfItem[]; note: string | null }
  | { ok: false; field: string; error: string }

/**
 * Validate one person's submitted half (`{items, note}`) from the public
 * page. Reject, never clamp or coerce:
 *   - body must be an object; `items` must be an array of AT MOST 20 entries,
 *     counted on the RAW submitted array (before dropping empties), so the
 *     server's limit matches what the page let the user build;
 *   - each item must be an object with a string `label` (≤ 80 chars after
 *     trim) and a `number` `amount` that is finite with |amount| ≤ 10 000 000
 *     (negatives allowed, e.g. a tax back-payment; strings are rejected, no
 *     coercion);
 *   - `note` may be absent/null or a string ≤ 200 chars after trim; an empty
 *     trimmed note becomes null.
 * After validation labels are trimmed and items with an empty label AND a
 * zero amount are dropped (same rule as buildSubmission / the modal).
 * Field paths: 'body', 'items', 'items[i]', 'items[i].label',
 * 'items[i].amount', 'note'.
 */
export function validateHalf(input: unknown): ValidateHalfResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, field: 'body', error: 'Expected an object with items and note.' }
  }
  const { items, note } = input as Record<string, unknown>
  if (!Array.isArray(items)) return { ok: false, field: 'items', error: 'Items must be a list.' }
  if (items.length > MAX_ITEMS) return { ok: false, field: 'items', error: `At most ${MAX_ITEMS} income rows.` }

  const kept: SalaryHalfItem[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, field: `items[${i}]`, error: 'Each income row must be an object.' }
    }
    const { label, amount } = item as Record<string, unknown>
    if (typeof label !== 'string') return { ok: false, field: `items[${i}].label`, error: 'Income name must be text.' }
    const trimmed = label.trim()
    if (trimmed.length > MAX_LABEL_LENGTH) {
      return { ok: false, field: `items[${i}].label`, error: `Income name must be at most ${MAX_LABEL_LENGTH} characters.` }
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      return { ok: false, field: `items[${i}].amount`, error: 'Amount must be a number.' }
    }
    if (Math.abs(amount) > MAX_ABS_AMOUNT) {
      return { ok: false, field: `items[${i}].amount`, error: 'Amount must be at most 10 000 000 kr either way.' }
    }
    if (trimmed === '' && amount === 0) continue
    kept.push({ label: trimmed, amount })
  }

  let normalisedNote: string | null = null
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string') return { ok: false, field: 'note', error: 'Note must be text.' }
    const t = note.trim()
    if (t.length > MAX_NOTE_LENGTH) return { ok: false, field: 'note', error: `Note must be at most ${MAX_NOTE_LENGTH} characters.` }
    normalisedNote = t === '' ? null : t
  }

  return { ok: true, items: kept, note: normalisedNote }
}

// ── Email ───────────────────────────────────────────────────────────────────

/** `YYYY-MM` → `October 2026`. Falls back to the raw string if malformed. */
export function monthLabelEn(month: string): string {
  const m = MONTH_RE.exec(month)
  if (!m) return month
  return `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}`
}

/**
 * The last calendar day (Stockholm) on which a token with this exclusive
 * `expiresAt` still works, as `30 November 2026`.
 */
export function lastValidDayEn(expiresAt: Date): string {
  const w = stockholmWallClock(new Date(expiresAt.getTime() - 1))
  return `${w.day} ${MONTH_NAMES[w.month - 1]} ${w.year}`
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface ReminderEmail { subject: string; html: string; text: string }

/**
 * The monthly reminder (English, matching the modal — D9). Contains the
 * recipient's display name, the month, one link and its expiry. It NEVER
 * contains amounts. `link` is a full `<APP_ORIGIN>/#/lon/<token>` URL built by
 * the caller; it is escaped for the href too.
 */
export function buildReminderEmail({ displayName, month, link, expiresAt }: {
  displayName: string; month: string; link: string; expiresAt: Date
}): ReminderEmail {
  const monthText = monthLabelEn(month)
  const lastDay = lastValidDayEn(expiresAt)
  const subject = `Submit your salary for ${monthText}`
  const greeting = `Hi ${displayName},`
  const intro = `It's time to log your salary for ${monthText} in Hemma OS. Enter your own income and you're done — your partner gets their own link.`
  const validity = `The link works without logging in and expires after ${lastDay}.`

  const text = `${greeting}\n\n${intro}\n\nSubmit your salary: ${link}\n\n${validity}\n`

  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#2f5e45;color:#ffffff;text-decoration:none;font-weight:600">Submit your salary</a></p>`,
    `<p style="color:#5b6660;font-size:14px">${escapeHtml(validity)}</p>`,
  ].join('')

  return { subject, html, text }
}

// ── Local dry-run guard (Stage 3) ───────────────────────────────────────────

/**
 * Whether salary-reminder-send may log the raw link (a live credential) for
 * local testing. True ONLY when EMAIL_DRY_RUN is exactly '1' AND SUPABASE_URL
 * parses and its host is not supabase.co or a subdomain of it. Missing or
 * unparseable URL → false (fail closed).
 */
export function isLocalDryRunLinkLoggingAllowed(env: { EMAIL_DRY_RUN?: string; SUPABASE_URL?: string }): boolean {
  if (env.EMAIL_DRY_RUN !== '1') return false
  if (!env.SUPABASE_URL) return false
  let host: string
  try {
    host = new URL(env.SUPABASE_URL).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  if (!host) return false
  return host !== 'supabase.co' && !host.endsWith('.supabase.co')
}

/**
 * The exact log line salary-reminder-send writes for a minted link, or null
 * when it must not log it. The ONLY place the raw link may reach a log; it is
 * gated on isLocalDryRunLinkLoggingAllowed so a production token (a live
 * credential) can never be logged.
 */
export function localDryRunLinkLine(
  env: { EMAIL_DRY_RUN?: string; SUPABASE_URL?: string },
  slot: 'a' | 'b',
  link: string,
): string | null {
  return isLocalDryRunLinkLoggingAllowed(env) ? `[local dry-run] ${slot} link: ${link}` : null
}

// ── Tokens and names (Stage 3) ──────────────────────────────────────────────

/** A link token is 32 random bytes as unpadded base64url: exactly 43 chars. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function isTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token)
}

/** Unpadded base64url of raw bytes (the token encoding). */
export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Lower-case hex of raw bytes (matches Postgres encode(…, 'hex')). */
export function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

/**
 * A slot's display name, mirroring private.household_person_display_name /
 * private.resolve_person_name (plan 111): the assigned account's profile name,
 * else the assigned email, else "Person A"/"Person B".
 */
export function personDisplayName(
  profileName: string | null | undefined,
  assignedEmail: string | null | undefined,
  slot: 'a' | 'b',
): string {
  if (assignedEmail) return profileName || assignedEmail
  return `Person ${slot.toUpperCase()}`
}

export type FinalizeOutcome = 'finalized' | 'pending' | 'already_logged' | 'zero_total'
export type SubmitStatus = 'submitted' | 'finalized' | 'already_logged' | 'zero_total'

/** finalize_salary_month's result → the public submit status ('pending' → 'submitted'). Null on anything unexpected. */
export function submitStatusFor(outcome: unknown): SubmitStatus | null {
  switch (outcome) {
    case 'pending': return 'submitted'
    case 'finalized':
    case 'already_logged':
    case 'zero_total':
      return outcome
    default: return null
  }
}

// ── Server-to-server auth (salary-reminder-send) ──────────────────────────────

/** Constant-time string compare; the length difference is folded in, not short-circuited. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a)
  const eb = new TextEncoder().encode(b)
  let diff = ea.length ^ eb.length
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0)
  return diff === 0
}

export interface ServerKeyEnv {
  /** JSON dictionary of the project's secret keys (`sb_secret_…`), injected by Supabase. */
  SUPABASE_SECRET_KEYS?: string
  /** Legacy service_role JWT, injected by Supabase (deprecated path). */
  SUPABASE_SERVICE_ROLE_KEY?: string
}

/** The project's secret keys, `default` first. Malformed or missing JSON → []. */
function secretKeys(env: ServerKeyEnv): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(env.SUPABASE_SECRET_KEYS ?? '')
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const dict = parsed as Record<string, unknown>
  const names = Object.keys(dict).sort((a, b) => (a === 'default' ? -1 : b === 'default' ? 1 : 0))
  return names.map((n) => dict[n]).filter((v): v is string => typeof v === 'string' && v !== '')
}

/**
 * Whether a request carries a key that may run privileged server jobs: any of
 * the project's secret keys, or the legacy service_role key, presented in the
 * `apikey` header (Supabase's documented pattern for cron/pg_net calls) or as
 * `Authorization: Bearer`. Anon/publishable keys never match. Fails closed on a
 * missing or malformed env. With verify_jwt = false this is the ONLY gate.
 */
export function isTrustedServerCaller(
  headers: { apikey: string | null; authorization: string | null },
  env: ServerKeyEnv,
): boolean {
  const allowed = [...secretKeys(env), ...(env.SUPABASE_SERVICE_ROLE_KEY ? [env.SUPABASE_SERVICE_ROLE_KEY] : [])]
  const bearer = /^Bearer\s+(.+)$/i.exec(headers.authorization ?? '')?.[1]?.trim()
  const presented = [headers.apikey?.trim(), bearer].filter((v): v is string => !!v)
  let ok = false
  // Compare every pair (no early exit) so timing doesn't reveal which matched.
  for (const p of presented) for (const k of allowed) if (safeEqual(p, k)) ok = true
  return ok
}

/** The key Edge Functions use for their RLS-bypassing client: the `default` secret key, else any secret key, else the legacy service_role key. */
export function adminKey(env: ServerKeyEnv): string | null {
  return secretKeys(env)[0] ?? (env.SUPABASE_SERVICE_ROLE_KEY || null)
}

// ── Salary emails (plan 139 D7/D8, salary-email-send) ───────────────────────
//
// One outbox (public.salary_emails) carries three kinds:
//   'partner_submitted' — one person's half was FIRST submitted (app or email
//     link); tell the other person, no amounts (D7).
//   'month_results'     — the month is complete; tell both people the totals,
//     "each takes home" and who pays whom (D8; amounts in email are
//     owner-approved). No itemised lines, no notes. The PAYER's copy also asks
//     them to confirm the transfer through a no-login link; the payee's copy
//     says nothing about confirming and never carries the link.
//   'transfer_confirm'  — plan 172: the confirm link on its own, to the PAYER
//     only. A resend someone asked for, or the fallback when no results email
//     goes out for the month.
// salaryEmailDecision decides send/skip from data the caller loads at SEND
// time, so a resend always carries the row as it is now.

export type SalarySlot = 'a' | 'b'

export interface SalaryEmailRow {
  kind: 'partner_submitted' | 'month_results' | 'transfer_confirm' | 'monthend_transfer'
  trigger: 'auto' | 'manual'
  /** The slot whose half was submitted (partner_submitted only). */
  submitter_slot: SalarySlot | null
  /** The salary_submissions.id the email reports (month_results and transfer_confirm), or the settlement's (monthend_transfer). */
  submission_id: string | null
  /** auth.uid() at enqueue time; null on the email-link (service role) path. */
  actor_user_id: string | null
}

/** salary_reminder_settings toggles; a missing row or field means ON (D7/D8 defaults). */
export interface SalaryEmailSettings {
  notify_partner?: boolean | null
  email_results?: boolean | null
}

/**
 * The month's salary_transfer_confirmations snapshot, as read at send time
 * (raw: validated here). Only the D2 snapshot matters for the decision.
 */
export interface SalaryTransferConfirmationSnapshot {
  confirmed_from: unknown
  confirmed_amount: unknown
}

/** Figures of a salary_submissions row, as read at send time (raw: validated here). */
export interface SalaryResultsFigures {
  person_a_name?: string | null
  person_b_name?: string | null
  income_a: unknown
  income_b: unknown
  transfer_from: unknown
  transfer_to: unknown
  transfer_amount: unknown
  equal_share: unknown
}

export interface CompleteResultsFigures extends SalaryResultsFigures {
  income_a: number; income_b: number; transfer_amount: number; equal_share: number
  transfer_from: SalarySlot; transfer_to: SalarySlot
}

export interface SalaryEmailRecipient { slot: SalarySlot; email: string; userId: string }

export type SalaryEmailSkipReason =
  | 'malformed'
  | 'opted_out'
  | 'month_complete'
  | 'partner_already_submitted'
  | 'submission_deleted'
  | 'submission_malformed'
  | 'no_recipient'
  | 'already_confirmed'
  | 'nothing_to_transfer'
  | 'in_results_email'

export type SalaryEmailDecision =
  | { action: 'send'; recipients: SalaryEmailRecipient[] }
  | { action: 'skip'; reason: SalaryEmailSkipReason }

const otherSlot = (slot: SalarySlot): SalarySlot => (slot === 'a' ? 'b' : 'a')
const isSlot = (v: unknown): v is SalarySlot => v === 'a' || v === 'b'
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Whether a stored row carries every figure the results email shows. Never guessed or defaulted. */
export function isCompleteResultsFigures(s: SalaryResultsFigures | null | undefined): s is CompleteResultsFigures {
  return !!s && isFiniteNumber(s.income_a) && isFiniteNumber(s.income_b)
    && isFiniteNumber(s.transfer_amount) && isFiniteNumber(s.equal_share)
    && isSlot(s.transfer_from) && isSlot(s.transfer_to) && s.transfer_from !== s.transfer_to
}

/**
 * Whether the month's CURRENT figure is the confirmed one (D2). Exact === on
 * purpose: both amounts come from the same numeric column type with no
 * arithmetic in between. A malformed snapshot (non-number amount, bad slot)
 * never matches, so it is not "confirmed".
 */
function isConfirmedFigure(
  confirmation: SalaryTransferConfirmationSnapshot | null | undefined,
  submission: CompleteResultsFigures,
): boolean {
  return !!confirmation && confirmation.confirmed_from === submission.transfer_from
    && isFiniteNumber(confirmation.confirmed_amount)
    && confirmation.confirmed_amount === submission.transfer_amount
}

/** The current member who is the household's person at a slot, or null. */
function recipientAt(
  slot: SalarySlot,
  people: ReadonlyArray<{ slot: string; assigned_email: string | null }>,
  members: ReadonlyArray<{ user_id: string; email: string | null }>,
): SalaryEmailRecipient | null {
  const email = people.find((p) => p.slot === slot)?.assigned_email?.trim().toLowerCase()
  if (!email) return null
  const userId = members.findLast((m) => m.email?.trim().toLowerCase() === email)?.user_id
  return userId ? { slot, email, userId } : null
}

/**
 * Send or skip one claimed salary_emails row (plan 139 D7/D8). Pure: the
 * caller loads everything at send time.
 *   - `members`: the household's CURRENT members with their account emails
 *     (pending invites are not members, so they never receive anything).
 *   - `people`: household_people slot → assigned_email.
 *   - `submission`: for 'partner_submitted', ANY salary_submissions row of the
 *     row's month (or null); for 'month_results', the row with id =
 *     submission_id in the household (or null when it was deleted).
 *   - `draftSlots`: the slots that currently have a pending draft for the month.
 *
 * partner_submitted: skip when notify_partner is off; when the month now has a
 * salary_submissions row (the results email covers it, so nobody gets two);
 * when the recipient has meanwhile submitted their own half (e.g. both halves
 * are in but sum to 0 — "yours is still missing" would be false); and when
 * the other slot is not a current member or IS the person who acted (the D3
 * case: A submitting unassigned B's half emails nobody). Otherwise send to the
 * other slot only.
 *
 * month_results: skip when the row was deleted or lacks a figure; for an
 * 'auto' row when email_results is off (a 'manual' resend is an explicit
 * request and always sends). Otherwise send ONE email to both slots that are
 * current members (deduplicated), dropping a non-member slot; skip if none.
 *
 * transfer_confirm (plan 172): `submission` is the row with id =
 * submission_id, `confirmation` its salary_transfer_confirmations row (or
 * null). Skip when the row was deleted or lacks a figure; when the transfer
 * is < 0.5 kr (nothing to transfer, the app's transferSentence rule); when the
 * CURRENT figure is already confirmed (isConfirmedFigure); for an 'auto' row
 * when email_results is off (one toggle covers both automatic emails), or when
 * the results email asks the payer instead (`resultsEmailAsks`, from
 * resultsEmailAsksPayer), so finalize's two rows give the payer one email; and
 * when the payer slot is not a current member. Otherwise send to the PAYER ONLY — never the payee.
 */
export function salaryEmailDecision(input: {
  row: SalaryEmailRow
  settings: SalaryEmailSettings | null
  members: ReadonlyArray<{ user_id: string; email: string | null }>
  people: ReadonlyArray<{ slot: string; assigned_email: string | null }>
  submission: SalaryResultsFigures | null
  draftSlots: ReadonlyArray<string>
  /** transfer_confirm only: the month's confirmation row, or null/absent. */
  confirmation?: SalaryTransferConfirmationSnapshot | null
  /** transfer_confirm only: a results email for the same row asks the payer. */
  resultsEmailAsks?: boolean
}): SalaryEmailDecision {
  const { row, settings, members, people, submission, draftSlots, confirmation, resultsEmailAsks } = input
  const recipientFor = (slot: SalarySlot) => recipientAt(slot, people, members)

  if (row.kind === 'partner_submitted') {
    if (!isSlot(row.submitter_slot)) return { action: 'skip', reason: 'malformed' }
    if (settings?.notify_partner === false) return { action: 'skip', reason: 'opted_out' }
    if (submission) return { action: 'skip', reason: 'month_complete' }
    const to = otherSlot(row.submitter_slot)
    if (draftSlots.includes(to)) return { action: 'skip', reason: 'partner_already_submitted' }
    const recipient = recipientFor(to)
    if (!recipient || (row.actor_user_id !== null && recipient.userId === row.actor_user_id)) {
      return { action: 'skip', reason: 'no_recipient' }
    }
    return { action: 'send', recipients: [recipient] }
  }

  if (row.kind === 'month_results') {
    if (!row.submission_id || (row.trigger !== 'auto' && row.trigger !== 'manual')) {
      return { action: 'skip', reason: 'malformed' }
    }
    if (!submission) return { action: 'skip', reason: 'submission_deleted' }
    if (!isCompleteResultsFigures(submission)) return { action: 'skip', reason: 'submission_malformed' }
    if (row.trigger === 'auto' && settings?.email_results === false) return { action: 'skip', reason: 'opted_out' }
    const recipients: SalaryEmailRecipient[] = []
    for (const slot of ['a', 'b'] as const) {
      const r = recipientFor(slot)
      if (r && !recipients.some((x) => x.email === r.email)) recipients.push(r)
    }
    return recipients.length ? { action: 'send', recipients } : { action: 'skip', reason: 'no_recipient' }
  }

  if (row.kind === 'transfer_confirm') {
    if (!row.submission_id || (row.trigger !== 'auto' && row.trigger !== 'manual')) {
      return { action: 'skip', reason: 'malformed' }
    }
    if (!submission) return { action: 'skip', reason: 'submission_deleted' }
    if (!isCompleteResultsFigures(submission)) return { action: 'skip', reason: 'submission_malformed' }
    if (submission.transfer_amount < 0.5) return { action: 'skip', reason: 'nothing_to_transfer' }
    if (isConfirmedFigure(confirmation, submission)) return { action: 'skip', reason: 'already_confirmed' }
    if (row.trigger === 'auto' && settings?.email_results === false) return { action: 'skip', reason: 'opted_out' }
    if (row.trigger === 'auto' && resultsEmailAsks) return { action: 'skip', reason: 'in_results_email' }
    const payer = recipientFor(submission.transfer_from)
    return payer ? { action: 'send', recipients: [payer] } : { action: 'skip', reason: 'no_recipient' }
  }

  return { action: 'skip', reason: 'malformed' }
}

/**
 * Who gets the confirm button in a results email that is about to go to
 * `recipients`: the payer, or null when there is nothing to ask — no transfer
 * (< 0.5 kr), this exact figure already confirmed, or the payer is not among
 * the recipients. Never the payee.
 */
export function resultsConfirmPayer({ recipients, submission, confirmation }: {
  recipients: ReadonlyArray<SalaryEmailRecipient>
  submission: SalaryResultsFigures | null
  confirmation: SalaryTransferConfirmationSnapshot | null
}): SalaryEmailRecipient | null {
  if (!isCompleteResultsFigures(submission) || submission.transfer_amount < 0.5) return null
  if (isConfirmedFigure(confirmation, submission)) return null
  return recipients.find((r) => r.slot === submission.transfer_from) ?? null
}

/** A month_results outbox row, as far as resultsEmailAsksPayer needs it. */
export interface ResultsEmailState {
  sent_at: string | null
  skipped_reason: string | null
  attempts: number
}

/** salary_emails.attempts stops here: claim_salary_emails never takes the row again. */
const MAX_EMAIL_ATTEMPTS = 5

/**
 * Whether a results email for the same month row asks the payer to confirm, so
 * finalize's automatic transfer_confirm row must not. True when one was sent
 * or will still be tried.
 */
export function resultsEmailAsksPayer(rows: ReadonlyArray<ResultsEmailState>): boolean {
  return rows.some((r) => r.sent_at !== null || (r.skipped_reason === null && r.attempts < MAX_EMAIL_ATTEMPTS))
}

/**
 * Whole-krona Swedish money, the same expression as the app's `fmt`
 * (web/src/lib/format.ts): Math.round, sv-SE grouping (a NO-BREAK SPACE,
 * U+00A0, between thousands), then " kr". Display only — the stored row keeps
 * full precision.
 */
export function formatKronor(n: number): string {
  return Math.round(n).toLocaleString('sv-SE') + ' kr'
}

/** A Stockholm calendar date as `3 October 2026`. */
export function stockholmDateEn(instant: Date): string {
  const w = stockholmWallClock(instant)
  return `${w.day} ${MONTH_NAMES[w.month - 1]} ${w.year}`
}

const BUTTON_STYLE = 'display:inline-block;padding:10px 18px;border-radius:8px;background:#2f5e45;color:#ffffff;text-decoration:none;font-weight:600'

/**
 * D7: "your partner has submitted". English, like the reminder. Names, the
 * month and a login-required link to Löner ONLY — there is no amount
 * parameter, and the tests assert no amount appears for any input. Always
 * "their": the app doesn't know anyone's pronouns.
 */
export function buildPartnerSubmittedEmail({ recipientName, submitterName, month, link }: {
  recipientName: string; submitterName: string; month: string; link: string
}): ReminderEmail {
  const monthText = monthLabelEn(month)
  const subject = `${submitterName} has submitted their salary for ${monthText}`
  const greeting = `Hi ${recipientName},`
  const body = `${submitterName} has logged their salary for ${monthText} in Hemma OS. Yours is still missing — add it in Löner, or use the link from your monthly reminder.`

  const text = `${greeting}\n\n${body}\n\nOpen Löner: ${link}\n`
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="${BUTTON_STYLE}">Open Löner</a></p>`,
  ].join('')
  return { subject, html, text }
}

/**
 * "Anna pays Bo 4 250 kr", or "Nothing to transfer" below half a krona — the
 * same < 0.5 rule as the app's transferSentence (web/src/routes/loner-labels.ts),
 * so the email never says "pays 0 kr".
 */
export function resultsTransferLine(s: { transfer_from: SalarySlot; transfer_amount: number }, nameA: string, nameB: string): string {
  if (s.transfer_amount < 0.5) return 'Nothing to transfer'
  const from = s.transfer_from === 'b' ? nameB : nameA
  const to = s.transfer_from === 'b' ? nameA : nameB
  return `${from} pays ${to} ${formatKronor(s.transfer_amount)}`
}

// The link only opens a page; nothing is confirmed until the payer presses the
// button there, and the email says so (link scanners and previews must not
// confirm).
const CONFIRM_SAFETY = 'The link only opens a page — nothing is confirmed until you press the button there.'
const SAFETY_STYLE = 'color:#5b6660;font-size:14px'

export interface MonthResultsEmailInput {
  month: string; nameA: string; nameB: string; submission: SalaryResultsFigures
  previousSentAt: Date | null; link: string
}

/**
 * D8: the month's results. Each total, "Each takes home" and the transfer
 * line, read from the stored row and rounded only here, for display. NO
 * itemised income lines and NO notes (asserted). When `previousSentAt` is set
 * (a results email for this row went out before) the subject starts "Updated:"
 * and a line says these figures replace that one. Throws on a row missing a
 * figure (salaryEmailDecision skips those first).
 *
 * `confirmLink` makes it the PAYER's copy: it asks them to confirm the
 * transfer, and that button replaces "Open Löner" as the main one. It is a
 * bearer link, so only buildMonthResultsMessages passes it, to the payer alone.
 */
export function buildMonthResultsEmail({ month, nameA, nameB, submission, previousSentAt, link, confirmLink = null }:
  MonthResultsEmailInput & { confirmLink?: string | null }): ReminderEmail {
  if (!isCompleteResultsFigures(submission)) throw new Error('buildMonthResultsEmail: incomplete figures')
  const monthText = monthLabelEn(month)
  const previous = previousSentAt && !Number.isNaN(previousSentAt.getTime()) ? previousSentAt : null
  const subject = (previous ? `Updated: salary results for ${monthText}` : `Salary results for ${monthText}`)
    + (confirmLink ? ' — confirm your transfer' : '')
  const intro = `Both salaries for ${monthText} are in. Here is how the month adds up in Hemma OS.`
  const replaces = previous ? `These figures replace the ones we sent on ${stockholmDateEn(previous)}.` : null
  const rows: Array<[string, string]> = [
    [nameA, formatKronor(submission.income_a)],
    [nameB, formatKronor(submission.income_b)],
    ['Each takes home', formatKronor(submission.equal_share)],
  ]
  const transfer = resultsTransferLine(submission, nameA, nameB)
  const payeeName = submission.transfer_from === 'b' ? nameA : nameB
  const ask = `Once you have made the transfer, confirm it so ${payeeName} can see it has been paid.`

  const text = [
    intro,
    ...(replaces ? [replaces] : []),
    rows.map(([k, v]) => `${k}: ${v}`).join('\n') + `\n${transfer}`,
    ...(confirmLink ? [ask, `Confirm the transfer: ${confirmLink}`, CONFIRM_SAFETY] : []),
    `Open Löner: ${link}`,
  ].join('\n\n') + '\n'

  const cell = 'padding:4px 16px 4px 0'
  const html = [
    `<p>${escapeHtml(intro)}</p>`,
    ...(replaces ? [`<p><strong>${escapeHtml(replaces)}</strong></p>`] : []),
    '<table role="presentation" style="border-collapse:collapse;margin:8px 0 12px">',
    ...rows.map(([k, v]) =>
      `<tr><td style="${cell}">${escapeHtml(k)}</td><td style="${cell};text-align:right;font-weight:600">${escapeHtml(v)}</td></tr>`),
    `<tr><td colspan="2" style="${cell};font-weight:600">${escapeHtml(transfer)}</td></tr>`,
    '</table>',
    ...(confirmLink
      ? [
          `<p>${escapeHtml(ask)}</p>`,
          `<p><a href="${escapeHtml(confirmLink)}" style="${BUTTON_STYLE}">Confirm the transfer</a></p>`,
          `<p style="${SAFETY_STYLE}">${escapeHtml(CONFIRM_SAFETY)}</p>`,
          `<p><a href="${escapeHtml(link)}">Open Löner</a></p>`,
        ]
      : [`<p><a href="${escapeHtml(link)}" style="${BUTTON_STYLE}">Open Löner</a></p>`]),
  ].join('')
  return { subject, html, text }
}

/**
 * The emails one results row sends. With something to confirm, the payer gets
 * their own copy with the confirm button and the other person the plain one;
 * otherwise one plain email goes to everybody.
 */
export function buildMonthResultsMessages({ recipients, confirm, ...input }: MonthResultsEmailInput & {
  recipients: ReadonlyArray<SalaryEmailRecipient>
  confirm: { payer: SalaryEmailRecipient; link: string } | null
}): Array<{ to: string[]; email: ReminderEmail }> {
  const others = recipients.filter((r) => r.email !== confirm?.payer.email).map((r) => r.email)
  return [
    ...(confirm ? [{ to: [confirm.payer.email], email: buildMonthResultsEmail({ ...input, confirmLink: confirm.link }) }] : []),
    ...(others.length ? [{ to: others, email: buildMonthResultsEmail(input) }] : []),
  ]
}

/**
 * Plan 172: ask the payer to confirm the month's transfer, on its own (a
 * resend, or when no results email goes out). English, like the other salary
 * emails. Names, the month, the amount (formatKronor: display rounding only)
 * and ONE button to the no-login confirm page. There is no parameter for
 * incomes or notes, so neither can appear.
 */
export function buildTransferConfirmEmail({ payerName, payeeName, month, amount, link }: {
  payerName: string; payeeName: string; month: string; amount: number; link: string
}): ReminderEmail {
  const monthText = monthLabelEn(month)
  const kronor = formatKronor(amount)
  const subject = `Confirm your transfer of ${kronor} to ${payeeName} — ${monthText}`
  const greeting = `Hi ${payerName},`
  const body = `Your salary split for ${monthText} is done in Hemma OS: you pay ${payeeName} ${kronor}. Once you have made the transfer, confirm it so ${payeeName} can see it has been paid.`

  const text = `${greeting}\n\n${body}\n\nConfirm the transfer: ${link}\n\n${CONFIRM_SAFETY}\n`
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="${BUTTON_STYLE}">Confirm the transfer</a></p>`,
    `<p style="${SAFETY_STYLE}">${escapeHtml(CONFIRM_SAFETY)}</p>`,
  ].join('')
  return { subject, html, text }
}

// ── Transfer confirmation: sender and endpoint mapping (plan 172 Stage 3) ────

/**
 * What salary-email-send does when public.mint_salary_transfer_token raises.
 * The decision already ran on send-time data, so these only fire on a race
 * (the row changed between the decision and the mint):
 *   P0002 — the month row is gone → skip 'submission_deleted';
 *   22023 — nothing to transfer any more (a bad hash or empty recipient, the
 *           other 22023 causes, are never produced by the sender) → skip
 *           'nothing_to_transfer';
 *   42501 — the recipient is no longer the payer's assigned member → skip
 *           'no_recipient';
 *   anything else (23505 duplicate hash at 2^-256, network, 5xx) → retry on
 *   the next run.
 */
export type TransferMintErrorOutcome =
  | { action: 'skip'; reason: 'submission_deleted' | 'nothing_to_transfer' | 'no_recipient' }
  | { action: 'retry' }

export function transferMintErrorOutcome(code: string | null | undefined): TransferMintErrorOutcome {
  switch (code) {
    case 'P0002': return { action: 'skip', reason: 'submission_deleted' }
    case '22023': return { action: 'skip', reason: 'nothing_to_transfer' }
    case '42501': return { action: 'skip', reason: 'no_recipient' }
    default: return { action: 'retry' }
  }
}

/** The mint result fields the sender needs, validated; null when malformed. */
export interface MintedTransferToken {
  tokenId: string
  month: string
  payerSlot: SalarySlot
  payerName: string
  payeeName: string
  amount: number
}

export function parseMintedTransferToken(raw: unknown): MintedTransferToken | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.token_id !== 'string' || !r.token_id) return null
  if (typeof r.month !== 'string' || !MONTH_RE.test(r.month)) return null
  if (!isSlot(r.payer_slot)) return null
  if (typeof r.payer_name !== 'string' || typeof r.payee_name !== 'string') return null
  if (!isFiniteNumber(r.amount) || r.amount < 0.5) return null
  return {
    tokenId: r.token_id,
    month: r.month,
    payerSlot: r.payer_slot,
    payerName: r.payer_name,
    payeeName: r.payee_name,
    amount: r.amount,
  }
}

/**
 * Whether a minted link confirms exactly the figure the results email shows.
 * The mint reads the row again under its lock, so an edit in between gives a
 * different figure, and that email must not go out.
 */
export function mintMatchesFigures(minted: MintedTransferToken, submission: SalaryResultsFigures): boolean {
  return minted.payerSlot === submission.transfer_from && minted.amount === submission.transfer_amount
}

/**
 * The token_id of a mint or context result alone (never sent to a client).
 * Lets the sender discard a token whose mint result is otherwise malformed.
 */
export function resultTokenId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = (raw as Record<string, unknown>).token_id
  return typeof id === 'string' && id ? id : null
}

export type TransferPageStatus = 'awaiting' | 'confirmed' | 'changed'

/**
 * The salary-transfer-confirm `context` response, projected from
 * public.salary_transfer_token_context's (non-null) result. Only these fields
 * leave the server: no ids, slots, household or address. `amount` is the
 * MINTED figure (what the email said); confirmedAt only when status is
 * 'confirmed'. Null when the result is malformed (the endpoint answers 500).
 */
export interface TransferContextResponse {
  month: string
  payerName: string
  payeeName: string
  amount: number
  status: TransferPageStatus
  confirmedAt?: string
}

export function transferContextResponse(raw: unknown): TransferContextResponse | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.month !== 'string' || !MONTH_RE.test(r.month)) return null
  if (typeof r.payer_name !== 'string' || typeof r.payee_name !== 'string') return null
  if (!isFiniteNumber(r.amount)) return null
  if (r.status !== 'awaiting' && r.status !== 'confirmed' && r.status !== 'changed') return null
  const out: TransferContextResponse = {
    month: r.month,
    payerName: r.payer_name,
    payeeName: r.payee_name,
    amount: r.amount,
    status: r.status,
  }
  if (r.status === 'confirmed') {
    const at = typeof r.confirmed_at === 'string' ? Date.parse(r.confirmed_at) : NaN
    if (!Number.isFinite(at)) return null
    out.confirmedAt = new Date(at).toISOString()
  }
  return out
}

/**
 * The salary-transfer-confirm `confirm` response, from
 * public.confirm_salary_transfer_by_token's result. confirmedAt for
 * 'confirmed' and 'already_confirmed'; none for 'changed'. Null when malformed.
 */
export interface TransferConfirmResponse {
  status: 'confirmed' | 'already_confirmed' | 'changed'
  confirmedAt?: string
}

export function transferConfirmResponse(raw: unknown): TransferConfirmResponse | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.status === 'changed') return { status: 'changed' }
  if (r.status !== 'confirmed' && r.status !== 'already_confirmed') return null
  const at = typeof r.confirmed_at === 'string' ? Date.parse(r.confirmed_at) : NaN
  if (!Number.isFinite(at)) return null
  return { status: r.status, confirmedAt: new Date(at).toISOString() }
}

// ── Månadsavslut: the payer confirms a settlement's transfer ─────────────────
// The same as for Löner, in the same queue (kind 'monthend_transfer'), by the same link
// and page. A settlement is exact to the öre and has a name instead of a month.

export interface MonthEndPaymentRow { from_person: string | null; to_person: string | null; amount: number | null }

/** Send or skip one claimed 'monthend_transfer' row, on the settlement as it is now. */
export function monthEndTransferDecision({ trigger, settings, members, people, payment, confirmation }: {
  trigger: string
  settings: SalaryEmailSettings | null
  members: ReadonlyArray<{ user_id: string; email: string | null }>
  people: ReadonlyArray<{ slot: string; assigned_email: string | null }>
  /** Null when it was opened again. */
  payment: MonthEndPaymentRow | null
  confirmation: SalaryTransferConfirmationSnapshot | null
}): SalaryEmailDecision {
  if (trigger !== 'auto' && trigger !== 'manual') return { action: 'skip', reason: 'malformed' }
  if (!payment) return { action: 'skip', reason: 'submission_deleted' }
  const { from_person: from, to_person: to, amount } = payment
  if (!isSlot(from) || !isSlot(to) || from === to || !isFiniteNumber(amount) || amount <= 0) return { action: 'skip', reason: 'nothing_to_transfer' }
  // Both are the same stored number, so this is exact.
  if (confirmation?.confirmed_from === from && confirmation.confirmed_amount === amount) return { action: 'skip', reason: 'already_confirmed' }
  if (trigger === 'auto' && settings?.email_results === false) return { action: 'skip', reason: 'opted_out' }
  const payer = recipientAt(from, people, members)
  return payer ? { action: 'send', recipients: [payer] } : { action: 'skip', reason: 'no_recipient' }
}

const CURRENCY_SUFFIX: Record<string, string> = { SEK: 'kr', NOK: 'kr', DKK: 'kr', EUR: '€', USD: '$', GBP: '£' }

/** As Månadsavslut shows it (fmtMoney in routes/manadsavslut/shared.tsx): öre only when there are any. */
export function formatSettlementAmount(amount: number, currency: string): string {
  const hasOre = Math.abs(amount - Math.round(amount)) > 0.005
  return amount.toLocaleString('sv-SE', { minimumFractionDigits: hasOre ? 2 : 0, maximumFractionDigits: 2 }) + ' ' + (CURRENCY_SUFFIX[currency] ?? 'kr')
}

export interface MintedMonthEndToken {
  tokenId: string
  /** What the settlement was called, on one line. Can be empty. */
  label: string
  payerSlot: SalarySlot
  payerName: string
  payeeName: string
  amount: number
  currency: string
}

// The user writes the label: no line breaks in a subject, and no endless one.
// deno-lint-ignore no-control-regex
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 80)

/** The result of public.mint_monthend_transfer_token; null when malformed. */
export function parseMintedMonthEndToken(raw: unknown): MintedMonthEndToken | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.token_id !== 'string' || !r.token_id || !isSlot(r.payer_slot)) return null
  if (typeof r.label !== 'string' || typeof r.payer_name !== 'string' || typeof r.payee_name !== 'string' || typeof r.currency !== 'string') return null
  if (!isFiniteNumber(r.amount) || r.amount <= 0) return null
  return {
    tokenId: r.token_id, label: oneLine(r.label), payerSlot: r.payer_slot,
    payerName: r.payer_name, payeeName: r.payee_name, amount: r.amount, currency: r.currency,
  }
}

/** Asks the payer to confirm. No purchases and no note: there is no parameter for them. */
export function buildMonthEndTransferEmail({ payerName, payeeName, label, amount, currency, link }: {
  payerName: string; payeeName: string; label: string; amount: number; currency: string; link: string
}): ReminderEmail {
  const money = formatSettlementAmount(amount, currency)
  const subject = `Confirm your transfer of ${money} to ${payeeName}${label ? ` — ${label}` : ''}`
  const greeting = `Hi ${payerName},`
  const body = `Your shared purchases${label ? ` (${label})` : ''} are settled in Hemma OS: you pay ${payeeName} ${money}. Once you have made the transfer, confirm it so ${payeeName} can see it has been paid.`

  const text = `${greeting}\n\n${body}\n\nConfirm the transfer: ${link}\n\n${CONFIRM_SAFETY}\n`
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="${BUTTON_STYLE}">Confirm the transfer</a></p>`,
    `<p style="${SAFETY_STYLE}">${escapeHtml(CONFIRM_SAFETY)}</p>`,
  ].join('')
  return { subject, html, text }
}

/** The page's context for a settlement's link: only these fields leave the server. */
export interface MonthEndContextResponse extends Omit<TransferContextResponse, 'month'> {
  kind: 'monthend'
  label: string
  currency: string
}

export function monthEndContextResponse(raw: unknown): MonthEndContextResponse | null {
  const minted = parseMintedMonthEndToken(raw)
  if (!minted) return null
  const { status, confirmed_at } = raw as Record<string, unknown>
  if (status !== 'awaiting' && status !== 'confirmed' && status !== 'changed') return null
  const { label, payerName, payeeName, amount, currency } = minted
  const out: MonthEndContextResponse = { kind: 'monthend', label, payerName, payeeName, amount, currency, status }
  if (status === 'confirmed') {
    const at = typeof confirmed_at === 'string' ? Date.parse(confirmed_at) : NaN
    if (!Number.isFinite(at)) return null
    out.confirmedAt = new Date(at).toISOString()
  }
  return out
}
