import { Money, Percent } from '../../components/AnimatedNumber'
import { CURRENCY_SUFFIX } from '../../lib/format'
import { monthLabel } from '../../lib/mortgage'
import type { Payment, ColMapping } from '../../lib/mortgage'
import type { TabularResult } from '../../lib/tabular'
import type { Lang } from '../../lib/i18n/lang'
import { dateLocale, type BolanekollMessages } from './messages'

// ── Formatters (faithful to mortgagetracker.js) ──────────────────────────────

// Kind 'payment' is the bank's per-part "Betalning" — the TOTAL debited,
// ränta included. Kind 'amortization' is genuine principal (manual rows,
// insatser), so it keeps the label 'Amortering'. Labels live in messages.ts.
const KINDS = ['interest', 'amortization', 'payment', 'down_payment', 'loan', 'fee', 'other'] as const
type KnownKind = typeof KINDS[number]
export function kindLabel(k: string, t: BolanekollMessages): string {
  return (KINDS as readonly string[]).includes(k) ? t.kinds[k as KnownKind] : (k || '—')
}

/** A YYYY-MM bucket label in the current language. Swedish is lib/mortgage's
 * own monthLabel (unchanged); English names the month with en-GB. */
export function monthLabelFor(mk: string, lang: Lang, t: BolanekollMessages): string {
  if (lang === 'sv') return monthLabel(mk)
  if (!mk) return t.pay.undated
  const m = /^(\d{4})-(\d{2})$/.exec(mk)
  if (!m) return mk
  return new Date(+m[1], +m[2] - 1, 1).toLocaleDateString(dateLocale(lang), { month: 'long', year: 'numeric' })
}

export function periodFrom(period: string): string | null {
  const d = new Date(), p = (n: number) => (n < 10 ? '0' : '') + n
  if (period === 'ytd') return d.getFullYear() + '-01-01'
  if (period === '12m') { d.setFullYear(d.getFullYear() - 1); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) }
  return null
}
export function monthsToWhen(months: number | null, lang: Lang): string {
  if (months == null) return '—'
  if (months <= 0) return lang === 'en' ? 'now' : 'nu'
  // From the 1st: a month after 31 January is February, not March.
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + months)
  const s = d.toLocaleDateString(dateLocale(lang), { month: 'short', year: 'numeric' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// ── Sub-types ────────────────────────────────────────────────────────────────

export interface TriageRow {
  classification: 'include' | 'skip'
  specText: string; date: string; kind: Payment['kind']; amount: number; balance_after: number | null
  hasAmount: boolean; loan_part_id: string | null; partMatched: boolean; duplicate: boolean
  /** The same payment, already entered by hand. */
  manual: Payment | null
  // Forecast reconcile (plan 23): how this interest row compares to the
  // expected charge — predicted:true when it will supersede a logged
  // source:'predicted' row, false for the read-only ✓/⚠ badge. null = n/a.
  recon: { drift: number; ok: boolean; predicted: boolean } | null
}
export interface ImportCfg {
  file: File; parsed: TabularResult; mapping: ColMapping; importPart: string
  triage: TriageRow[]; queue: File[]; qIdx: number
}

// ── Money formatter bound to currency at module scope via a mutable ref ──────
// (formatMoney needs the active currency; keep a module-level setter updated by
// the component so plain helpers can format without threading currency through.)
export const currencyState = { current: 'SEK' }
export function fmtMoney(n: number): string {
  const suffix = CURRENCY_SUFFIX[currencyState.current] || 'kr'
  return (Math.round(Number(n) || 0)).toLocaleString('sv-SE', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + ' ' + suffix
}
export function fmtPct(n: number): string { return (Number(n) || 0).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %' }

// Animated equivalents for the SUMMARY figures (dashboard, bridge, insights).
// Data-table cells, the import triage and prose keep the plain string formatters
// above (long ledgers shouldn't roll on every keystroke).
export function M(value: number, signed?: boolean, rollIn?: boolean) {
  return <Money value={value} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} signed={signed} rollIn={rollIn} />
}
export function P(value: number, rollIn?: boolean) { return <Percent value={value} decimals={2} space locale="sv-SE" rollIn={rollIn} /> }
