// deadlines.ts — dates the household has to act on that other tools already
// know (plan 210): when a mortgage rate ends and when a bank access expires.
// Pure: no clock, React, Supabase or copy. Worked out each time and never
// saved, so a corrected rate period can't leave an old date behind.

import { CONSENT_WARNING_DAYS, consentStatus } from './bank-consent'
import type { BankAccount } from './bank-feed-store'
import { addDaysISO, stockholmTodayISO } from './date'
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

export interface BankAccessEnd {
  /** Identifies the row, also after the access is renewed. */
  key: string
  /** Whose login it is. Only that person can renew it. */
  userId: string
  /** The bank's name, or the card's own when the bank is not known. */
  bank: string
  /** The moment the access expires, as stored. Null when only its end is known. */
  validUntil: string | null
  /** The day it expires in Stockholm, YYYY-MM-DD; today when the bank has ended it early. */
  date: string
  /** Rounded up, as in Månadsavslut; 0 once expired. */
  daysLeft: number
  expired: boolean
}

/**
 * One row per person and bank, not one per card, earliest first. When the cards
 * differ the earliest known expiry counts. A card without a known expiry makes
 * no row: a date is not guessed.
 *
 * The bank can end an access before its date. Månadsavslut then shows it as
 * expired, and so does this. When it ended is not recorded, so the row stands on
 * today, the day to renew it, and not on a date that no longer holds.
 */
export function bankAccessEnds(accounts: BankAccount[], nowMs: number): BankAccessEnd[] {
  const earliest = new Map<string, { ms: number; end: BankAccessEnd }>()
  for (const account of accounts) {
    const validUntil = account.consent_valid_until
    const consent = consentStatus(validUntil, nowMs)
    const ended = account.last_sync_error === 'consent_expired'
    if (!ended && consent.daysLeft === null) continue

    const bank = account.aspsp_name?.trim()
    const key = bank ? `bank:${account.user_id}:${account.aspsp_country ?? ''}:${bank}` : `card:${account.id}`
    const passed = consent.state === 'expired'
    const ms = ended && !passed ? nowMs : Date.parse(validUntil!)
    const known = earliest.get(key)
    if (known && known.ms <= ms) continue
    earliest.set(key, {
      ms,
      end: {
        key, userId: account.user_id, bank: bank || account.display_name,
        validUntil, date: stockholmTodayISO(new Date(ms)),
        daysLeft: ended ? 0 : consent.daysLeft!, expired: ended || passed,
      },
    })
  }
  return [...earliest.values()].sort((a, b) => a.ms - b.ms || a.end.key.localeCompare(b.end.key)).map(({ end }) => end)
}

/** The caller words the rows, so this module holds no copy. */
export interface DeadlineTitles {
  rateEnd: (rate: RateEnd) => string
  bankAccess: (access: BankAccessEnd) => string
}

/** What every row has in common: a contract without cost or notes, never saved. */
const AUTO_ROW = {
  created_at: '', type: 'contract', category: 'avtal', cost: null, vendor: null, interval_years: null, notes: null,
} as const

/**
 * The dates as Huskalendern rows, rate dates first; the timeline sorts them. An
 * `auto:` id can't be a saved row's: those are a uuid, or `house-…` where the
 * browser can't make one.
 */
export function autoItems(rates: RateEnd[], access: BankAccessEnd[], titles: DeadlineTitles): HouseItem[] {
  return [
    ...rates.map((rate): HouseItem => ({
      ...AUTO_ROW, id: `auto:rate-end:${rate.endDate}`, title: titles.rateEnd(rate), date: rate.endDate,
      remind_days: RATE_END_NOTICE_DAYS, auto: { source: 'rate-end', path: '/bolanekoll' },
    })),
    ...access.map((end): HouseItem => ({
      ...AUTO_ROW, id: `auto:bank-access:${end.key}`, title: titles.bankAccess(end), date: end.date,
      remind_days: CONSENT_WARNING_DAYS, auto: { source: 'bank-access', path: '/manadsavslut', ...(end.expired && { expired: true }) },
    })),
  ]
}
