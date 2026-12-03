// Pure logic for plan 169's bank feed: maps an Enable Banking transaction to a
// bank_inbox draft row, and computes the next fetch window start.
//
// NO IMPORTS, on purpose: both the Deno Edge Function and Vitest in web/ load
// this file directly by relative path (web/src/lib/bank-feed-logic.test.ts).
// Web-standard APIs only (crypto.subtle exists in Deno and Node >= 19). Every
// function is pure and deterministic — callers pass `today` in.
//
// Owner decisions (plan 169):
//   D3  date_purchased = transaction_date ?? booking_date (purchase date wins).
//   D4  only status 'BOOK' is imported; pending/unknown/missing → skipped.
//   D5  only transactions in the account currency are kept; no conversion.
//   Sign: DBIT → positive charge (spend), CRDT → negative (refund).

/** The subset of Enable Banking's transaction object that we read. Every
 *  field is optional and checked at runtime — the payload is untrusted. */
export interface EbTransaction {
  entry_reference?: string | null
  transaction_amount?: { amount?: unknown; currency?: unknown } | null
  credit_debit_indicator?: string | null
  status?: string | null
  booking_date?: string | null
  transaction_date?: string | null
  value_date?: string | null
  creditor?: { name?: unknown } | null
  debtor?: { name?: unknown } | null
  remittance_information?: unknown[] | null
}

/** A row ready for public.bank_inbox (user/account/fetched_at added by caller). */
export interface InboxDraft {
  ext_id: string
  date_purchased: string
  description: string
  charge: number
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const AMOUNT_RE = /^(-?)(\d+)(?:\.(\d+))?$/
const DESCRIPTION_MAX = 500
const NO_DESCRIPTION = '(ingen beskrivning)'
const FIRST_SYNC_DAYS = 90
const OVERLAP_DAYS = 10
const DAY_MS = 86_400_000
/** numeric(12,2): at most 10 integer digits, so |value| < 10^10. */
const MAX_INTEGER_DIGITS = 10

// ── Amount and sign ─────────────────────────────────────────────────────────

/**
 * Decimal-safe parse of EB's amount string ("1183.40", "249", "-12.5").
 * Only a plain dot-decimal is accepted — localised or exotic forms
 * ("1 234,56", "12,3,4", "1e3", "+5", ".5") are rejected, never repaired.
 * More than 2 decimals is rejected as malformed (the column is numeric(12,2)
 * and SEK has öre precision; rounding would silently change the amount) —
 * this includes trailing zeros such as "1.230".
 * Parsed through integer öre so the result is the exact same double as the
 * literal (e.g. "1183.40" → 1183.4). Returns 0 (never -0) for zero.
 */
export function parseEbAmount(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const m = AMOUNT_RE.exec(s.trim())
  if (!m) return null
  const [, sign, intDigits, frac = ''] = m
  if (frac.length > 2) return null
  const intPart = intDigits.replace(/^0+(?=\d)/, '')
  if (intPart.length > MAX_INTEGER_DIGITS) return null
  const ore = Number(intPart) * 100 + Number(frac.padEnd(2, '0'))
  if (ore === 0) return 0
  return (sign === '-' ? -ore : ore) / 100
}

/**
 * The bank_inbox charge: DBIT → +amount (spend), CRDT → −amount (refund).
 * The sign comes ONLY from credit_debit_indicator. Some banks also send a
 * signed amount string (e.g. "-249.00" on a DBIT); we take its absolute value
 * and still apply the indicator, so a signed amount can never flip a spend
 * into a refund. Missing/unknown indicator, unparseable or zero → null.
 */
export function chargeOf(tx: EbTransaction): number | null {
  const amount = parseEbAmount(tx?.transaction_amount?.amount)
  if (amount === null || amount === 0) return null
  const abs = Math.abs(amount)
  if (tx.credit_debit_indicator === 'DBIT') return abs
  if (tx.credit_debit_indicator === 'CRDT') return -abs
  return null
}

// ── Dates ───────────────────────────────────────────────────────────────────

/** Strict YYYY-MM-DD calendar-date check (rejects 2026-02-30). */
function isCalendarDate(s: unknown): s is string {
  if (typeof s !== 'string') return false
  const m = DATE_RE.exec(s)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1) return false
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return d <= daysInMonth
}

/**
 * D3: the purchase date (transaction_date) wins; booking_date only when the
 * purchase date is absent (`??` semantics — a present but invalid
 * transaction_date rejects the row rather than silently using another date).
 * value_date is never used. Invalid → null.
 */
export function dateOf(tx: EbTransaction): string | null {
  const d = tx?.transaction_date ?? tx?.booking_date
  return isCalendarDate(d) ? d : null
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Start of the next fetch window (YYYY-MM-DD, UTC date math only).
 * First sync (or an invalid cursor): today − 90 days. Otherwise
 * synced_through − 10 days of overlap (late-booked rows; duplicates are
 * absorbed by the (account, ext_id) unique key), clamped to
 * [today − 90 days, today]. Throws on an invalid `today` (caller bug).
 */
export function nextDateFrom(syncedThrough: string | null, today: string): string {
  if (!isCalendarDate(today)) throw new Error(`nextDateFrom: invalid today ${String(today)}`)
  const floor = addDays(today, -FIRST_SYNC_DAYS)
  if (!isCalendarDate(syncedThrough)) return floor
  const from = addDays(syncedThrough, -OVERLAP_DAYS)
  // ISO dates compare correctly as strings.
  if (from < floor) return floor
  if (from > today) return today
  return from
}

// ── Description and id ──────────────────────────────────────────────────────

function clean(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''
}

/**
 * DBIT: who we paid (creditor.name); CRDT: who paid us (debtor.name).
 * Fallback: the string entries of remittance_information joined by a space;
 * then a Swedish placeholder. Whitespace collapsed, capped at 500 characters
 * (code points, so a surrogate pair is never split).
 */
export function descriptionOf(tx: EbTransaction): string {
  const party =
    tx?.credit_debit_indicator === 'DBIT' ? tx.creditor?.name
    : tx?.credit_debit_indicator === 'CRDT' ? tx.debtor?.name
    : undefined
  let text = clean(party)
  if (!text && Array.isArray(tx?.remittance_information)) {
    text = clean(tx.remittance_information.filter((r) => typeof r === 'string').join(' '))
  }
  if (!text) text = NO_DESCRIPTION
  const chars = Array.from(text)
  return chars.length > DESCRIPTION_MAX ? chars.slice(0, DESCRIPTION_MAX).join('').trim() : text
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The bank's entry_reference when present; otherwise 'h:' + sha256 of the
 * NORMALISED date|amount|indicator|description, so a re-fetched transaction
 * always yields the same id (and the unique key dedupes it).
 * Known limitation: two genuinely identical purchases on the same day at the
 * same merchant without an entry_reference collapse into one inbox row.
 * Accepted — Månadsavslut's flagDuplicates and CSV import remain as fallback.
 */
export async function extIdOf(tx: EbTransaction): Promise<string> {
  const ref = typeof tx?.entry_reference === 'string' ? tx.entry_reference.trim() : ''
  if (ref) return ref
  const amount = parseEbAmount(tx?.transaction_amount?.amount)
  const key = [
    dateOf(tx) ?? '',
    amount === null ? '' : Math.abs(amount).toFixed(2),
    tx?.credit_debit_indicator ?? '',
    descriptionOf(tx),
  ].join('|')
  return 'h:' + (await sha256Hex(key))
}

// ── Mapping ─────────────────────────────────────────────────────────────────

/** One EB transaction → a bank_inbox draft, or null when any rule rejects it. */
export async function mapTransaction(tx: EbTransaction, accountCurrency: string): Promise<InboxDraft | null> {
  if (!tx || typeof tx !== 'object') return null
  if (tx.status !== 'BOOK') return null
  if (tx.transaction_amount?.currency !== accountCurrency) return null
  const charge = chargeOf(tx)
  if (charge === null) return null
  const date_purchased = dateOf(tx)
  if (date_purchased === null) return null
  return {
    ext_id: await extIdOf(tx),
    date_purchased,
    description: descriptionOf(tx),
    charge,
  }
}
