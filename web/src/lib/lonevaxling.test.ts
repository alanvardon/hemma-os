import { describe, it, expect, vi } from 'vitest'
import {
  computeLonevaxling,
  defaultInputs,
  pensionCeilingYr,
  sgiCeilingYr,
  DEFAULT_UPLIFT,
} from './lonevaxling'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

// Without the fees that differ by where one lives: those have tests of their own.
const NO_FEES = { burialPct: 0, churchPct: 0 }
const FIGURES_2026 = { ...swedishFigures(2026).figures, ...NO_FEES }
const FIGURES_2027 = { ...swedishFigures(2027).figures, ...NO_FEES }

// Golden values are hand-derived from the 2026 IBB/PBB constants + the
// formula in lonevaxling.ts (gross/after-sacrifice net via swedish-tax's
// grundavdrag/jobbskatteavdrag), cross-checked with an independent
// re-implementation run outside the repo.
describe('constants', () => {
  it('pension and SGI ceilings, default uplift', () => {
    expect(pensionCeilingYr(FIGURES_2026)).toBeCloseTo(673_038, 6) // 8.07 * 83,400 IBB
    expect(sgiCeilingYr(FIGURES_2026)).toBeCloseTo(592_000, 6) // 10 * 59,200 PBB
    expect(DEFAULT_UPLIFT).toBeCloseTo(5.762111701271544, 10)
  })

  it('2027 ceilings', () => {
    expect(pensionCeilingYr(FIGURES_2027)).toBeCloseTo(698_862, 6) // 8.07 * 86,600 IBB
    expect(sgiCeilingYr(FIGURES_2027)).toBeCloseTo(596_000, 6) // 10 * 59,600 PBB
  })
})

describe('computeLonevaxling: defaults (eligible, above pension ceiling)', () => {
  const r = computeLonevaxling({}, FIGURES_2026)

  it('sacrifice and cash-after', () => {
    expect(r.grossSalary).toBe(720_000)
    expect(r.sacrifice).toBe(36_000)
    expect(r.cashAfter).toBe(684_000)
  })

  it('tax saved now, marginal rate', () => {
    expect(r.netGivenUp).toBeCloseTo(17_143.2, 2)
    expect(r.taxSavedNow).toBeCloseTo(18_856.8, 2)
    expect(r.marginalRateNow).toBeCloseTo(0.5238, 4)
  })

  it('pension side: uplift, withdrawal tax, leverage', () => {
    expect(r.premiumToPension).toBeCloseTo(38_073.6, 2)
    expect(r.upliftAmount).toBeCloseTo(2_073.6, 2)
    expect(r.netPensionValue).toBeCloseTo(25_890.048, 2)
    expect(r.netBenefit).toBeCloseTo(8_746.848, 2)
    expect(r.leverage).toBeCloseTo(1.510222595548089, 8)
  })

  it('eligibility flags: all clear', () => {
    expect(r.eligible).toBe(true)
    expect(r.ceilingMonthly).toBeCloseTo(56_086.5, 4)
    expect(r.sgiCeilingMonthly).toBeCloseTo(49_333.333333, 4)
    expect(r.maxSafeSacrifice).toBeCloseTo(3_913.5, 4)
    expect(r.flags).toEqual({
      notEligible: false,
      overSacrificed: false,
      belowSgi: false,
      belowBrytpunkt: false,
      withdrawalNotBelowMarginal: false,
    })
  })
})

describe('computeLonevaxling: edge cases', () => {
  it('gross below the pension ceiling -> not eligible, sacrifice not recommended', () => {
    const r = computeLonevaxling({ grossSalaryMonthly: 40_000, sacrificeMonthly: 3_000 }, FIGURES_2026)
    expect(r.eligible).toBe(false)
    expect(r.maxSafeSacrifice).toBe(0)
    expect(r.suggestedSacrifice).toBe(0)
    expect(r.flags.notEligible).toBe(true)
    expect(r.flags.belowSgi).toBe(true)
    expect(r.flags.belowBrytpunkt).toBe(true)
    expect(r.netBenefit).toBeCloseTo(-1_242.661991333538, 6) // sacrificing here is a net loss
  })

  it('zero sacrifice: everything collapses to zero, no divide-by-zero', () => {
    const r = computeLonevaxling({ sacrificeMonthly: 0 }, FIGURES_2026)
    expect(r.sacrifice).toBe(0)
    expect(r.netGivenUp).toBe(0)
    expect(r.marginalRateNow).toBe(0)
    expect(r.leverage).toBe(0)
    expect(r.netBenefit).toBe(0)
    expect(r.flags.overSacrificed).toBe(false)
    expect(r.flags.belowSgi).toBe(false)
  })

  it('over-sacrificing past the pension ceiling trips overSacrificed', () => {
    const r = computeLonevaxling({ grossSalaryMonthly: 60_000, sacrificeMonthly: 10_000 }, FIGURES_2026)
    expect(r.cashAfter).toBe(600_000) // 600,000/12 = 50,000/mo < 56,086.5 ceiling
    expect(r.flags.overSacrificed).toBe(true)
    expect(r.flags.belowBrytpunkt).toBe(true)
    expect(r.maxSafeSacrifice).toBeCloseTo(3_913.5, 4)
  })
})

// Worked out by hand from the 2027 figures: prisbasbelopp 59 600, skiktgräns 660 300.
//   Taxable income is 660 300 at a salary of 660 300 + 17 500 (grundavdrag) =
//   677 800 a year, 56 483.33 a month: the brytpunkt.
//   Before the sacrifice, 60 000 a month: 720 000 − 17 500 = 702 500 taxable, so
//   the state tax is (702 500 − 660 300) × 0.20 = 8 440.
//   Grundavdrag and jobbskatteavdrag are the same before and after (both salaries
//   are above 481 568), so the take-home given up is
//   sacrifice × (1 − 0.3238) − the state tax that goes away.
describe('computeLonevaxling: 2027, salary after the sacrifice around the skiktgräns', () => {
  const sacrifice = (sacrificeMonthly: number, figures = FIGURES_2027) =>
    computeLonevaxling({ grossSalaryMonthly: 60_000, sacrificeMonthly }, figures)

  it('4 kr below: all state tax is gone, and the last 4 kr save municipal tax only', () => {
    const r = sacrifice(3_517) // × 12 = 42 204, leaves 677 796
    expect(r.cashAfter).toBe(677_796)
    expect(r.brytpunktMonthly).toBeCloseTo(56_483.333333, 6)
    expect(r.netGivenUp).toBeCloseTo(20_098.3448, 6) // 42 204 × 0.6762 − 8 440
    expect(r.taxSavedNow).toBeCloseTo(22_105.6552, 6)
    expect(r.marginalRateNow).toBeCloseTo(0.5237810445, 9) // 22 105.6552 / 42 204
    expect(r.flags.belowBrytpunkt).toBe(true)
  })

  it('exactly at it: all state tax is gone', () => {
    const r = sacrifice(42_200 / 12) // leaves 677 800
    expect(r.cashAfter).toBe(677_800)
    expect(r.netGivenUp).toBeCloseTo(20_095.64, 6) // 42 200 × 0.6762 − 8 440
    expect(r.marginalRateNow).toBeCloseTo(0.5238, 9) // 32.38 % + 20 %
    expect(r.flags.belowBrytpunkt).toBe(false)
  })

  it('8 kr above: 1.60 of state tax is left', () => {
    const r = sacrifice(3_516) // × 12 = 42 192, leaves 677 808
    expect(r.cashAfter).toBe(677_808)
    expect(r.netGivenUp).toBeCloseTo(20_091.8304, 6) // 42 192 × 0.6762 − (8 440 − 1.60)
    expect(r.marginalRateNow).toBeCloseTo(0.5238, 9)
    expect(r.flags.belowBrytpunkt).toBe(false)
  })

  it('with the 2026 figures the same sacrifice is above the skiktgräns', () => {
    // 677 796 − 17 400 = 660 396 taxable, above 643 000: every krona saves 52.38 %
    const r = sacrifice(3_517, FIGURES_2026)
    expect(r.netGivenUp).toBeCloseTo(20_097.5448, 6) // 42 204 × 0.4762
    expect(r.flags.belowBrytpunkt).toBe(false)
  })
})

describe('computeLonevaxling: the burial fee and the church fee', () => {
  it('are saved now too, on what is swapped', () => {
    const r = computeLonevaxling({ grossSalaryMonthly: 90_000, sacrificeMonthly: 3_500 }, { ...FIGURES_2026, burialPct: 0.292, churchPct: 0.86 })
    expect(r.netGivenUp).toBeCloseTo(19_516.56, 6) // 42 000 × (1 − 0.3238 − 0.20 − 0.00292 − 0.0086)
    expect(r.marginalRateNow).toBeCloseTo(0.53532, 9)
  })
})

describe('computeLonevaxling: a high salary', () => {
  it('the sacrifice does not change the jobbskatteavdrag', () => {
    const r = computeLonevaxling({ grossSalaryMonthly: 90_000, sacrificeMonthly: 3_500 }, FIGURES_2026)
    expect(r.netGivenUp).toBeCloseTo(20_000.4, 6) // 42 000 × (1 − 0.3238 − 0.20)
    expect(r.marginalRateNow).toBeCloseTo(0.5238, 9)
  })
})

describe('computeLonevaxling: defaults with the 2027 figures', () => {
  // The pension ceiling rises past the example's 57 000 kr after the sacrifice:
  // 8.07 × 86 600 / 12 = 58 238.50, so only 60 000 − 58 238.50 = 1 761.50 is safe.
  it('the example sacrifice of 3 000 is too large', () => {
    const r = computeLonevaxling({}, FIGURES_2027)
    expect(r.ceilingMonthly).toBeCloseTo(58_238.5, 6)
    expect(r.sgiCeilingMonthly).toBeCloseTo(49_666.666667, 6) // 596 000 / 12
    expect(r.eligible).toBe(true)
    expect(r.maxSafeSacrifice).toBeCloseTo(1_761.5, 6)
    expect(r.flags.overSacrificed).toBe(true)
    // Both salaries are above the skiktgräns, as in 2026: 36 000 × (1 − 0.5238)
    expect(r.netGivenUp).toBeCloseTo(17_143.2, 6)
  })
})

describe('defaultInputs', () => {
  it('encodes the verified 2026 defaults', () => {
    const d = defaultInputs()
    expect(d.upliftPct).toBe(5.76)
    expect(d.withdrawalTaxPct).toBe(32)
  })
})

describe('the suggested amount', () => {
  const at = (sacrificeMonthly: number) => computeLonevaxling({ ...defaultInputs(), sacrificeMonthly }, FIGURES_2026)
  it('is whole kronor, rounded down: the next krona would be too much', () => {
    // 60 000 − 56 086,50 = 3 913,50. Rounded up it warned about the amount it had suggested.
    expect(at(0).suggestedSacrifice).toBe(3_913)
    expect(at(3_913).flags.overSacrificed).toBe(false)
    expect(at(3_914).flags.overSacrificed).toBe(true)
  })
})
