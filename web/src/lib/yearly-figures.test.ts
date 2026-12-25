import { describe, it, expect } from 'vitest'
import { outdatedFigures, swedishFigures, swedishHistory, ukPlan1, ukPlan1History } from './yearly-figures'

describe('swedishFigures', () => {
  it('gives the official amounts for a known year', () => {
    expect(swedishFigures(2026)).toEqual({
      figures: { prisbasbelopp: 59_200, inkomstbasbelopp: 83_400, skiktgrans: 643_000, fastighetsavgiftCap: 10_425, grundbelopp: 322_400 },
      year: 2026,
      missing: false,
    })
    expect(swedishFigures(2027)).toEqual({
      figures: { prisbasbelopp: 59_600, inkomstbasbelopp: 86_600, skiktgrans: 660_300, fastighetsavgiftCap: 10_824, grundbelopp: 333_600 },
      year: 2027,
      missing: false,
    })
  })

  // 2999, not 2028: adding the next year's amounts must not break this test.
  it('falls back to the newest known year, and says so', () => {
    const later = swedishFigures(2999)
    expect(later.missing).toBe(true)
    expect(later.year).toBeGreaterThanOrEqual(2027)
    expect(later.year).toBeLessThan(2999)
    expect(later.figures).toEqual(swedishFigures(later.year).figures)
  })

  it('throws for a year before the first known one, and for no year at all', () => {
    expect(() => swedishFigures(2025)).toThrow('2025')
    expect(() => swedishFigures(Number.NaN)).toThrow()
  })

  // Skatteverket: grundbelopp = 4 × the inkomstbasbelopp of the year before.
  it('has a 2027 grundbelopp of four times the 2026 inkomstbasbelopp', () => {
    expect(swedishFigures(2027).figures.grundbelopp).toBe(4 * swedishFigures(2026).figures.inkomstbasbelopp)
  })
})

describe('ukPlan1', () => {
  it.each([
    // date, rate, threshold, fixed instalment
    ['2026-04-05', 3.2, 26_065, 404], // last day of the 2025-26 threshold
    ['2026-04-06', 3.2, 26_900, 428], // new threshold, same rate
    ['2026-08-31', 3.2, 26_900, 428], // last day of the 3.2% rate
    ['2026-09-01', 4.1, 26_900, 428], // new rate, same threshold
    ['2027-04-05', 4.1, 26_900, 428], // last day both are known
  ])('%s: %s%%, £%s, £%s a month', (date, ratePct, thresholdGbp, fixedMonthlyGbp) => {
    expect(ukPlan1(date)).toEqual({ ratePct, thresholdGbp, fixedMonthlyGbp, missing: false })
  })

  it('uses the latest period after the last one has ended, and says so', () => {
    const later = ukPlan1('2999-01-01')
    expect(later.missing).toBe(true)
    expect(later.ratePct).toBeGreaterThan(0)
    expect(later.thresholdGbp).toBeGreaterThanOrEqual(26_900)
  })

  it('throws before the first period of either figure', () => {
    expect(() => ukPlan1('2025-04-05')).toThrow('2025-04-05') // neither
    expect(() => ukPlan1('2025-08-31')).toThrow('2025-08-31') // a threshold, but no rate
    expect(() => ukPlan1('')).toThrow()
  })
})

describe('outdatedFigures', () => {
  const official = {
    dividendAllowance: { current: 333_600, earlier: [322_400] },
    cap: { current: 10_824, earlier: [10_425] },
  }

  it('finds a saved value that is an earlier official figure', () => {
    expect(outdatedFigures({ dividendAllowance: 322_400, cap: 10_824 }, official)).toEqual(['dividendAllowance'])
    expect(outdatedFigures({ dividendAllowance: 322_400, cap: 10_425 }, official)).toEqual(['dividendAllowance', 'cap'])
  })

  it('leaves a value the user chose alone', () => {
    expect(outdatedFigures({ dividendAllowance: 300_000, cap: 9_000 }, official)).toEqual([])
  })

  it('leaves a value that is already current alone', () => {
    expect(outdatedFigures({ dividendAllowance: 333_600, cap: 10_824 }, official)).toEqual([])
  })

  it('does not call a figure outdated when it did not change between the years', () => {
    expect(outdatedFigures({ cap: 10_824 }, { cap: { current: 10_824, earlier: [10_425, 10_824] } })).toEqual([])
  })
})

describe('swedishHistory', () => {
  it('gives the figure in use and the earlier ones with their years', () => {
    expect(swedishHistory('grundbelopp', 2027)).toEqual({
      current: { value: 333_600, year: 2027 },
      earlier: [{ value: 322_400, year: 2026 }],
    })
    expect(swedishHistory('fastighetsavgiftCap', 2026)).toEqual({ current: { value: 10_425, year: 2026 }, earlier: [] })
  })

  it('never lists the year in use as an earlier one when the asked-for year is missing', () => {
    const later = swedishHistory('grundbelopp', 2999)
    expect(later.current.year).toBe(swedishFigures(2999).year)
    expect(later.earlier.every((e) => e.year < later.current.year)).toBe(true)
  })
})

describe('ukPlan1History', () => {
  it('gives the rate in use and the earlier one with its period', () => {
    expect(ukPlan1History('ratePct', '2026-12-25')).toEqual({
      current: { value: 4.1, from: '2026-09-01', to: '2027-08-31' },
      earlier: [{ value: 3.2, from: '2025-09-01', to: '2026-08-31' }],
    })
  })

  it('follows the threshold periods, which change on another date than the rate', () => {
    expect(ukPlan1History('thresholdGbp', '2026-04-05')).toEqual({
      current: { value: 26_065, from: '2025-04-06', to: '2026-04-05' },
      earlier: [],
    })
    expect(ukPlan1History('thresholdGbp', '2026-04-06').earlier).toEqual([
      { value: 26_065, from: '2025-04-06', to: '2026-04-05' },
    ])
  })
})
