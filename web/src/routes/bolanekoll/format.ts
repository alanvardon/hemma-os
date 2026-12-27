import type { ExpectedCharge } from '../../lib/mortgage'
import type { Lang } from '../../lib/i18n/lang'
import { dateLocale, type BolanekollMessages } from './messages'
import { fmtPct, monthLabelFor } from './shared'

export const fmtRate = (rate: number | null) => (rate == null ? '—' : fmtPct(rate))

/** "17 jun", or "1 okt 2025" when the date isn't in the current year — a bare
 * day+month for a past year reads as upcoming. Strips the trailing period
 * sv-SE puts on most abbreviated months ("1 okt.") so callers can add their
 * own sentence-final punctuation without doubling it. */
export function fmtRateDate(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric'
  return d.toLocaleDateString(dateLocale(lang), opts).replace(/\.( \d{4})?$/, '$1')
}

/** The rate input is deliberately stricter than parseAmount(): a trailing
 * decimal separator is normal while typing, but must not become 0 % (or a
 * silently truncated saved value) when the field loses focus. */
export function parseScenarioRate(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** "december 2026": Swedish months are lower case inside a sentence. */
export function monthInText(mk: string, lang: Lang, t: BolanekollMessages): string {
  const label = monthLabelFor(mk, lang, t)
  return lang === 'sv' ? label.toLocaleLowerCase('sv') : label
}

/** "A", "A och B", "A, B och C" (English: "and"). */
export function listJoin(names: string[], and: string): string {
  if (names.length <= 1) return names[0] ?? ''
  return names.slice(0, -1).join(', ') + and + names[names.length - 1]
}

/** Month-and-year label for a not-yet-logged expected charge — the bank sets
 * the exact billing date, so a specific day would be false precision, but the
 * month alone is ambiguous across years. "sep 2026". Once the row is logged,
 * the ledger shows it with a concrete date. */
export function fmtChargeMonth(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  return d
    .toLocaleDateString(dateLocale(lang), { month: 'short', year: 'numeric' })
    .replace(/\./g, '')
}

/** Amorteringsgrad: annualized amortering as % of the loan's ORIGINAL size —
 * amorteringskravets bas. Dividing by the current balance would drift the
 * 1/2/3 % tiers upward as the loan amortizes. */
export function amortisationShare(charge: ExpectedCharge): number | null {
  const pct = charge.original_balance > 0 ? (charge.amortization / charge.period_months) * 12 / charge.original_balance * 100 : 0
  return pct > 0 ? pct : null
}
