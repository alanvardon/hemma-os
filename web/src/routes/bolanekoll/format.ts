import type { Lang } from '../../lib/i18n/lang'
import { dateLocale, type BolanekollMessages } from './messages'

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

export function repriceLabel(days: number | null, expired: boolean, t: BolanekollMessages): string {
  if (days == null) return ''
  if (expired) return t.page.reprice.overdue(Math.abs(days))
  if (days <= 60) return t.page.reprice.inDays(days)
  return t.page.reprice.inMonths(Math.round(days / 30.44))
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
