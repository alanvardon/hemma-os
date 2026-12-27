import { describe, expect, it } from 'vitest'
import { rateEnds } from '../../lib/deadlines'
import type { LoanPart, RatePeriod } from '../../lib/mortgage'
import { rateTimeline, undecidedRateEnd } from './rateTimeline'

const TODAY = '2026-12-27'
const part = (id: string): LoanPart => ({
  id, created_at: '2024-01-01', label: id, loan_number: '', start_balance: 1_000_000, start_date: '2024-01-15', archived: false,
})
let n = 0
const period = (partId: string, start_date: string, end_date: string | null, rate: number | null = 3, rate_type: 'rörlig' | 'bunden' = 'bunden'): RatePeriod =>
  ({ id: 'r' + ++n, created_at: '2024-01-01', loan_part_id: partId, start_date, end_date, rate: rate as number, rate_type })
const one = (...periods: RatePeriod[]) => {
  const line = rateTimeline([part('p1')], periods, TODAY)
  return { line, p: line.parts[0] }
}

describe('rateTimeline', () => {
  it('places dates in proportion to the days between them', () => {
    // From 2025-12-27 (365 days before today) to 2027-12-27 (365 after). The
    // open-ended period that starts today reaches one year on: 365.25 days.
    const { line, p } = one(period('p1', '2025-12-27', '2026-12-26'), period('p1', '2026-12-27', null))
    expect(line.today).toBeCloseTo(365 / 730.25 * 100, 6)
    expect(p.bars.map(b => [b.left, b.width].map(v => Math.round(v * 100) / 100))).toEqual([[0, 49.98], [49.98, 50.02]])
    expect(p.bars.map(b => b.status)).toEqual(['past', 'current'])
    expect(p.open).toBeNull()
  })

  it('draws a variable rate without an end date to the edge', () => {
    const { p } = one(period('p1', '2024-01-15', null, 3.1, 'rörlig'))
    expect(p.bars).toHaveLength(1)
    expect(p.bars[0].left + p.bars[0].width).toBeCloseTo(100)
    expect(p.open).toBeNull()
  })

  it('leaves at least 27 % for a new rate where the last one ends', () => {
    const { p } = one(period('p1', '2024-01-15', '2027-02-15'))
    expect(p.open!.width).toBeGreaterThanOrEqual(27 - 1e-9)
    expect(p.open!.left).toBeCloseTo(p.bars[0].left + p.bars[0].width)
  })

  it('starts the open piece where a rate has ended', () => {
    const { line, p } = one(period('p1', '2024-01-15', '2026-10-31'))
    expect(p.bars[0].status).toBe('past')
    expect(p.open!.left).toBeLessThan(line.today)
    expect(p.open!.width).toBeGreaterThanOrEqual(27 - 1e-9)
  })

  it('leaves the whole line open for a part without a rate', () => {
    expect(one().p).toMatchObject({ bars: [], open: { left: 0, width: 100 }, upcoming: [], overlaps: false })
    // A period without a rate isn't one: effectiveRatePeriod says the same.
    expect(one(period('p1', '2024-01-15', null, null)).p.bars).toEqual([])
  })

  it('puts overlapping periods in lanes and says that they overlap', () => {
    const { p } = one(period('p1', '2024-01-15', '2027-03-31'), period('p1', '2026-06-01', null), period('p1', '2027-06-01', null))
    expect(p.bars.map(b => b.lane)).toEqual([0, 1, 0])
    expect(p).toMatchObject({ overlaps: true, lanes: 2 })
  })

  it('names the days of a coming gap', () => {
    const { p } = one(period('p1', '2024-01-15', '2027-02-15'), period('p1', '2027-03-01', '2028-02-29'))
    expect(p.gaps).toEqual([{ from: '2027-02-16', to: '2027-02-28' }])
    expect(p.overlaps).toBe(false)
  })

  it('keeps the gap that today is in, and leaves out one that is over', () => {
    expect(one(period('p1', '2024-01-15', '2026-11-30'), period('p1', '2027-02-01', null)).p.gaps)
      .toEqual([{ from: '2026-12-01', to: '2027-01-31' }])
    expect(one(period('p1', '2024-01-15', '2025-11-30'), period('p1', '2026-02-01', null)).p.gaps).toEqual([])
  })

  it('lists several coming periods in date order', () => {
    const later = period('p1', '2028-02-16', null), next = period('p1', '2027-02-16', '2028-02-15')
    const { p } = one(later, period('p1', '2024-01-15', '2027-02-15'), next)
    expect(p.upcoming).toEqual([next, later])
    expect(p.bars.map(b => b.status)).toEqual(['current', 'upcoming', 'upcoming'])
  })

  it('puts parts that began years apart on one scale, cut three years back', () => {
    const old = part('old'), young = part('young')
    const line = rateTimeline([old, young], [period('old', '2012-05-01', null), period('young', '2026-06-27', null)], TODAY)
    expect(line.parts[0].bars[0]).toMatchObject({ left: 0 })
    expect(line.parts[1].bars[0].left).toBeGreaterThan(50)
    // The line starts 2023-12-28: 2024 would be written over the edge, 2027 over today.
    expect(line.years.map(y => y.year)).toEqual([2025, 2026])
  })

  it('cuts a rate that is fixed far ahead, without room for a new one', () => {
    const { p } = one(period('p1', '2026-01-01', '2036-01-01'))
    expect(p.bars[0].left + p.bars[0].width).toBeCloseTo(100)
    expect(p.open).toBeNull()
  })

  it('keeps room for a new rate also when the last one ends years ahead', () => {
    expect(one(period('p1', '2026-01-01', '2032-06-01')).p.open!.width).toBeCloseTo(27)
  })

  it('skips dates that can’t be drawn', () => {
    const { p } = one(period('p1', '', null), period('p1', '2027-01-01', '2026-01-01'), period('p1', '2026-01-01', 'snart'))
    expect(p.bars).toEqual([])
    expect(rateTimeline([part('p1')], [], '').parts).toEqual([])
  })

  it('keeps everything between 0 and 100 %', () => {
    const line = rateTimeline([part('a'), part('b')], [
      period('a', '1999-01-01', '2001-01-01'), period('a', '2026-12-28', '2050-01-01'), period('b', '2040-01-01', null),
    ], TODAY)
    for (const p of line.parts) for (const bar of p.bars) {
      expect(bar.left).toBeGreaterThanOrEqual(0)
      expect(bar.left + bar.width).toBeLessThanOrEqual(100 + 1e-9)
    }
  })
})

describe('undecidedRateEnd', () => {
  const cases: [string, RatePeriod[], string | null][] = [
    ['ends with nothing after', [period('p1', '2024-01-15', '2027-02-15')], '2027-02-15'],
    ['next rate starts the day after', [period('p1', '2024-01-15', '2027-02-15'), period('p1', '2027-02-16', null)], null],
    ['next rate starts later', [period('p1', '2024-01-15', '2027-02-15'), period('p1', '2027-03-01', null)], '2027-02-15'],
    ['no end date', [period('p1', '2024-01-15', null)], null],
    ['no rate today', [period('p1', '2024-01-15', '2026-11-30')], null],
  ]
  it.each(cases)('%s: the same answer as Huskalendern', (_name, periods, expected) => {
    const p = { ...part('p1'), mortgage_id: 'm1' }
    const mortgages = [{ id: 'm1', created_at: '2024-01-01', bank_id: null, label: '', start_date: '2024-01-15', archived: false, end_date: null }]
    expect(undecidedRateEnd(p, periods, TODAY)).toBe(expected)
    expect(rateEnds({ mortgages, parts: [p], periods, payments: [] }, TODAY).map(e => e.endDate)).toEqual(expected ? [expected] : [])
  })
})
