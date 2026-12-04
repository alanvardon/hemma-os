// Plan 159 — the Bolånekoll text helpers that now take the language/messages
// as a parameter, in both languages. Swedish must stay byte-identical to the
// pre-i18n copy (the existing suites quote it); English must carry the same
// meaning — in particular the bank's Betalning is the TOTAL debit incl. ränta.
import { describe, expect, it } from 'vitest'
import { pick } from '../../lib/i18n/lang'
import { PersistenceError } from '../../lib/persistence-error'
import { UnsupportedFileError } from '../../lib/tabular'
import { m, readErrorText, saveErrorText } from './messages'
import { kindLabel, monthLabelFor, monthsToWhen } from './shared'
import { predecessorCloseDisclosure, predecessorCloseFailedMessage, ratePeriodInvalidMessage, ratePeriodStatusLabel } from './ratePeriodCopy'
import type { RatePeriod } from '../../lib/mortgage'

const sv = pick(m, 'sv')
const en = pick(m, 'en')

describe('kindLabel', () => {
  it('labels the bank Betalning as a total debit in English, unchanged in Swedish', () => {
    expect(kindLabel('payment', sv)).toBe('Betalning')
    expect(kindLabel('payment', en)).toBe('Payment (total, incl. interest)')
    expect(kindLabel('amortization', sv)).toBe('Amortering')
    expect(kindLabel('amortization', en)).toBe('Amortisation (amortering)')
    expect(kindLabel('interest', sv)).toBe('Ränta')
    expect(kindLabel('interest', en)).toBe('Interest')
  })
  it('passes unknown kinds through and falls back to a dash', () => {
    expect(kindLabel('weird', en)).toBe('weird')
    expect(kindLabel('', sv)).toBe('—')
  })
})

describe('monthsToWhen / monthLabelFor', () => {
  it('says now/nu for a reached milestone', () => {
    expect(monthsToWhen(0, 'sv')).toBe('nu')
    expect(monthsToWhen(0, 'en')).toBe('now')
    expect(monthsToWhen(null, 'en')).toBe('—')
  })
  it('names the month in the current language', () => {
    expect(monthLabelFor('2026-09', 'sv', sv)).toBe('September 2026')
    expect(monthLabelFor('2026-09', 'en', en)).toBe('September 2026')
    expect(monthLabelFor('2026-10', 'sv', sv)).toBe('Oktober 2026')
    expect(monthLabelFor('2026-10', 'en', en)).toBe('October 2026')
    expect(monthLabelFor('', 'sv', sv)).toBe('Utan datum')
    expect(monthLabelFor('', 'en', en)).toBe('Undated')
  })
})

describe('rate-period copy', () => {
  const previous = { id: 'r0', loan_part_id: 'p1', start_date: '2026-01-01', end_date: null, rate: 3.93, rate_type: 'bunden' } as unknown as RatePeriod
  it('names the contiguous date for a gap in both languages', () => {
    const neighbours = { previous: { ...previous, end_date: '2026-06-30' }, next: null, sameStart: null }
    expect(ratePeriodInvalidMessage('gap-before', neighbours, sv))
      .toBe('Perioderna lämnar ett glapp. Den nya perioden måste börja 2026-07-01 eller så behöver den föregående perioden korrigeras.')
    expect(ratePeriodInvalidMessage('gap-before', neighbours, en)).toContain('must start 2026-07-01')
  })
  it('discloses the predecessor close with the translated rate type', () => {
    expect(predecessorCloseDisclosure(previous, '2026-06-30', sv)).toBe('Föregående period (3,93 % · bunden) avslutas 2026-06-30.')
    expect(predecessorCloseDisclosure(previous, '2026-06-30', en)).toBe('The previous period (3,93 % · fixed) ends 2026-06-30.')
  })
  it('names the repair date when the predecessor close fails', () => {
    expect(predecessorCloseFailedMessage('2026-07-31', sv)).toContain('sätt slutdatum 2026-07-31')
    expect(predecessorCloseFailedMessage('2026-07-31', en)).toContain('set its end date to 2026-07-31')
  })
  it('labels period status', () => {
    expect(ratePeriodStatusLabel('upcoming', sv)).toBe('Kommande')
    expect(ratePeriodStatusLabel('upcoming', en)).toBe('Upcoming')
  })
})

describe('error text', () => {
  it('keeps the shared Swedish persistence message and translates by category', () => {
    const err = new PersistenceError('offline')
    expect(saveErrorText(err, 'sv')).toBe('Ingen anslutning. Ändringen sparades inte i molnet.')
    expect(saveErrorText(err, 'en')).toBe('No connection. The change wasn’t saved to the cloud.')
  })
  it('maps unreadable statement files', () => {
    const xls = new UnsupportedFileError('xls', '.xls stöds inte. Öppna filen i Excel och spara om den som .xlsx eller .csv.')
    expect(readErrorText(xls, 'sv', sv)).toBe(xls.message)
    expect(readErrorText(xls, 'en', en)).toContain('.xls isn’t supported')
    expect(readErrorText(new Error('boom'), 'en', en)).toBe('Couldn’t read the file.')
    expect(readErrorText(new Error('boom'), 'sv', sv)).toBe('Kunde inte läsa filen.')
  })
})
