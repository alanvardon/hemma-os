import { daysUntil } from '../../lib/date'
import { RATE_END_NOTICE_DAYS } from '../../lib/deadlines'
import { effectiveRatePeriod, monthKey, totalBalance } from '../../lib/mortgage'
import type { ExpectedCharge, LoanPart, Payment, RatePeriod } from '../../lib/mortgage'
import { undecidedRateEnd } from './rateTimeline'

export interface RateEndNotice {
  endDate: string
  daysLeft: number
  parts: LoanPart[]
  /** How much of the loan needs a new rate. */
  balance: number
  /** Today's rates of those parts, each one once. */
  rates: number[]
}

/** Rates that end soon with nothing entered after them, one row per date. */
export function rateEndNotices(parts: LoanPart[], periods: RatePeriod[], payments: Payment[], today: string): RateEndNotice[] {
  const byDate = new Map<string, LoanPart[]>()
  for (const part of parts) {
    const end = undecidedRateEnd(part, periods, today)
    if (!end) continue
    const left = daysUntil(end, today)
    if (left == null || left > RATE_END_NOTICE_DAYS) continue
    byDate.set(end, [...(byDate.get(end) ?? []), part])
  }
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([endDate, mine]) => ({
    endDate,
    daysLeft: daysUntil(endDate, today)!,
    parts: mine,
    balance: totalBalance(mine, payments),
    rates: [...new Set(mine.flatMap(p => effectiveRatePeriod(p, periods, today)?.rate ?? []))],
  }))
}

/** The last day a rate applied, for a part that has none today. */
export function lapsedRateEnd(partId: string, periods: RatePeriod[], today: string): string | null {
  const mine = periods.filter(p => p?.loan_part_id === partId && p.rate != null)
  // A period that covers today means an overlap, not a rate that has ended.
  if (mine.some(p => p.start_date <= today && (!p.end_date || p.end_date >= today))) return null
  const ends = mine.map(p => p.end_date).filter((end): end is string => !!end && end < today).sort()
  return ends[ends.length - 1] ?? null
}

export interface NextCharge<Entry> {
  /** YYYY-MM. */
  month: string
  /** False while the month hasn't begun: there is nothing to approve yet. */
  due: boolean
  charges: ExpectedCharge[]
  entries: Entry[]
  gross: number
  interest: number
  amortisation: number
}

/** The first month that still has a charge to come, for the parts charged in it. */
export function nextCharge<Entry extends { charge: ExpectedCharge }>(
  pendingCharges: ExpectedCharge[], pendingEntries: Entry[], today: string,
): NextCharge<Entry> | null {
  const months = pendingCharges.map(c => monthKey(c.next_date)).filter(Boolean).sort()
  if (!months.length) return null
  const month = months[0]
  const charges = pendingCharges.filter(c => monthKey(c.next_date) === month)
  const sum = (of: (c: ExpectedCharge) => number) => charges.reduce((s, c) => s + of(c), 0)
  return {
    month,
    due: month <= today.slice(0, 7),
    charges,
    entries: pendingEntries.filter(e => monthKey(e.charge.next_date) === month),
    gross: sum(c => c.gross),
    interest: sum(c => c.interest),
    amortisation: sum(c => c.amortization),
  }
}
