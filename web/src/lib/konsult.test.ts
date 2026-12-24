import { describe, it, expect } from 'vitest'
import { computeContracting, defaultInputs } from './konsult'

// Golden values below are hand-derived from the 2026 constants + the formula
// in konsult.ts (revenue -> salary split -> corp tax -> dividend, and
// cashSalary run through swedish-tax's grundavdrag/jobbskatteavdrag), then
// cross-checked with an independent re-implementation run outside the repo.
// A regression here produces confidently wrong kronor, so treat any diff as
// a bug in the code, not the test.
describe('computeContracting: defaults', () => {
  const r = computeContracting()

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
    expect(r.netSalary).toBeCloseTo(463_744.44192, 4)
  })

  it('totals', () => {
    expect(r.totalNetIncome).toBeCloseTo(721_664.44192, 4)
    expect(r.totalTax).toBeCloseTo(543_257.90208, 6)
    expect(r.takeHomeRate).toBeCloseTo(0.4510402762, 8)
    expect(r.effectiveTaxRate).toBeCloseTo(0.3395361888, 8)
  })
})

describe('computeContracting: edge cases', () => {
  it('zero billable hours: no revenue but salary/tax cost still runs', () => {
    const r = computeContracting({ holidayWeeks: 26, sickWeeks: 26 })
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
    const r = computeContracting({ grossSalaryMonthly: 20_000, lonevaxlingMonthly: 25_000 })
    expect(r.lonevaxling).toBe(240_000)
    expect(r.cashSalary).toBe(0)
    expect(r.employerFee).toBe(0)
    expect(r.sarskildLoneskatt).toBeCloseTo(58_224, 4) // 240 000 x 24.26 %
    expect(r.netSalary).toBe(0)
    // 1 600 000 - 240 000 - 58 224 - 60 000 other costs
    expect(r.profitBeforeTax).toBeCloseTo(1_241_776, 4)
  })

  it('dividend above the allowance is capped, excess stays retained', () => {
    const r = computeContracting({ rate: 3000 })
    expect(r.profitAfterTax).toBeCloseTo(3_078_277.656, 4)
    expect(r.dividend).toBe(322_400)
    expect(r.retainedProfit).toBeCloseTo(2_755_877.656, 4)
  })

  it('dividend below the allowance passes through profitAfterTax uncapped', () => {
    const r = computeContracting({ rate: 700 })
    expect(r.profitAfterTax).toBeCloseTo(156_357.656, 3)
    expect(r.dividend).toBeCloseTo(156_357.656, 3) // under 322,400 -> not capped
    expect(r.retainedProfit).toBeCloseTo(0, 6)
  })
})

describe('defaultInputs', () => {
  it('encodes the verified 2026 constants', () => {
    const d = defaultInputs()
    expect(d.dividendAllowance).toBe(322_400)
    expect(d.employerFeePct).toBe(31.42)
    expect(d.sarskildLoneskattPct).toBe(24.26)
  })
})
