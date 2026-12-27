import { describe, expect, it } from 'vitest'
import type { ExpectedCharge, LoanPart, RatePeriod } from '../../lib/mortgage'
import { lapsedRateEnd, nextCharge, rateEndNotices } from './comingUp'

const TODAY = '2026-12-10'
const part = (id: string, start_balance = 1_000_000): LoanPart => ({
  id, created_at: '2024-01-01', label: id, loan_number: '', start_balance, start_date: '2024-01-01', archived: false,
})
const period = (loan_part_id: string, start_date: string, end_date: string | null, rate: number | null = 3): RatePeriod => ({
  id: loan_part_id + start_date, created_at: '2024-01-01', loan_part_id, start_date, end_date, rate, rate_type: 'bunden',
})

describe('rateEndNotices', () => {
  it.each([
    ['2026-12-10', 0], // the last day is today
    ['2027-02-07', 59],
    ['2027-02-08', 60],
  ])('a rate that ends %s is %i days away', (end, days) => {
    expect(rateEndNotices([part('p1')], [period('p1', '2024-01-01', end)], [], TODAY)).toEqual([
      { endDate: end, daysLeft: days, parts: [part('p1')], balance: 1_000_000, rates: [3] },
    ])
  })

  it('waits when 61 days are left', () => {
    expect(rateEndNotices([part('p1')], [period('p1', '2024-01-01', '2027-02-09')], [], TODAY)).toEqual([])
  })

  it('says nothing when the next rate is entered, has no end, or has already ended', () => {
    expect(rateEndNotices([part('p1')], [period('p1', '2024-01-01', '2027-01-01'), period('p1', '2027-01-02', null)], [], TODAY)).toEqual([])
    expect(rateEndNotices([part('p1')], [period('p1', '2024-01-01', null)], [], TODAY)).toEqual([])
    expect(rateEndNotices([part('p1')], [period('p1', '2024-01-01', '2026-12-09')], [], TODAY)).toEqual([])
  })

  it('puts parts with the same date together, the earliest date first', () => {
    const notices = rateEndNotices([part('p1'), part('p2', 500_000), part('p3', 250_000)], [
      period('p1', '2024-01-01', '2027-02-01', 3), period('p2', '2024-01-01', '2027-01-01', 2.5), period('p3', '2024-01-01', '2027-01-01', 2.5),
    ], [], TODAY)
    expect(notices.map(n => [n.endDate, n.parts.map(p => p.id), n.balance, n.rates])).toEqual([
      ['2027-01-01', ['p2', 'p3'], 750_000, [2.5]],
      ['2027-02-01', ['p1'], 1_000_000, [3]],
    ])
  })
})

describe('lapsedRateEnd', () => {
  it('is the latest end before today', () => {
    expect(lapsedRateEnd('p1', [period('p1', '2024-01-01', '2025-01-01'), period('p1', '2025-01-02', '2026-12-09')], TODAY)).toBe('2026-12-09')
  })
  it('is nothing when a period covers today, or none has ended', () => {
    expect(lapsedRateEnd('p1', [period('p1', '2024-01-01', '2026-12-10')], TODAY)).toBeNull()
    expect(lapsedRateEnd('p1', [period('p1', '2024-01-01', '2025-01-01'), period('p1', '2025-01-02', null)], TODAY)).toBeNull()
    expect(lapsedRateEnd('p1', [period('p1', '2027-01-01', null)], TODAY)).toBeNull()
    expect(lapsedRateEnd('p1', [], TODAY)).toBeNull()
  })
})

describe('nextCharge', () => {
  const charge = (loan_part_id: string, next_date: string, interest: number, amortization: number) =>
    ({ loan_part_id, next_date, interest, amortization, gross: interest + amortization }) as ExpectedCharge

  it('takes only the parts charged in the first month', () => {
    const december = charge('p1', '2026-12-31', 5_000, 3_000), january = charge('p2', '2027-01-31', 2_000, 1_000)
    const entries = [{ charge: december, kind: 'interest' }, { charge: january, kind: 'interest' }]
    expect(nextCharge([january, december], entries, TODAY)).toEqual({
      month: '2026-12', due: true, charges: [december], entries: [entries[0]], gross: 8_000, interest: 5_000, amortisation: 3_000,
    })
  })
  it('is not due before its month has begun', () => {
    expect(nextCharge([charge('p1', '2027-01-31', 5_000, 0)], [], TODAY)?.due).toBe(false)
    expect(nextCharge([charge('p1', '2026-11-30', 5_000, 0)], [], TODAY)?.due).toBe(true)
  })
  it('is nothing without a charge', () => {
    expect(nextCharge([], [], TODAY)).toBeNull()
  })
})
