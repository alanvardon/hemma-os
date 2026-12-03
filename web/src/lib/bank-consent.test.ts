import { describe, expect, it } from 'vitest'
import { CONSENT_WARNING_DAYS, consentStatus, formatConsentDate } from './bank-consent'

const NOW = Date.parse('2026-12-03T12:00:00Z')
const H = 3_600_000
const D = 24 * H
const at = (ms: number) => new Date(ms).toISOString()

describe('consentStatus', () => {
  it('is ok with more than 14 days left', () => {
    expect(consentStatus(at(NOW + 20 * D), NOW)).toEqual({ state: 'ok', daysLeft: 20, warn: false })
    expect(consentStatus(at(NOW + 14 * D + 1), NOW)).toMatchObject({ state: 'ok', warn: false })
  })

  it('warns at exactly 14 days (the window starts there)', () => {
    expect(CONSENT_WARNING_DAYS).toBe(14)
    expect(consentStatus(at(NOW + 14 * D), NOW)).toEqual({ state: 'expiring', daysLeft: 14, warn: true })
  })

  it('warns at 13 d 23 h and rounds the days up', () => {
    expect(consentStatus(at(NOW + 13 * D + 23 * H), NOW)).toEqual({ state: 'expiring', daysLeft: 14, warn: true })
    expect(consentStatus(at(NOW + 10 * D), NOW)).toEqual({ state: 'expiring', daysLeft: 10, warn: true })
    expect(consentStatus(at(NOW + 1), NOW)).toEqual({ state: 'expiring', daysLeft: 1, warn: true })
  })

  it('is expired at and after the expiry instant', () => {
    expect(consentStatus(at(NOW), NOW)).toEqual({ state: 'expired', daysLeft: 0, warn: true })
    expect(consentStatus(at(NOW - 3 * D), NOW)).toEqual({ state: 'expired', daysLeft: 0, warn: true })
  })

  it('compares instants, not local wall-clock strings (offsets are honoured)', () => {
    // 2026-12-17T13:00:00+01:00 is exactly 14 days after NOW (12:00Z).
    expect(consentStatus('2026-12-17T13:00:00+01:00', NOW).state).toBe('expiring')
    expect(consentStatus('2026-12-17T13:00:01+01:00', NOW).state).toBe('ok')
  })

  it('is unknown (no warning) for null, blank or unparseable expiry', () => {
    for (const v of [null, undefined, '', '  ', 'not a date']) {
      expect(consentStatus(v, NOW)).toEqual({ state: 'unknown', daysLeft: null, warn: false })
    }
    expect(consentStatus(at(NOW), NaN).state).toBe('unknown')
  })
})

describe('formatConsentDate', () => {
  it('formats as a Swedish date without abbreviation dots', () => {
    expect(formatConsentDate('2027-05-30T10:00:00Z')).toBe('30 maj 2027')
    expect(formatConsentDate('2026-12-20T10:00:00Z')).toBe('20 dec 2026')
  })

  it('uses Stockholm time for the calendar day', () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Stockholm.
    expect(formatConsentDate('2026-12-31T23:30:00Z')).toBe('1 jan 2027')
  })

  it('returns an empty string for missing or bad input', () => {
    expect(formatConsentDate(null)).toBe('')
    expect(formatConsentDate('nope')).toBe('')
  })
})
