import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payment, Valuation } from '../../lib/mortgage'
import { roundsCleanly } from './explain'
import { bridgeStart, interestIn } from './growth'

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
