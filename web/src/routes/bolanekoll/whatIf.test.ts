// Plan 213 — the what-if comparison (D9): "Idag" never holds the extra amount, and
// the difference is the whole monthly payment. Every expected number is worked out
// by hand in the comment beside it.
import { describe, expect, it } from 'vitest'
import { compareWhatIf, debtByMonth, debtByYear } from './whatIf'

const base = { balance: 2_726_600, blended: 3.2, rate: 3.2, amortization: 5_100, extra: 0, householdCosts: null, deduct: true }

// Today: 2 726 600 × 3,2 % / 12 = 7 270,93. + 5 100 = 12 370,93.
// Deduction 30 % = 2 181,28, so 10 189,65 after it.
const TODAY = { interest: 7_270.93, amortization: 5_100, gross: 12_370.93, deduction: 2_181.28, net: 10_189.65 }

describe('compareWhatIf', () => {
  it('nothing changed: the same twice, and no difference', () => {
    expect(compareWhatIf(base)).toEqual({
      today: TODAY, hyp: TODAY, diff: { interest: 0, amortization: 0, gross: 0, deduction: 0, net: 0 }, diffYear: 0, household: null,
    })
  })

  it('only the rate, up and down', () => {
    // 4,2 %: 9 543,10 interest, 14 643,10 with 5 100. Deduction 2 862,93 → 11 780,17.
    // Difference 9 543,10 − 7 270,93 = 2 272,17. × 12 = 27 266,04.
    const up = compareWhatIf({ ...base, rate: 4.2 })!
    expect(up.today).toEqual(TODAY)
    expect(up.hyp).toEqual({ interest: 9_543.1, amortization: 5_100, gross: 14_643.1, deduction: 2_862.93, net: 11_780.17 })
    expect(up.diff).toEqual({ interest: 2_272.17, amortization: 0, gross: 2_272.17, deduction: 681.65, net: 1_590.52 })
    expect(up.diffYear).toBe(27_266.04)
    // 2,2 %: 4 998,77 interest, 10 098,77. Deduction 1 499,63 → 8 599,14.
    const down = compareWhatIf({ ...base, rate: 2.2 })!
    expect(down.hyp).toEqual({ interest: 4_998.77, amortization: 5_100, gross: 10_098.77, deduction: 1_499.63, net: 8_599.14 })
    expect(down.diff).toEqual({ interest: -2_272.16, amortization: 0, gross: -2_272.16, deduction: -681.65, net: -1_590.51 })
  })

  it('only the extra amount: it is in "Tänk om" and in the difference, never in "Idag"', () => {
    const c = compareWhatIf({ ...base, extra: 3_000 })!
    expect(c.today).toEqual(TODAY)
    // 7 270,93 + 8 100 = 15 370,93. The deduction is on interest only, so it stays.
    expect(c.hyp).toEqual({ interest: 7_270.93, amortization: 8_100, gross: 15_370.93, deduction: 2_181.28, net: 13_189.65 })
    expect(c.diff).toEqual({ interest: 0, amortization: 3_000, gross: 3_000, deduction: 0, net: 3_000 })
    expect(c.diffYear).toBe(36_000)
  })

  it('both', () => {
    const c = compareWhatIf({ ...base, rate: 4.2, extra: 3_000 })!
    // 9 543,10 + 8 100 = 17 643,10. − 12 370,93 = 5 272,17. × 12 = 63 266,04.
    expect(c.hyp).toEqual({ interest: 9_543.1, amortization: 8_100, gross: 17_643.1, deduction: 2_862.93, net: 14_780.17 })
    expect(c.diff).toEqual({ interest: 2_272.17, amortization: 3_000, gross: 5_272.17, deduction: 681.65, net: 4_590.52 })
    expect(c.diffYear).toBe(63_266.04)
  })

  it('0 % and a saved 11 %', () => {
    expect(compareWhatIf({ ...base, rate: 0 })!.hyp).toEqual({ interest: 0, amortization: 5_100, gross: 5_100, deduction: 0, net: 5_100 })
    // 2 726 600 × 11 % / 12 = 24 993,83. + 5 100 = 30 093,83. Deduction 7 498,15.
    expect(compareWhatIf({ ...base, rate: 11 })!.hyp).toEqual({ interest: 24_993.83, amortization: 5_100, gross: 30_093.83, deduction: 7_498.15, net: 22_595.68 })
  })

  it('deduction off: none, and nothing else changes', () => {
    const c = compareWhatIf({ ...base, rate: 4.2, extra: 3_000, deduct: false })!
    expect(c.today).toEqual({ ...TODAY, deduction: 0, net: 12_370.93 })
    expect(c.hyp).toEqual({ interest: 9_543.1, amortization: 8_100, gross: 17_643.1, deduction: 0, net: 17_643.1 })
    expect(c.diff).toEqual({ interest: 2_272.17, amortization: 3_000, gross: 5_272.17, deduction: 0, net: 5_272.17 })
  })

  it('across the limit of the deduction: 30 % up to 100 000 kr and 21 % above', () => {
    // 50 000 000 at 3 %: 125 000. Deduction 30 000 + 25 000 × 21 % = 35 250 → 89 750.
    // At 2 %: 83 333,33. Deduction 30 % = 25 000 → 58 333,33.
    const c = compareWhatIf({ ...base, balance: 50_000_000, blended: 3, rate: 2, amortization: 0 })!
    expect(c.today).toEqual({ interest: 125_000, amortization: 0, gross: 125_000, deduction: 35_250, net: 89_750 })
    expect(c.hyp).toEqual({ interest: 83_333.33, amortization: 0, gross: 83_333.33, deduction: 25_000, net: 58_333.33 })
    expect(c.diff).toEqual({ interest: -41_666.67, amortization: 0, gross: -41_666.67, deduction: -10_250, net: -31_416.67 })
  })

  it('an interest-only loan, with and without extra', () => {
    expect(compareWhatIf({ ...base, amortization: 0 })!.today.gross).toBe(7_270.93)
    const c = compareWhatIf({ ...base, amortization: 0, extra: 2_000 })!
    expect([c.today.gross, c.hyp.gross, c.diff.gross]).toEqual([7_270.93, 9_270.93, 2_000])
  })

  it('the household: shared costs plus the whole difference, halved', () => {
    const c = compareWhatIf({ ...base, balance: 3_000_000, blended: 3, rate: 4, extra: 1_500, householdCosts: 40_000 })!
    // Interest 7 500 → 10 000, and 1 500 extra: + 4 000. 40 000 → 44 000. Half: 20 000 → 22 000.
    expect(c.diff.gross).toBe(4_000)
    expect(c.household).toEqual({ today: 20_000, hyp: 22_000, diff: 2_000, diffYear: 24_000 })
    expect(compareWhatIf({ ...base, householdCosts: 0 })!.household).toBeNull()
  })

  it('the household adds up on screen also when a half is half an öre', () => {
    // Shared 40 000,01 → 20 000,005. Difference 2 272,17 → 1 136,085.
    const h = compareWhatIf({ ...base, rate: 4.2, householdCosts: 40_000.01 })!.household!
    expect(Math.round((h.today + h.diff) * 100)).toBe(Math.round(h.hyp * 100))
  })

  it('an amount with more decimals than öre still adds up', () => {
    const c = compareWhatIf({ ...base, extra: 100.337 })!
    expect(c.hyp.amortization).toBe(5_200.34)
    expect(c.hyp.gross).toBe(12_471.27)
  })

  it('no debt, or no known rate today: nothing to compare', () => {
    expect(compareWhatIf({ ...base, balance: 0 })).toBeNull()
    expect(compareWhatIf({ ...base, blended: 0 })).toBeNull()
  })
})

describe('the debt over time', () => {
  const falls = (start_balance: number, ...balances: number[]) => ({
    flat: false, start_balance, months: balances.length, schedule: balances.map((balance, i) => ({ month_index: i + 1, balance })),
  })
  const flat = (start_balance: number) => ({ flat: true, start_balance, months: null, schedule: [] })

  it('month by month from today, each line until it is paid', () => {
    expect(debtByMonth(falls(300, 200, 100, 0), falls(300, 150, 0)))
      .toEqual({ months: [0, 1, 2, 3], today: [300, 200, 100, 0], hyp: [300, 150, 0, null] })
  })

  it('an interest-only loan stays where it is, for as long as the other line lasts', () => {
    expect(debtByMonth(flat(300), falls(300, 150, 0))).toEqual({ months: [0, 1, 2], today: [300, 300, 300], hyp: [300, 150, 0] })
    expect(debtByMonth(flat(300), flat(300))).toBeNull()
    expect(debtByMonth(falls(0), falls(0))).toBeNull()
  })

  it('at the end of each year', () => {
    // From October 2026: December is 2 months on, the next December 14.
    const down = falls(1_500, ...Array.from({ length: 15 }, (_, i) => 1_400 - i * 100))
    const fast = falls(1_500, ...Array.from({ length: 5 }, (_, i) => 1_200 - i * 300))
    expect(debtByYear(debtByMonth(down, fast)!, '2026-10-05')).toEqual([
      { year: 2026, today: 1_300, hyp: 900 },
      { year: 2027, today: 100, hyp: 0 },
      { year: 2028, today: 0, hyp: 0 },
    ])
    // The interest-only one is still owed after the other is paid.
    expect(debtByYear(debtByMonth(flat(1_500), fast)!, '2026-10-05')).toEqual([{ year: 2026, today: 1_500, hyp: 900 }, { year: 2027, today: 1_500, hyp: 0 }])
    // In December the first row is today's debt.
    expect(debtByYear(debtByMonth(fast, fast)!, '2026-12-10')).toEqual([{ year: 2026, today: 1_500, hyp: 1_500 }, { year: 2027, today: 0, hyp: 0 }])
  })
})
