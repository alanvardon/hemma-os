import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payment, Valuation } from '../../lib/mortgage'
import { roundsCleanly } from './explain'
import { bridgeStart, interestDeductionIn, interestIn } from './growth'

const TODAY = '2026-12-10'
const paid = (date: string, amount: number, kind: Payment['kind'] = 'interest'): Payment => ({
  id: date + kind, created_at: '2024-01-01', loan_part_id: 'p1', date, kind, description: '', amount, balance_after: null,
  paid_by: 'joint', source: 'manual', is_insats: false,
})
const value = (date: string): Valuation => ({ id: date, created_at: '2024-01-01', date, value: 4_000_000, note: '', is_purchase: false })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(TODAY + 'T10:00:00') }) })
afterEach(() => { vi.useRealTimers() })

describe('interestIn', () => {
  // 100 without a date, 200 in 2025-06, 400 in 2026-02, 800 in 2026-12, 1 600 after today.
  const rows = [paid('', 100), paid('2025-06-30', 200), paid('2026-02-28', 400), paid('2026-12-01', 800), paid('2026-12-31', 1_600), paid('2026-11-30', 9_000, 'payment')]
  it('counts this year, up to today', () => { expect(interestIn('ytd', rows, TODAY)).toBe(1_200) })
  it('counts every interest row for all time', () => { expect(interestIn('all', rows, TODAY)).toBe(3_100) })
})

describe('interestDeductionIn', () => {
  const rows = [
    paid('2024-06-30', 70_000), paid('2024-12-31', 50_000), paid('2025-06-30', 90_000), paid('2025-12-31', 5_000),
    paid('2026-06-30', 60_000), paid('2026-11-30', 9_000, 'payment'),
  ]
  it('counts the 100 000 kr limit for each calendar year', () => {
    // 2024: 120 000 → 30 000 + 21 % of 20 000 = 34 200. 2025: 95 000 → 28 500. 2026: 60 000 → 18 000.
    // All years as one, 275 000, would give only 66 750.
    expect(interestDeductionIn('all', rows, TODAY)).toBe(80_700)
  })
  it('counts this year alone', () => { expect(interestDeductionIn('ytd', rows, TODAY)).toBe(18_000) })
  it('splits twelve months at the turn of the year', () => {
    // From 2025-12-10: 80 000 → 24 000 and 60 000 → 18 000. As one, 140 000 would give 38 400.
    const months = [paid('2025-12-31', 80_000), paid('2026-06-30', 60_000), paid('2025-12-01', 40_000)]
    expect(interestDeductionIn('12m', months, TODAY)).toBe(42_000)
  })
  it('changes at the limit: 100 000 kr is all at 30 %, the next krona at 21 %', () => {
    expect(interestDeductionIn('ytd', [paid('2026-06-30', 100_000)], TODAY)).toBe(30_000)
    expect(interestDeductionIn('ytd', [paid('2026-06-30', 100_001)], TODAY)).toBe(30_000.21)
  })
  it('counts rows without a date together, and is 0 without interest', () => {
    // 120 000 without a date → 34 200, and 10 000 in 2026 → 3 000.
    expect(interestDeductionIn('all', [paid('', 120_000), paid('2026-01-31', 10_000)], TODAY)).toBe(37_200)
    expect(interestDeductionIn('all', [], TODAY)).toBe(0)
  })
})

describe('bridgeStart', () => {
  it('starts at the first row for all time, and today when there is none', () => {
    expect(bridgeStart('all', [paid('2025-06-30', 1)], [value('2024-03-01'), value('2026-01-01')], TODAY)).toBe('2024-03-01')
    expect(bridgeStart('all', [paid('', 1)], [], TODAY)).toBe(TODAY)
  })
})

describe('roundsCleanly', () => {
  it('is true when the rounded rows give the rounded total', () => {
    expect(roundsCleanly([4_400_000, -2_961_000], 1_439_000)).toBe(true)
    expect(roundsCleanly([100.4, 200.4], 300.8)).toBe(false) // 100 + 200, but 301
    expect(roundsCleanly([100.4, 200.7], 301.1)).toBe(true) // 100 + 201 = 301
  })
})
