// bank-consent.ts — pure consent-expiry rules for linked bank accounts
// (plan 169). A bank login (PSD2 consent) lasts at most 180 days; the UI warns
// from CONSENT_WARNING_DAYS before `consent_valid_until`. Everything is
// compared as UTC instants (epoch ms), never as local calendar days, so the
// window starts exactly 14 × 24 h before the expiry instant.

import type { Lang } from './i18n/lang'

export const CONSENT_WARNING_DAYS = 14
const DAY_MS = 86_400_000

export type ConsentState = 'unknown' | 'ok' | 'expiring' | 'expired'

export interface ConsentStatus {
  state: ConsentState
  /** Whole days left, rounded up (13 d 23 h → 14); 0 once expired. Null when unknown. */
  daysLeft: number | null
  /** True for 'expiring' and 'expired': show the warning and "Förnya". */
  warn: boolean
}

/** Parses an ISO timestamp to epoch ms; null for null/blank/unparseable input. */
function toMs(iso: string | null | undefined): number | null {
  if (typeof iso !== 'string' || !iso.trim()) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

/** Consent status of `validUntil` at instant `nowMs`.
    - expired:  validUntil <= now
    - expiring: 0 < validUntil − now <= 14 days (exactly 14 days counts)
    - ok:       more than 14 days left
    - unknown:  no or unparseable expiry (no warning is guessed) */
export function consentStatus(validUntil: string | null | undefined, nowMs: number): ConsentStatus {
  const until = toMs(validUntil)
  if (until === null || !Number.isFinite(nowMs)) return { state: 'unknown', daysLeft: null, warn: false }
  const left = until - nowMs
  if (left <= 0) return { state: 'expired', daysLeft: 0, warn: true }
  const daysLeft = Math.ceil(left / DAY_MS)
  if (left <= CONSENT_WARNING_DAYS * DAY_MS) return { state: 'expiring', daysLeft, warn: true }
  return { state: 'ok', daysLeft, warn: false }
}

/** "30 maj 2027" / "30 May 2027" — the expiry as a calendar date in Stockholm
    time (`lang` picks the month word; Swedish by default); '' for unparseable
    input. */
export function formatConsentDate(validUntil: string | null | undefined, lang: Lang = 'sv'): string {
  const ms = toMs(validUntil)
  if (ms === null) return ''
  return new Date(ms)
    .toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm' })
    .replace(/\./g, '')
}
