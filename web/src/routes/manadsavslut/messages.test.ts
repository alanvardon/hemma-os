import { describe, expect, it } from 'vitest'
import { BankFeedClientError } from '../../lib/bank-feed-store'
import { UnsupportedFileError } from '../../lib/tabular'
import { formatConsentDate } from '../../lib/bank-consent'
import { linkResultMessage } from '../../lib/bank-callback'
import { monthLabel } from '../../lib/manadsavslut'
import { bankErrorMessage, consentWarning } from './bankCopy'
import { m, readErrorText } from './messages'
import { vm } from './views/messages'

describe('bankCopy in both languages', () => {
  it('maps every error code from the Edge Function to copy', () => {
    const codes: [string, string, string][] = [
      ['bank_unavailable', 'Banken svarar inte just nu — försök igen senare eller ladda upp en CSV', 'The bank is not responding right now — try again later or upload a CSV'],
      ['unauthorized', 'Din session har gått ut. Logga in igen.', 'Your session has expired. Sign in again.'],
      ['network', 'Ingen anslutning. Försök igen.', 'No connection. Try again.'],
      ['rate_limited', 'För många försök. Vänta en kvart och försök igen.', 'Too many attempts. Wait 15 minutes and try again.'],
      ['mfa_required', 'Bekräfta med din autentiseringsapp och försök igen.', 'Confirm with your authenticator app and try again.'],
      ['invalid_state', 'Kopplingen kunde inte slutföras — försök igen', 'The connection could not be completed — try again'],
    ]
    for (const [code, sv, en] of codes) {
      const err = new BankFeedClientError(code as never)
      expect(bankErrorMessage(err, m.sv)).toBe(sv)
      expect(bankErrorMessage(err, m.en)).toBe(en)
    }
    expect(bankErrorMessage(new Error('x'), m.sv)).toBe('Något gick fel. Försök igen.')
    expect(bankErrorMessage(new Error('x'), m.en)).toBe('Something went wrong. Try again.')
  })

  it('pluralises the consent warning: 1 dag / N dagar, 1 day / N days', () => {
    expect(consentWarning(1, false, m.sv)).toBe('Går ut om 1 dag')
    expect(consentWarning(10, false, m.sv)).toBe('Går ut om 10 dagar')
    expect(consentWarning(1, false, m.en)).toBe('Expires in 1 day')
    expect(consentWarning(10, false, m.en)).toBe('Expires in 10 days')
    expect(consentWarning(0, true, m.sv)).toBe('Kopplingen har gått ut')
    expect(consentWarning(0, true, m.en)).toBe('The connection has expired')
  })
})

describe('settlement direction wording (owed_by = debtor)', () => {
  it('names the debtor first in both languages', () => {
    expect(m.sv.balance.owes('Sam', 'Alex')).toBe('Sam är skyldig Alex')
    expect(m.en.balance.owes('Sam', 'Alex')).toBe('Sam owes Alex')
    expect(vm.sv.month.owesYou('Sam')).toBe('Sam är skyldig dig')
    expect(vm.en.month.youOwe('Sam')).toBe('You owe Sam')
    expect([vm.sv.month.shared.owes(null), vm.sv.month.shared.owes('Sam')]).toEqual(['Du är skyldig', 'Sam är skyldig'])
    expect([vm.en.month.shared.owes(null), vm.en.month.shared.owes('Sam')]).toEqual(['You owe', 'Sam owes'])
    expect(vm.sv.settle.paid('Sam', 'Alex')).toBe('Sam betalade Alex')
    expect(vm.en.settle.paid('Sam', 'Alex')).toBe('Sam paid Alex')
    expect(vm.sv.purchases.owes('Sam', '120 kr')).toBe('Sam är skyldig 120 kr')
    expect(vm.en.purchases.owes('Sam', '120 kr')).toBe('Sam owes 120 kr')
  })
})

describe('other pure text helpers', () => {
  it('reads errors: Swedish keeps the reader message, English maps the reason', () => {
    const xls = new UnsupportedFileError('xls', '.xls stöds inte. Öppna filen i Excel och spara om den som .xlsx eller .csv.')
    expect(readErrorText(xls, 'sv', m.sv)).toBe(xls.message)
    expect(readErrorText(xls, 'en', m.en)).toBe(m.en.imp.readXls)
    expect(readErrorText(new Error('x'), 'sv', m.sv)).toBe('Kunde inte läsa filen.')
    expect(readErrorText(new Error('x'), 'en', m.en)).toBe('Could not read the file.')
  })

  it('names months and consent dates in the language', () => {
    expect(monthLabel('2026-11')).toBe('November 2026')
    expect(monthLabel('2026-11', 'sv')).toBe('November 2026')
    expect(monthLabel('2026-11', 'en')).toBe('November 2026')
    expect(monthLabel('2026-05', 'sv')).toBe('Maj 2026')
    expect(monthLabel('2026-05', 'en')).toBe('May 2026')
    expect(formatConsentDate('2027-05-30T10:00:00Z', 'sv')).toBe('30 maj 2027')
    expect(formatConsentDate('2027-05-30T10:00:00Z', 'en')).toBe('30 May 2027')
    expect(formatConsentDate('nope', 'en')).toBe('')
  })

  it('words the bank-link result in both languages', () => {
    expect(linkResultMessage({ linked: 1, renewed: 1, skipped: [] }, 'sv')).toBe('2 konton kopplade')
    expect(linkResultMessage({ linked: 1, renewed: 1, skipped: [] }, 'en')).toBe('2 accounts connected')
    expect(linkResultMessage({ linked: 1, renewed: 0, skipped: { length: 1 } }, 'en')).toBe('1 account connected · 1 skipped (not SEK)')
    expect(linkResultMessage({ linked: 0, renewed: 0, skipped: { length: 2 } }, 'en')).toBe('No accounts were connected · 2 skipped (not SEK)')
  })

  it('pluralises triage counts', () => {
    expect(m.sv.imp.add(1)).toBe('Lägg till 1 post')
    expect(m.sv.imp.add(2)).toBe('Lägg till 2 poster')
    expect(m.en.imp.add(1)).toBe('Add 1 item')
    expect(m.en.imp.add(2)).toBe('Add 2 items')
    expect(m.sv.imp.summary.excluded(1)).toBe('1 utesluten')
    expect(m.sv.imp.summary.excluded(3)).toBe('3 uteslutna')
  })
})
