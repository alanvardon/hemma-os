import { describe, it, expect, vi } from 'vitest'
import { computeContracting, defaultInputs } from './konsult'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

// Without the fees that differ by where one lives: those have tests of their own.
const NO_FEES = { burialPct: 0, churchPct: 0 }
const FIGURES_2026 = { ...swedishFigures(2026).figures, ...NO_FEES }
const FIGURES_2027 = { ...swedishFigures(2027).figures, ...NO_FEES }

// Golden values below are hand-derived from the 2026 constants + the formula
// in konsult.ts (revenue -> salary split -> corp tax -> dividend, and
// cashSalary run through swedish-tax's grundavdrag/jobbskatteavdrag), then
// cross-checked with an independent re-implementation run outside the repo.
// A regression here produces confidently wrong kronor, so treat any diff as
// a bug in the code, not the test.
describe('computeContracting: defaults', () => {
  const r = computeContracting({}, FIGURES_2026)

  it('billable time and revenue', () => {
    // 52 - 6 holiday - 6 sick = 40 billable weeks * 40h * 1000kr
    expect(r.billableWeeks).toBe(40)
    expect(r.billableHours).toBe(1600)
    expect(r.revenue).toBe(1_600_000)
  })

  it('salary split (gross 660,000, lönevaxling 60,000)', () => {
    expect(r.grossSalary).toBe(660_000)
    expect(r.lonevaxling).toBe(60_000)
    expect(r.cashSalary).toBe(600_000)
    expect(r.employerFee).toBeCloseTo(188_520, 4)
    expect(r.sarskildLoneskatt).toBeCloseTo(14_556, 4)
  })

  it('corporate tax and dividend, capped at the 322,400 allowance', () => {
    expect(r.profitBeforeTax).toBeCloseTo(676_924, 4)
    expect(r.corporateTax).toBeCloseTo(139_446.344, 6)
    expect(r.profitAfterTax).toBeCloseTo(537_477.656, 6)
    expect(r.dividend).toBe(322_400) // profitAfterTax exceeds the allowance
    expect(r.dividendTax).toBe(64_480)
    expect(r.netDividend).toBe(257_920)
    expect(r.retainedProfit).toBeCloseTo(215_077.656, 6)
  })

  it('personal income tax on cash salary (600,000 -> flat grundavdrag zone)', () => {
    expect(r.grundavdrag).toBe(17_400) // income > 7.88*PBB -> flat 0.293*PBB
    expect(r.taxableIncome).toBe(582_600)
    expect(r.municipalTax).toBeCloseTo(188_645.88, 4)
    expect(r.stateTax).toBe(0) // taxableIncome stays under the 643,000 skiktgräns
    expect(r.workTaxCredit).toBeCloseTo(52_390.32192, 4)
    expect(r.publicServiceFee).toBeCloseTo(1_184.28, 6) // 1 % of 1.42 × 83 400
    expect(r.incomeTaxCredit).toBe(1_500) // more than 240 000 taxable
    expect(r.netSalary).toBeCloseTo(464_060.16192, 4) // 600 000 − 188 645.88 − 1 184.28 + 52 390.32192 + 1 500
  })

  it('totals', () => {
    expect(r.totalNetIncome).toBeCloseTo(721_980.16192, 4)
    expect(r.totalTax).toBeCloseTo(542_942.18208, 6)
    expect(r.takeHomeRate).toBeCloseTo(0.4512376012, 8)
    expect(r.effectiveTaxRate).toBeCloseTo(0.3393388638, 8)
  })
})

describe('computeContracting: edge cases', () => {
  it('zero billable hours: no revenue but salary/tax cost still runs', () => {
    const r = computeContracting({ holidayWeeks: 26, sickWeeks: 26 }, FIGURES_2026)
    expect(r.billableWeeks).toBe(0)
    expect(r.revenue).toBe(0)
    expect(r.profitBeforeTax).toBeCloseTo(-923_076, 4)
    expect(r.corporateTax).toBe(0) // Math.max(0, ...) floors negative profit
    expect(r.dividend).toBe(0)
    expect(r.takeHomeRate).toBe(0) // guarded: revenue is 0
    expect(r.effectiveTaxRate).toBe(0)
  })

  it('lönevaxling above the salary counts as the whole salary, never more', () => {
    // 20 000 x 12 = 240 000 salary; 25 000 x 12 = 300 000 asked for -> 240 000
    const r = computeContracting({ grossSalaryMonthly: 20_000, lonevaxlingMonthly: 25_000 }, FIGURES_2026)
    expect(r.lonevaxling).toBe(240_000)
    expect(r.cashSalary).toBe(0)
    expect(r.employerFee).toBe(0)
    expect(r.sarskildLoneskatt).toBeCloseTo(58_224, 4) // 240 000 x 24.26 %
    expect(r.netSalary).toBe(0)
    // 1 600 000 - 240 000 - 58 224 - 60 000 other costs
    expect(r.profitBeforeTax).toBeCloseTo(1_241_776, 4)
  })

  it('dividend above the allowance is capped, excess stays retained', () => {
    const r = computeContracting({ rate: 3000 }, FIGURES_2026)
    expect(r.profitAfterTax).toBeCloseTo(3_078_277.656, 4)
    expect(r.dividend).toBe(322_400)
    expect(r.retainedProfit).toBeCloseTo(2_755_877.656, 4)
  })

  it('dividend below the allowance passes through profitAfterTax uncapped', () => {
    const r = computeContracting({ rate: 700 }, FIGURES_2026)
    expect(r.profitAfterTax).toBeCloseTo(156_357.656, 3)
    expect(r.dividend).toBeCloseTo(156_357.656, 3) // under 322,400 -> not capped
    expect(r.retainedProfit).toBeCloseTo(0, 6)
  })
})

// Worked out by hand from the 2027 figures: prisbasbelopp 59 600, skiktgräns 660 300.
//   Grundavdrag above 7.88 × 59 600 = 469 648 kr: 0.293 × 59 600 = 17 462.80,
//   rounded up to 17 500. So taxable income is exactly 660 300 at a cash salary of
//   660 300 + 17 500 = 677 800.
//   Jobbskatteavdrag above 8.08 × 59 600 = 481 568 kr does not depend on the
//   salary: (3.027 × 59 600 − 17 500) × 32.38 % = 162 909.20 ×
//   0.3238 = 52 749.99896.
//   Skattereduktion för förvärvsinkomst less public service-avgift: 1 500 − 1 % of
//   1.42 × 86 600 = 1 500 − 1 229.72 = 270.28.
describe('computeContracting: 2027, around the skiktgräns', () => {
  const at = (grossSalaryMonthly: number, figures = FIGURES_2027) =>
    computeContracting({ grossSalaryMonthly, lonevaxlingMonthly: 0 }, figures)

  it('4 kr below: no state tax', () => {
    const r = at(56_483) // × 12 = 677 796
    expect(r.grundavdrag).toBe(17_500)
    expect(r.taxableIncome).toBe(660_296)
    expect(r.municipalTax).toBeCloseTo(213_803.8448, 6) // 660 296 × 0.3238
    expect(r.stateTax).toBe(0)
    expect(r.workTaxCredit).toBeCloseTo(52_749.99896, 6)
    expect(r.netSalary).toBeCloseTo(517_012.43416, 6) // 677 796 − 213 803.8448 + 52 749.99896 + 270.28
  })

  it('exactly at it: still no state tax', () => {
    const r = at(677_800 / 12)
    expect(r.taxableIncome).toBe(660_300)
    expect(r.municipalTax).toBeCloseTo(213_805.14, 6) // 660 300 × 0.3238
    expect(r.stateTax).toBe(0)
    expect(r.netSalary).toBeCloseTo(517_015.13896, 6) // 677 800 − 213 805.14 + 52 749.99896 + 270.28
  })

  it('8 kr above: 20% state tax on those 8 kr', () => {
    const r = at(56_484) // × 12 = 677 808
    expect(r.taxableIncome).toBe(660_308)
    expect(r.municipalTax).toBeCloseTo(213_807.7304, 6) // 660 308 × 0.3238
    expect(r.stateTax).toBeCloseTo(1.6, 6) // 8 × 0.20
    expect(r.netSalary).toBeCloseTo(517_018.94856, 6) // 677 808 − 213 807.7304 − 1.60 + 52 749.99896 + 270.28
  })

  it('the same salary still pays state tax with the 2026 figures', () => {
    // 677 808 − 17 400 = 660 408; (660 408 − 643 000) × 0.20 = 3 481.60
    expect(at(56_484, FIGURES_2026).stateTax).toBeCloseTo(3_481.6, 6)
  })
})

describe('computeContracting: the burial fee and the church fee', () => {
  const without = computeContracting({}, FIGURES_2026)
  const r = computeContracting({}, { ...FIGURES_2026, burialPct: 0.292, churchPct: 0.86 })
  it('are taken from the taxable salary, and lower nothing else', () => {
    expect(r.burialFee).toBeCloseTo(1_701.192, 6) // 582 600 × 0.292 %
    expect(r.churchFee).toBeCloseTo(5_010.36, 6) // 582 600 × 0.86 %
    expect(without.netSalary - r.netSalary).toBeCloseTo(6_711.552, 6)
    expect(r.totalTax - without.totalTax).toBeCloseTo(6_711.552, 6)
    expect(r.netDividend).toBe(without.netDividend)
  })
  it('are part of the tax, so that the invoices still add up', () => {
    expect(r.totalNetIncome + r.totalTax + r.lonevaxling + r.otherCost + r.retainedProfit).toBeCloseTo(r.revenue, 6)
  })
})

describe('computeContracting: a high salary', () => {
  it('90 000 kr a month in 2026 keeps the whole jobbskatteavdrag', () => {
    const r = computeContracting({ grossSalaryMonthly: 90_000, lonevaxlingMonthly: 0 }, FIGURES_2026)
    expect(r.taxableIncome).toBe(1_062_600) // 1 080 000 − 17 400
    expect(r.municipalTax).toBeCloseTo(344_069.88, 6) // 1 062 600 × 0.3238
    expect(r.stateTax).toBeCloseTo(83_920, 6) // (1 062 600 − 643 000) × 0.20
    expect(r.workTaxCredit).toBeCloseTo(52_390.32192, 6) // (3.027 × 59 200 − 17 400) × 0.3238
    expect(r.netSalary).toBeCloseTo(704_716.16192, 6) // … + 1 500 − 1 184.28
  })
})

describe('computeContracting: defaults with the 2027 figures', () => {
  const r = computeContracting({}, FIGURES_2027)

  it('caps the dividend at the 333,600 allowance', () => {
    expect(r.profitAfterTax).toBeCloseTo(537_477.656, 6) // company side: no yearly figure in it
    expect(r.dividend).toBe(333_600)
    expect(r.netDividend).toBe(266_880) // 333 600 × 0.80
    expect(r.retainedProfit).toBeCloseTo(203_877.656, 6)
  })

  it('taxes the 600,000 cash salary', () => {
    expect(r.taxableIncome).toBe(582_500) // 600 000 − 17 500
    expect(r.municipalTax).toBeCloseTo(188_613.5, 6)
    expect(r.netSalary).toBeCloseTo(464_406.77896, 6) // 600 000 − 188 613.50 + 52 749.99896 + 270.28
    expect(r.totalNetIncome).toBeCloseTo(731_286.77896, 6)
  })

  it('keeps an allowance the user has saved', () => {
    expect(computeContracting({ dividendAllowance: 322_400 }, FIGURES_2027).dividend).toBe(322_400)
  })
})

describe('defaultInputs', () => {
  it('encodes the verified 2026 constants', () => {
    const d = defaultInputs(FIGURES_2026)
    expect(d.dividendAllowance).toBe(322_400)
    expect(d.employerFeePct).toBe(31.42)
    expect(d.sarskildLoneskattPct).toBe(24.26)
  })

  it('takes the dividend allowance of the given year', () => {
    expect(defaultInputs(FIGURES_2027)).toEqual({ ...defaultInputs(FIGURES_2026), dividendAllowance: 333_600 })
  })
})
