import { describe, expect, it } from 'vitest'
import type { Payment } from '../../lib/mortgage'
import { ledgerYears, sumLedger } from './ledger'

let n = 0
function row(kind: Payment['kind'], amount: number, date = '2026-11-30', extra: Partial<Payment> = {}): Payment {
  n++
  return {
    id: 'r' + n, created_at: '2026-01-01', loan_part_id: 'p1', date, kind, description: '', amount,
    balance_after: null, paid_by: 'joint', source: 'manual', is_insats: false, ...extra,
  }
}

describe('sumLedger', () => {
  it('never adds the interest to the bank’s Betalning, which already includes it', () => {
    // Betalning 4 134 with ränta 2 434: 4 134 left the account, 1 700 of it amortisation.
    expect(sumLedger([row('payment', 4134), row('interest', 2434)]))
      .toEqual({ total: 4134, interest: 2434, amortisation: 1700, down: 0 })
  })

  it('adds interest and amortisation when they are separate rows', () => {
    expect(sumLedger([row('interest', 2434), row('amortization', 1700)]))
      .toEqual({ total: 4134, interest: 2434, amortisation: 1700, down: 0 })
  })

  it('works per part, so one part with Betalning and one with separate rows add up', () => {
    // p1: 4 134 (2 434 + 1 700). p2: 2 513 + 1 700 = 4 213. Together 8 347; interest 4 947; amortisation 3 400.
    expect(sumLedger([
      row('payment', 4134), row('interest', 2434),
      row('interest', 2513, '2026-11-30', { loan_part_id: 'p2' }), row('amortization', 1700, '2026-11-30', { loan_part_id: 'p2' }),
    ])).toEqual({ total: 8347, interest: 4947, amortisation: 3400, down: 0 })
  })

  it('counts an extra amortisation on top of the month’s Betalning', () => {
    // 4 134 to the bank as usual and 20 000 extra.
    expect(sumLedger([row('payment', 4134), row('interest', 2434), row('amortization', 20_000, '2026-11-12', { is_insats: true })]))
      .toEqual({ total: 24_134, interest: 2434, amortisation: 21_700, down: 0 })
  })

  it('keeps a down payment out of the amortisation', () => {
    expect(sumLedger([
      row('down_payment', 500_000, '2024-01-15', { loan_part_id: null, is_insats: true, paid_by: 'a' }),
      row('down_payment', 500_000, '2024-01-15', { loan_part_id: null, is_insats: true, paid_by: 'b' }),
      row('interest', 2434, '2024-01-31'), row('amortization', 1700, '2024-01-31'),
    ])).toEqual({ total: 1_004_134, interest: 2434, amortisation: 1700, down: 1_000_000 })
  })

  it('counts approved forecast rows as any other row', () => {
    const predicted = { source: 'predicted' }
    expect(sumLedger([row('interest', 2434, '2026-12-31', predicted), row('payment', 4134, '2026-12-31', predicted)]))
      .toEqual({ total: 4134, interest: 2434, amortisation: 1700, down: 0 })
  })

  it('says nothing about the split when a Betalning has no interest row', () => {
    expect(sumLedger([row('payment', 6000)])).toEqual({ total: 6000, interest: null, amortisation: null, down: 0 })
  })

  it('leaves the whole split open when one of the months can’t be split', () => {
    // October has the pair; November only the debit. 4 134 + 4 130 still left the account.
    expect(sumLedger([row('payment', 4134, '2026-10-30'), row('interest', 2434, '2026-10-30'), row('payment', 4130)]))
      .toEqual({ total: 8264, interest: null, amortisation: null, down: 0 })
  })

  it('does not turn interest above the debit into a negative amortisation', () => {
    expect(sumLedger([row('payment', 2000), row('interest', 2434)]))
      .toEqual({ total: 2000, interest: 2434, amortisation: null, down: 0 })
  })

  it('a recorded month without interest counts as 0, not as missing', () => {
    expect(sumLedger([row('payment', 1700), row('interest', 0)]))
      .toEqual({ total: 1700, interest: 0, amortisation: 1700, down: 0 })
  })

  it('gives no total for rows without a date when they mix Betalning and interest', () => {
    expect(sumLedger([row('payment', 4134, ''), row('interest', 2434, '')]))
      .toEqual({ total: null, interest: 2434, amortisation: null, down: 0 })
  })

  it('sums rows without a date that can’t overlap', () => {
    expect(sumLedger([row('interest', 2434, ''), row('amortization', 1700, '')]))
      .toEqual({ total: 4134, interest: 2434, amortisation: 1700, down: 0 })
  })

  it('gives no total for a mix of rows without a loan part', () => {
    const loose = { loan_part_id: null }
    expect(sumLedger([row('payment', 4134, '2026-11-30', loose), row('interest', 2434, '2026-11-30', loose)]).total).toBeNull()
  })

  it('gives no total when a fee may be in the debit, or a row can be anything', () => {
    expect(sumLedger([row('payment', 4134), row('interest', 2434), row('fee', 50)]))
      .toEqual({ total: null, interest: 2434, amortisation: 1700, down: 0 })
    expect(sumLedger([row('interest', 2434), row('other', 50)]).total).toBeNull()
    expect(sumLedger([row('interest', 2434), row('fee', 50)]).total).toBe(2484)
  })

  it('leaves out a loan that was paid out, and adds öre without drift', () => {
    expect(sumLedger([row('loan', 1_000_000), row('interest', 0.1), row('amortization', 0.2)]).total).toBe(0.3)
  })
})

describe('ledgerYears', () => {
  it('groups by year and month, newest first, with undated rows last', () => {
    const years = ledgerYears([
      row('interest', 1, '2025-12-30'), row('interest', 2, ''), row('interest', 3, '2026-02-27'), row('interest', 4, '2026-11-30'),
    ])
    expect(years.map(y => [y.year, y.months.map(m => m.key)])).toEqual([
      ['2026', ['2026-11', '2026-02']], ['2025', ['2025-12']], ['', ['']],
    ])
  })

  it('keeps the order of rows within a month', () => {
    const a = row('interest', 1, '2026-11-02'), b = row('interest', 2, '2026-11-30')
    expect(ledgerYears([a, b])[0].months[0].rows).toEqual([a, b])
  })

  it('sums a year from its months', () => {
    // 2026: Oct 4 134 (2 434 + 1 700), Nov 4 130 (2 430 + 1 700).
    const [year] = ledgerYears([
      row('payment', 4134, '2026-10-30'), row('interest', 2434, '2026-10-30'), row('payment', 4130), row('interest', 2430),
    ])
    expect(year.sum).toEqual({ total: 8264, interest: 4864, amortisation: 3400, down: 0 })
    expect(year.months.map(m => m.sum.total)).toEqual([4130, 4134])
  })
})
