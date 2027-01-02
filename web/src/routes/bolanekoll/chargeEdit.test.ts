import { describe, expect, it } from 'vitest'
import type { ExpectedCharge, Payment } from '../../lib/mortgage'
import { chargeDates, draftOf, editedEntries, type ChargeEntry } from './chargeEdit'

// Fictional figures: January's charge at a month-end bank, paid on 1 February.
const charge = {
  loan_part_id: 'p1', next_date: '2027-02-01', billing: 'month-end', balance: 1_500_000, rate: 3.84,
  interest: 4960, amortization: 2500, gross: 7460, betalning: 7460,
} as ExpectedCharge
const entries: ChargeEntry[] = [{ charge, kind: 'interest', amount: 4960 }, { charge, kind: 'payment', amount: 7460 }]
const draft = { date: '2027-02-01', interest: '4960', amortization: '2500' }
const amounts = (result: ReturnType<typeof editedEntries>) =>
  'error' in result ? result.error : result.entries.map(e => [e.kind, e.charge.next_date, e.amount, e.charge.balance - e.charge.amortization])

describe('changing a proposed charge', () => {
  it('approved as it stands gives the proposal', () => {
    expect(draftOf(charge, entries, [])).toEqual(draft)
    expect(editedEntries(entries, draft)).toEqual({ entries })
  })

  it('the payment and the balance after follow the changed figures', () => {
    expect(amounts(editedEntries(entries, { date: '2027-01-29', interest: '4 971,50', amortization: '3000' })))
      .toEqual([['interest', '2027-01-29', 4971.5, 1_497_000], ['payment', '2027-01-29', 7971.5, 1_497_000]])
    expect(amounts(editedEntries(entries, { ...draft, amortization: '' })))
      .toEqual([['interest', '2027-02-01', 4960, 1_500_000], ['payment', '2027-02-01', 4960, 1_500_000]])
  })

  it('a separate amortisation row has its own amount', () => {
    const rows: ChargeEntry[] = [{ charge: { ...charge, betalning: null }, kind: 'amortization', amount: 2500 }]
    expect(amounts(editedEntries(rows, { ...draft, amortization: '3000' }))).toEqual([['amortization', '2027-02-01', 3000, 1_497_000]])
    expect(amounts(editedEntries(rows, { ...draft, amortization: '0' }))).toBe('amortization')
  })

  it('starts from the interest already approved for the same charge', () => {
    const booked = { loan_part_id: 'p1', kind: 'interest', date: '2027-01-29', amount: 4971.5 } as Payment
    const december = { ...booked, date: '2026-12-30', amount: 4640 }
    expect(draftOf(charge, [entries[1]], [booked, december]).interest).toBe('4971,5')
  })

  it.each([
    [{ date: '' }, 'date'], [{ date: '2027-01-04' }, 'date'], [{ date: '2027-02-05' }, 'date'],
    [{ interest: '' }, 'interest'], [{ interest: '0' }, 'interest'], [{ interest: '-5' }, 'interest'],
    [{ amortization: '-1' }, 'amortization'], [{ amortization: '1500001' }, 'amortization'], [{ amortization: 'abc' }, 'amortization'],
  ])('refuses %o', (change, error) => {
    expect(editedEntries(entries, { ...draft, ...change })).toEqual({ error })
  })

  it('accepts the dates that count as the same charge', () => {
    expect(chargeDates(charge)).toEqual({ first: '2027-01-05', last: '2027-02-04' })
    expect(chargeDates({ ...charge, next_date: '2027-12-27', billing: 'fixed' })).toEqual({ first: '2027-12-01', last: '2027-12-31' })
  })
})
