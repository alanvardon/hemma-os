// deadlines.ts — dates the household has to act on that other tools already
// know (plan 210): here, when a mortgage rate ends. Pure: no clock, React,
// Supabase or copy. Worked out each time and never saved, so a corrected rate
// period can't leave an old date behind.
//
// The home page loads this file. Bank access is in bank-deadlines.ts, so that
// the home page doesn't download rules it has no use for.

import { addDaysISO } from './date'
import type { HouseItem } from './huskalendern'
import {
  activeAgreementMortgage, activeAgreementParts, activeAgreementPayments, effectiveRatePeriod, groupLoanParts,
} from './mortgage'
import type { LoanPart, Mortgage, Payment, RatePeriod } from './mortgage'

/** A rate date is flagged from this many days before: time to compare and negotiate. */
export const RATE_END_NOTICE_DAYS = 60

/** The whole lists; `rateEnds` picks the active agreement itself. */
export interface RateEndData {
  mortgages: Mortgage[]
  parts: LoanPart[]
  periods: RatePeriod[]
  payments: Payment[]
}

export interface RateEnd {
  /** The last day of the current terms (villkorsändringsdag), YYYY-MM-DD. */
  endDate: string
  daysLeft: number
  /** The parts still without a next rate, as stored: a name can be empty. */
  partLabels: string[]
}

/**
 * Dates when current rate terms end and nobody has entered what comes next, in
 * date order. The dates are Bolånekoll's own, from `groupLoanParts`: bunden and
 * rörlig alike, and one row for parts that share a date.
 */
export function rateEnds(data: RateEndData, today: string): RateEnd[] {
  const agreementId = activeAgreementMortgage(data.mortgages)?.id
  const parts = activeAgreementParts(data.parts, agreementId)
  const payments = activeAgreementPayments(data.payments, parts, agreementId)

  const ends: RateEnd[] = []
  for (const group of groupLoanParts(parts, data.periods, payments, today)) {
    // No end date, or one that can't be read: there is no date to show.
    if (group.end_date === null || group.days_left === null) continue
    const dayAfter = addDaysISO(group.end_date, 1)
    // The choice is made when exactly one period with a rate covers the day
    // after, and starts on it. A gap, an overlap or two claims is not a choice.
    const undecided = group.parts.filter((part) =>
      dayAfter === null || effectiveRatePeriod(part, data.periods, dayAfter)?.start_date !== dayAfter)
    if (!undecided.length) continue
    ends.push({ endDate: group.end_date, daysLeft: group.days_left, partLabels: undecided.map((part) => part.label) })
  }
  return ends
}

/** What every row has in common: a contract without cost or notes, never saved. */
export const AUTO_ROW = {
  created_at: '', type: 'contract', category: 'avtal', cost: null, vendor: null, interval_years: null, notes: null,
} as const

/**
 * The dates as Huskalendern rows; the caller words them, so this module holds no
 * copy. An `auto:` id can't be a saved row's: those are a uuid, or `house-…`
 * where the browser can't make one.
 */
export function rateItems(rates: RateEnd[], title: (rate: RateEnd) => string): HouseItem[] {
  return rates.map((rate) => ({
    ...AUTO_ROW, id: `auto:rate-end:${rate.endDate}`, title: title(rate), date: rate.endDate,
    remind_days: RATE_END_NOTICE_DAYS, auto: { source: 'rate-end', path: '/bolanekoll' },
  }))
}
