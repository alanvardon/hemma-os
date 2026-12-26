// bank-deadlines.ts — when each bank access expires, for Huskalendern (plan
// 210). Pure, and worked out each time, like the rate dates in deadlines.ts.

import { CONSENT_WARNING_DAYS, consentStatus } from './bank-consent'
import type { BankAccount } from './bank-feed-store'
import { stockholmTodayISO } from './date'
import { AUTO_ROW } from './deadlines'
import type { HouseItem } from './huskalendern'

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

/** The dates as Huskalendern rows, worded by the caller. */
export function bankItems(access: BankAccessEnd[], title: (access: BankAccessEnd) => string): HouseItem[] {
  return access.map((end) => ({
    ...AUTO_ROW, id: `auto:bank-access:${end.key}`, title: title(end), date: end.date,
    remind_days: CONSENT_WARNING_DAYS, auto: { source: 'bank-access', path: '/manadsavslut', ...(end.expired && { expired: true }) },
  }))
}
