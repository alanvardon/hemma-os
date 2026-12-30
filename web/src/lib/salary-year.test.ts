import { describe, expect, it } from 'vitest'
import { buildSubmission, type SalarySubmission } from './hushallsbudget'
import { buildMonthViews } from './loner'
import { entriesOf, monthsToChoose, nextMonthFor, salaryColumns, yearsOf, yearSum } from './salary-year'
import type { SalaryDraft } from './salary-drafts-store'

const row = (month: string, a: number, b: number, id = month, created = month + '-25T08:00:00Z'): SalarySubmission => ({
  ...buildSubmission({ month, incomesA: [{ label: 'Lön', amount: a }], incomesB: [{ label: 'Lön', amount: b }], personAName: 'Robin', personBName: 'Kim' }),
  id, created_at: created,
})
const draft = (month: string, slot: 'a' | 'b', amount: number): SalaryDraft => ({ month, slot, income_items: [{ label: 'Lön', amount }], note: null, submitted_via: 'app', updated_at: 'x' })

describe('salaryColumns', () => {
  it('makes both as high, with what moves on top of the one who gets it', () => {
    // 40 000 and 30 000: half of the difference, 5 000, moves. Each ends up with 35 000.
    const { a, b, each, piece } = salaryColumns(40_000, 30_000, { amount: 5_000, from: 'a' })
    expect([a, each]).toEqual([1, 1])
    expect(b).toBeCloseTo(30 / 35)
    expect(piece).toMatchObject({ from: 'a', bottom: b })
    expect(piece!.height).toBeCloseTo(5 / 35)
  })
  it('works the other way round too', () => {
    const { a, b, piece } = salaryColumns(30_000, 40_000, { amount: 5_000, from: 'b' })
    expect(b).toBe(1)
    expect(a).toBeCloseTo(30 / 35)
    expect(piece).toMatchObject({ from: 'b', bottom: a })
    expect(a + piece!.height).toBeCloseTo(1)
  })
  it('has nothing to move when they are even, or less than half a krona apart', () => {
    expect(salaryColumns(35_000, 35_000, { amount: 0, from: 'a' })).toEqual({ a: 1, b: 1, each: 1, piece: null })
    expect(salaryColumns(35_000.8, 35_000, { amount: 0.4, from: 'a' }).piece).toBeNull()
  })
  it('never draws below the floor or above the top', () => {
    // A tax payment larger than the salary: 40 000 and −2 000, each gets 19 000.
    const { a, b, piece } = salaryColumns(40_000, -2_000, { amount: 21_000, from: 'a' })
    expect([a, b]).toEqual([1, 0])
    expect(piece).toEqual({ from: 'a', bottom: 0, height: 1 })
    expect(salaryColumns(0, 0, { amount: 0, from: 'a' })).toEqual({ a: 0, b: 0, each: 0, piece: null })
    expect(salaryColumns(-500, -900, { amount: 200, from: 'a' })).toMatchObject({ a: 0, b: 0, each: 0 })
  })
})

describe('entriesOf', () => {
  const views = buildMonthViews([row('2026-08', 40_000, 30_000), row('2026-10', 41_000, 33_000), row('2025-12', 39_000, 30_000)], [draft('2026-11', 'b', 33_000)], '2026-12')
  it('has the year from its first month to this one, with those that nobody sent in', () => {
    expect(yearsOf(views)).toEqual(['2026', '2025'])
    expect(entriesOf(views, '2026', '2026-12').map(({ key, view }) => [key, view.status])).toEqual([
      ['2026-08', 'complete'], ['2026-09', 'empty'], ['2026-10', 'complete'], ['2026-11', 'waiting'], ['2026-12', 'empty'],
    ])
    expect(entriesOf(views, '2025', '2026-12').map((one) => one.key)).toEqual(['2025-12'])
    expect(entriesOf(views, '2024', '2026-12')).toEqual([])
  })
  it('shows each row of a month that has several, the one that counts last', () => {
    const twice = buildMonthViews([row('2026-10', 1, 1, 'old', '2026-10-01T08:00:00Z'), row('2026-10', 2, 2, 'new', '2026-10-05T08:00:00Z')], [], '2026-10')
    expect(entriesOf(twice, '2026', '2026-10').map((one) => [one.key, one.duplicate])).toEqual([['old', true], ['new', false]])
  })
})

describe('yearSum', () => {
  it('adds the finished months and sets the transfers against each other', () => {
    // A gives 5 000 and 4 000, B gives 1 500: A has given 7 500 more.
    const subs = [row('2026-08', 40_000, 30_000), row('2026-09', 41_000, 33_000), row('2026-10', 30_000, 33_000), row('2025-10', 90_000, 1)]
    expect(yearSum(subs, '2026')).toEqual({ months: 3, a: 111_000, b: 96_000, net: { from: 'a', amount: 7_500 } })
  })
  it('says who has given most when that is the second person', () => {
    expect(yearSum([row('2026-10', 30_000, 33_001)], '2026').net).toEqual({ from: 'b', amount: 1_500.5 })
  })
  it('is empty for a year without finished months', () => {
    expect(yearSum([], '2026')).toEqual({ months: 0, a: 0, b: 0, net: { from: 'a', amount: 0 } })
  })
})

describe('the month of a new salary', () => {
  it('goes from next month and back, over the turn of the year', () => {
    expect(monthsToChoose('2026-12', 2)).toEqual(['2027-01', '2026-12', '2026-11', '2026-10'])
    expect(monthsToChoose('2026-01', 1)).toEqual(['2026-02', '2026-01', '2025-12'])
    expect(monthsToChoose('2026-12')).toHaveLength(38)
  })
  it('is this month until that person has sent in, then the next', () => {
    const views = buildMonthViews([], [draft('2026-12', 'a', 1)], '2026-12')
    expect(nextMonthFor(views, 'b', '2026-12')).toBe('2026-12')
    expect(nextMonthFor(views, 'a', '2026-12')).toBe('2027-01')
    expect(nextMonthFor(buildMonthViews([row('2027-01', 1, 1)], [draft('2026-12', 'a', 1)], '2026-12'), 'a', '2026-12')).toBeNull()
  })
})
