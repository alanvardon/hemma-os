// Plan 159 — the Bolånekoll text helpers that now take the language/messages
// as a parameter, in both languages. Swedish must stay byte-identical to the
// pre-i18n copy (the existing suites quote it); English must carry the same
// meaning — in particular the bank's Betalning is the TOTAL debit incl. ränta.
import { describe, expect, it, vi } from 'vitest'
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
  it('counts whole months also from the last days of a month', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-31T10:00:00') })
    // There is no 31 February: it must not become March.
    expect(monthsToWhen(1, 'en')).toBe('Feb 2026')
    expect(monthsToWhen(12, 'en')).toBe('Jan 2027')
    vi.useRealTimers()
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

describe('copy that used to be English in the Swedish page (plan 159)', () => {
  it('words the save toasts in each language', () => {
    expect([sv.toast.partAdded, sv.toast.settingsSaved, sv.toast.paymentSaved, sv.toast.purchaseSet])
      .toEqual(['Lånedel tillagd.', 'Inställningar sparade.', 'Betalning sparad.', 'Köpeskilling sparad.'])
    expect([en.toast.partAdded, en.toast.settingsSaved, en.toast.paymentSaved, en.toast.purchaseSet])
      .toEqual(['Loan part added.', 'Settings saved.', 'Payment saved.', 'Purchase price (köpeskilling) set.'])
    expect(sv.page.imported(1, 1, 'lan.csv')).toBe('Lade till 1 rad · ersatte 1 prognosrad från “lan.csv”.')
    expect(en.page.imported(2, 0, 'lan.csv')).toBe('Added 2 rows from “lan.csv”.')
  })
  it('labels the import column mapping, keeping the bank header names literal', () => {
    expect([sv.imp.dateCol, sv.imp.typeCol, sv.imp.amountCol, sv.imp.balanceCol, sv.imp.loanCol])
      .toEqual(['Datumkolumn', 'Typkolumn (Specifikation)', 'Beloppskolumn (Belopp)', 'Saldokolumn (Saldo)', 'Lånenummerkolumn (valfritt)'])
    expect([en.imp.dateCol, en.imp.typeCol, en.imp.amountCol, en.imp.balanceCol, en.imp.loanCol])
      .toEqual(['Date column', 'Type column (Specifikation)', 'Amount column (Belopp)', 'Balance column (Saldo)', 'Loan # column (optional)'])
    expect(sv.imp.rows(4) + ' · ' + sv.imp.delimited(';') + ' · ' + sv.imp.queued(1)).toBe('4 rader · “;”-avgränsad · +1 fil i kö')
    expect(en.imp.rows(4) + ' · ' + en.imp.delimited(';') + ' · ' + en.imp.queued(1)).toBe('4 rows · “;” delimited · +1 file queued')
    expect(sv.imp.add(1)).toBe('Lägg till 1 rad')
    expect(en.imp.add(1)).toBe('Add 1 row')
  })
  it('names the ledger controls in each language', () => {
    expect([sv.common.rowEdit, sv.partDlg.save, sv.settingsDlg.save, sv.partDlg.edit]).toEqual(['Redigera', 'Spara', 'Spara', 'Redigera lånedel'])
    expect([en.common.rowEdit, en.partDlg.save, en.settingsDlg.save, en.partDlg.edit]).toEqual(['Edit', 'Save', 'Save', 'Edit loan part'])
    expect([sv.next.filterAria, sv.agreement.noReprice, sv.agreement.groupParts(2)]).toEqual(['Filtrera kommande debiteringar', 'Inget villkorsändringsdatum satt', '2 delar'])
    expect([en.next.filterAria, en.agreement.noReprice, en.agreement.groupParts(2)]).toEqual(['Filter expected charges', 'No reprice date set', '2 parts'])
  })
})

describe('stricter amortisation copy (plan 202)', () => {
  it('keeps numbers with their unit or sign in Swedish', () => {
    expect(sv.surcharge.text).toContain('1\u00a0procentenhet')
    expect(sv.surcharge.text).toContain('4,5\u00a0×')
    expect([sv.surcharge.ask, en.surcharge.ask]).toEqual(['Gäller tillägget?', 'Does the surcharge apply?'])
    expect([sv.surcharge.action, en.surcharge.action]).toEqual(['Skärpt amorteringskrav', 'Stricter amortisation'])
  })
})
