import { describe, expect, it } from 'vitest'
import type { ExpectedCharge, Payment } from '../../lib/mortgage'
import { chargeDates, chargeKey, interestOf, readEdit, withDrafts, type ChargeDraft } from './chargeEdit'
import type { PendingEntry } from './useMortgageFigures'

// Fictional figures: January's charge at a month-end bank, paid on 1 February.
const charge = {
  loan_part_id: 'p1', next_date: '2027-02-01', billing: 'month-end', balance: 1_500_000, rate: 3.84,
  interest: 4960, amortization: 2500, gross: 7460, betalning: 7460,
} as ExpectedCharge
const interest: PendingEntry = { charge, kind: 'interest', amount: 4960 }
const payment: PendingEntry = { charge, kind: 'payment', amount: 7460 }
const separate: PendingEntry = { charge: { ...charge, betalning: null }, kind: 'amortization', amount: 2500 }
const shown = (entries: PendingEntry[], draft: ChargeDraft) =>
  withDrafts([entries[0].charge], entries, { [chargeKey(charge)]: draft }).pendingEntries
    .map(e => [e.kind, e.charge.next_date, e.amount, e.charge.balance - e.charge.amortization, e.edited])

describe('changing a proposed charge', () => {
  it('a changed interest and date carry over to the payment', () => {
    const edit = readEdit(interest, 4960, { date: '2027-01-29', amount: '4 971,50' })
    expect(edit).toEqual({ draft: { date: '2027-01-29', interest: 4971.5, amortization: 2500 } })
    expect(shown([interest, payment], (edit as { draft: ChargeDraft }).draft)).toEqual([
      ['interest', '2027-01-29', 4971.5, 1_497_500, true], ['payment', '2027-01-29', 7471.5, 1_497_500, true],
    ])
  })

  it('a changed payment changes the amortisation, not the interest', () => {
    const edit = readEdit(payment, 4960, { date: '2027-02-01', amount: '7960' })
    expect(edit).toEqual({ draft: { date: '2027-02-01', interest: 4960, amortization: 3000 } })
    expect(shown([interest, payment], (edit as { draft: ChargeDraft }).draft)).toEqual([
      ['interest', '2027-02-01', 4960, 1_497_000, false], ['payment', '2027-02-01', 7960, 1_497_000, true],
    ])
  })

  it('a separate amortisation row has its own amount', () => {
    expect(readEdit(separate, 4960, { date: '2027-02-01', amount: '3000' }))
      .toEqual({ draft: { date: '2027-02-01', interest: 4960, amortization: 3000 } })
  })

  it('leaves other charges and the totals of unchanged ones alone', () => {
    const other = { ...charge, loan_part_id: 'p2' }
    const february = { ...charge, next_date: '2027-03-01' }
    const drafts = { [chargeKey(charge)]: { date: '2027-01-29', interest: 5000, amortization: 2500 } }
    const { pendingCharges } = withDrafts([charge, other, february], [], drafts)
    expect(pendingCharges[0]).toMatchObject({ next_date: '2027-01-29', interest: 5000, gross: 7500, betalning: 7500 })
    expect(pendingCharges.slice(1)).toEqual([other, february])
  })

  it('a payment is counted from the interest already approved for the same charge', () => {
    const booked = { loan_part_id: 'p1', kind: 'interest', date: '2027-01-29', amount: 4971.5 } as Payment
    const december = { ...booked, date: '2026-12-30', amount: 4640 }
    expect(interestOf(charge, [payment], [booked, december])).toBe(4971.5)
    expect(interestOf(charge, [interest, payment], [december])).toBe(4960)
  })

  it.each([
    [interest, { date: '' }, 'date'], [interest, { date: '2027-01-04' }, 'date'], [interest, { date: '2027-02-05' }, 'date'],
    [interest, { amount: '' }, 'interest'], [interest, { amount: '0' }, 'interest'], [interest, { amount: '-5' }, 'interest'],
    [payment, { amount: '4959,99' }, 'payment'], [payment, { amount: '1504960,01' }, 'payment'],
    [separate, { amount: '0' }, 'amortization'], [separate, { amount: '1500001' }, 'amortization'], [separate, { amount: 'abc' }, 'amortization'],
  ])('refuses %#', (entry, change, error) => {
    expect(readEdit(entry, 4960, { date: '2027-02-01', amount: String(entry.amount), ...change })).toEqual({ error })
  })

  it('accepts the dates that count as the same charge', () => {
    expect(chargeDates(charge)).toEqual({ first: '2027-01-05', last: '2027-02-04' })
    expect(chargeDates({ ...charge, next_date: '2027-12-27', billing: 'fixed' })).toEqual({ first: '2027-12-01', last: '2027-12-31' })
  })
})
