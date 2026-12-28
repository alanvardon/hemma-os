// loner-labels.ts — display helpers shared by Löner and the compact
// "Löner för <månad>" row in Hushållsbudget (plan 139). Display only: no
// financial logic (that lives in lib/loner.ts and lib/hushallsbudget.ts).
// Plan 159: the helpers take `lang` / a copy object, so they stay pure (no
// React) and both pages render the same words from the same code. Swedish
// output is byte-identical to what these helpers produced before.
import type { Lang } from '../lib/i18n/lang'
import { money as fmt } from '../lib/hushallsbudget'
import type { SalarySubmission } from '../lib/hushallsbudget'
import type { MonthView, Slot } from '../lib/loner'

const MONTHS_SV = [
  'januari', 'februari', 'mars', 'april', 'maj', 'juni',
  'juli', 'augusti', 'september', 'oktober', 'november', 'december',
]
const MONTHS_SHORT_SV = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']

/** The strings monthStatusText needs (a subset of both pages' messages). */
export interface MonthStatusCopy {
  complete: string
  zeroTotal: string
  waitingFor: (name: string) => string
  waitingMonth: string
  notSubmitted: string
}

/** The strings transferSentence needs. `pays` reads "<from> pays <to> <amount>". */
export interface TransferCopy {
  even: string
  pays: (from: string, to: string, amount: string) => string
}

export function currentMonth(): string { return new Date().toISOString().slice(0, 7) } // YYYY-MM

/** "oktober 2026" / "October 2026". The numeric key itself is never shown. */
export function monthLabel(ym: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || '')
  if (!m) return ym || '—'
  if (lang === 'en') {
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)))
  }
  return (MONTHS_SV[parseInt(m[2], 10) - 1] || '?') + ' ' + m[1]
}

/** The same as the start of a line: "Oktober 2026". */
export function monthTitle(ym: string, lang: Lang): string {
  const label = monthLabel(ym, lang)
  return label.charAt(0).toLocaleUpperCase('sv-SE') + label.slice(1)
}

/** "okt" / "Oct", under a month's columns. */
export function shortMonth(ym: string, lang: Lang): string {
  const month = Number(ym.slice(5, 7))
  if (lang === 'en') return new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)))
  return MONTHS_SHORT_SV[month - 1] ?? ym
}

/** "3 okt" / "3 Oct" from an ISO date or timestamp; '' when unparseable. Display only. */
export function shortDate(iso: string | null | undefined, lang: Lang): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  if (lang === 'en') return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(date)
  return date.getDate() + ' ' + MONTHS_SHORT_SV[date.getMonth()]
}

/** True when the row was edited after it was created (D4): updated_at later
    than created_at by more than 60 s, absorbing insert/trigger skew. */
export function wasEdited(row: SalarySubmission): boolean {
  if (!row.updated_at || !row.created_at) return false
  const updated = Date.parse(row.updated_at)
  const created = Date.parse(row.created_at)
  return Number.isFinite(updated) && Number.isFinite(created) && updated - created > 60_000
}

/** Possessive of a name. Swedish genitive: "Sams", but "Lars" and "Max" stay as
    they are. English: "Sam’s", "Lars’". */
export function genitive(name: string, lang: Lang): string {
  if (lang === 'en') return /s$/i.test(name) ? name + '’' : name + '’s'
  return /[sxz]$/i.test(name) ? name : name + 's'
}

/** "Anna betalar Bo 4 250 kr" / "Jämnt — ingen överföring" (en: "Anna pays Bo
    4 250 kr" / "Even — no transfer"). The payer is always `transfer_from`.
    Full precision stays in the row; the whole-krona rounding is fmt's. */
export function transferSentence(row: SalarySubmission, t: TransferCopy): string {
  if ((row.transfer_amount || 0) < 0.5) return t.even
  const from = row.transfer_from === 'b' ? (row.person_b_name || 'B') : (row.person_a_name || 'A')
  const to = row.transfer_to === 'b' ? (row.person_b_name || 'B') : (row.person_a_name || 'A')
  return t.pays(from, to, fmt(row.transfer_amount))
}

/** Short month status for chips and the Hushållsbudget row. Never carries a
    transfer figure for a month that is not complete. */
export function monthStatusText(view: MonthView, nameOf: (slot: Slot) => string, t: MonthStatusCopy): string {
  switch (view.status) {
    case 'complete': return t.complete
    case 'zero_total': return t.zeroTotal
    case 'waiting': {
      const missing = (['a', 'b'] as const).filter((slot) => !view.halves[slot])
      return missing.length === 1 ? t.waitingFor(nameOf(missing[0])) : t.waitingMonth
    }
    default: return t.notSubmitted
  }
}
