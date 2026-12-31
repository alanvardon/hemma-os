import { describe, expect, it } from 'vitest'
import { buildSubmission, type SalarySubmission } from './hushallsbudget'
import { buildMonthViews } from './loner'
import { entriesOf, monthRow, monthsToChoose, nextMonthFor, yearsOf, yearSum } from './salary-year'
import type { SalaryDraft } from './salary-drafts-store'

const row = (month: string, a: number, b: number, id = month, created = month + '-25T08:00:00Z'): SalarySubmission => ({
  ...buildSubmission({ month, incomesA: [{ label: 'Lön', amount: a }], incomesB: [{ label: 'Lön', amount: b }], personAName: 'Robin', personBName: 'Kim' }),
  id, created_at: created,
})
const draft = (month: string, slot: 'a' | 'b', amount: number): SalaryDraft => ({ month, slot, income_items: [{ label: 'Lön', amount }], note: null, submitted_via: 'app', updated_at: 'x' })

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

describe('monthRow', () => {
  const keys = (...args: Parameters<typeof monthRow>) => monthRow(...args).map((one) => one.key)
  it('has every month from the first one to this one, over the turn of the year', () => {
    const views = buildMonthViews([row('2025-11', 39_000, 30_000), row('2026-01', 41_000, 33_000)], [draft('2026-02', 'b', 33_000)], '2026-03')
    expect(monthRow(views, '2026-03', null).map(({ key, view }) => [key, view.status])).toEqual([
      ['2025-11', 'complete'], ['2025-12', 'empty'], ['2026-01', 'complete'], ['2026-02', 'waiting'], ['2026-03', 'empty'],
    ])
  })
  it('goes on to the month a salary can be sent in for next, and to later ones with something in them', () => {
    expect(keys(buildMonthViews([], [draft('2026-12', 'a', 1)], '2026-12'), '2026-12', '2027-01')).toEqual(['2026-12', '2027-01'])
    expect(keys(buildMonthViews([], [draft('2027-01', 'a', 1)], '2026-12'), '2026-12', null)).toEqual(['2026-12', '2027-01'])
  })
  it('is only this month before anything is sent in', () => {
    expect(keys(buildMonthViews([], [], '2026-12'), '2026-12', '2026-12')).toEqual(['2026-12'])
  })
  it('has each row of a month that was sent in twice', () => {
    const twice = buildMonthViews([row('2026-10', 1, 1, 'old', '2026-10-01T08:00:00Z'), row('2026-10', 2, 2, 'new', '2026-10-05T08:00:00Z')], [], '2026-10')
    expect(keys(twice, '2026-10', null)).toEqual(['old', 'new'])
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
