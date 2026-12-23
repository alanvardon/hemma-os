import { describe, it, expect } from 'vitest'
import {
  lagfart,
  pantbrevCost,
  ranteavdrag,
  fastighetsavgiftCap,
  equityPct,
  requiredAmortRate,
  derive,
  DEFAULT_INPUTS,
  DEFAULT_CONSTANTS,
  mortgageComparisonDeltas,
  mortgageComparisonLeg,
  outdatedRules,
  withCurrentRules,
  type Constants,
  type Inputs,
} from './calc'

// The statutory values in force until 31 March 2026, written out here so they do
// not follow the code: 85 % loan cap → 100 − 85 = 15 % deposit, and +1 % when the
// loan is above 4.5 × gross income. Saved scenarios still carry these.
const RULES_BEFORE_APRIL_2026: Constants = {
  ...DEFAULT_CONSTANTS,
  minDownPaymentPct: 15,
  amort: { ...DEFAULT_CONSTANTS.amort, incomeMultiple: 4.5, incomeSurchargePct: 1 },
}

// Fictional purchase at the new loan cap, with a loan above 4.5 × income:
// loan 6 500 000 − 650 000 = 5 850 000; LTV 5 850 000 / 6 500 000 = 90 %;
// 4.5 × 1 200 000 = 5 400 000 < 5 850 000.
const HIGH_LOAN_PURCHASE: Inputs = {
  ...DEFAULT_INPUTS,
  newPrice: 6_500_000,
  deposit: 650_000,
  grossAnnualIncome: 1_200_000,
}

// ── Ported from the vanilla calc.test.js ────────────────────────────
describe('pure functions', () => {
  it('lagfart: 2 000 000 kr property', () => expect(lagfart(2_000_000)).toBe(30_000))
  it('lagfart: zero property price', () => expect(lagfart(0)).toBe(0))
  it('pantbrevCost: loan exceeds existing pantbrev', () =>
    expect(pantbrevCost(1_500_000, 1_000_000)).toBe(10_000))
  it('pantbrevCost: loan within existing pantbrev', () =>
    expect(pantbrevCost(800_000, 1_000_000)).toBe(0))
  it('ranteavdrag: below threshold (80 000)', () => expect(ranteavdrag(80_000)).toBe(24_000))
  it('ranteavdrag: at threshold (100 000)', () => expect(ranteavdrag(100_000)).toBe(30_000))
  it('ranteavdrag: above threshold (150 000)', () => expect(ranteavdrag(150_000)).toBe(40_500))
  it('equityPct: standard case', () => expect(equityPct(1_500_000, 2_000_000)).toBe(75))
  it('equityPct: zero price returns 0', () => expect(equityPct(0, 0)).toBe(0))
  it('fastighetsavgiftCap: above cap (10 425, income year 2026)', () => expect(fastighetsavgiftCap(12_000)).toBe(10_425))
  it('fastighetsavgiftCap: below cap', () => expect(fastighetsavgiftCap(6_000)).toBe(6_000))
})

describe('mortgage-only comparison contract', () => {
  it('GOLDEN: all legs share monthly interest, gross, relief and effective definitions', () => {
    const current = mortgageComparisonLeg(2_400_000, 3.75, 4_000)
    const bankA = mortgageComparisonLeg(3_000_000, 3.5, 5_000)
    const bankB = mortgageComparisonLeg(3_000_000, 3.9, 5_000)

    expect(current).toEqual({ balance: 2_400_000, rate: 3.75, interest: 7_500, amortization: 4_000, gross: 11_500, relief: 2_250, effective: 9_250 })
    expect(bankA).toEqual({ balance: 3_000_000, rate: 3.5, interest: 8_750, amortization: 5_000, gross: 13_750, relief: 2_587.5, effective: 11_162.5 })
    expect(bankB).toEqual({ balance: 3_000_000, rate: 3.9, interest: 9_750, amortization: 5_000, gross: 14_750, relief: 2_797.5, effective: 11_952.5 })

    expect(mortgageComparisonDeltas(current, bankA, bankB)).toEqual({
      currentVsA: { amount: -2_250, cheaper: 'current' },
      currentVsB: { amount: -3_250, cheaper: 'current' },
      aVsB: { amount: -1_000, cheaper: 'a' },
    })
  })

  it('uses the configured annual relief brackets and keeps rounding boundaries deterministic', () => {
    const cfg = { thresholdKr: 1_000, lowPct: 30, highPct: 20 }
    const leg = mortgageComparisonLeg(100_005, 3.333, 123.456, cfg)
    expect(leg).toMatchObject({ balance: 100_005, rate: 3.333, amortization: 123.456 })
    expect(leg.interest).toBeCloseTo(277.7638875, 8)
    expect(leg.gross).toBeCloseTo(401.2198875, 8)
    expect(leg.relief).toBeCloseTo(63.88611083, 8)
    expect(leg.effective).toBeCloseTo(337.33377667, 8)
    // Formatting rounds only at the display boundary; domain precision remains.
    expect(Math.round(leg.interest)).toBe(278)
    expect(Math.round(leg.effective)).toBe(337)
  })

  it('proposed property tax and drift affect full totals but never mortgage-only figures', () => {
    const base = derive({ ...DEFAULT_INPUTS, propertyTax: 0, driftkostnad: 0 })
    const withPropertyCosts = derive({ ...DEFAULT_INPUTS, propertyTax: 12_000, driftkostnad: 4_000 })

    expect(withPropertyCosts.bankA.mortgage).toEqual(base.bankA.mortgage)
    expect(withPropertyCosts.bankB.mortgage).toEqual(base.bankB.mortgage)
    expect(withPropertyCosts.bankA.total - base.bankA.total).toBe(5_000)
    expect(withPropertyCosts.bankB.total - base.bankB.total).toBe(5_000)
  })
})

// ── requiredAmortRate (amorteringskrav) ─────────────────────────────
describe('requiredAmortRate', () => {
  it('above 70% LTV → 2%', () => expect(requiredAmortRate(85, 5_000_000, 0)).toBe(2))
  it('50–70% LTV → 1%', () => expect(requiredAmortRate(60, 5_000_000, 0)).toBe(1))
  it('below 50% LTV → 0%', () => expect(requiredAmortRate(40, 5_000_000, 0)).toBe(0))
  // Loan 5 000 000 is above 4.5 × 1 000 000 = 4 500 000 in both tests below.
  it('no income surcharge on today’s rules, even above 4.5× gross income', () =>
    // 85 % is above 70 % → 2; the surcharge was abolished on 1 April 2026 → 2 + 0
    expect(requiredAmortRate(85, 5_000_000, 1_000_000)).toBe(2))
  it('+1% surcharge above 4.5× gross income when the scenario keeps the old rules', () =>
    // 85 % is above 70 % → 2; loan above 4.5 × income → 2 + 1
    expect(requiredAmortRate(85, 5_000_000, 1_000_000, RULES_BEFORE_APRIL_2026)).toBe(3))
  it('no surcharge when income is unknown (0), on either set of rules', () => {
    expect(requiredAmortRate(85, 5_000_000, 0)).toBe(2)
    expect(requiredAmortRate(85, 5_000_000, 0, RULES_BEFORE_APRIL_2026)).toBe(2)
  })

  // 7 §: "överstiger 50 men inte 70 procent" → 1 %, "överstiger 70 procent" → 2 %.
  // Exactly 50 and exactly 70 therefore belong to the lower band.
  it.each([
    [50, 0],
    [50.01, 1],
    [70, 1],
    [70.01, 2],
    [90, 2],
  ])('LTV %f % requires %i %', (ltv, required) =>
    expect(requiredAmortRate(ltv, 5_000_000, 1_000_000)).toBe(required))

  // The same boundaries in whole kronor on a 6 500 000 kr home:
  // 50 % = 3 250 000 and 70 % = 4 550 000. One krona more is above the limit.
  it.each([
    [3_250_000, 0],
    [3_250_001, 1],
    [4_550_000, 1],
    [4_550_001, 2],
  ])('a loan of %i kr on a 6 500 000 kr home requires %i %', (loan, required) => {
    const f = derive({ ...HIGH_LOAN_PURCHASE, deposit: 6_500_000 - loan })
    expect(f.loanAmount).toBe(loan)
    expect(f.requiredAmortRate).toBe(required)
  })
})

// ── Lag (2026:226), in force 1 April 2026 ───────────────────────────
describe('rules since 1 April 2026', () => {
  it('defaults: 90 % loan cap for a purchase and no income surcharge', () => {
    expect(DEFAULT_CONSTANTS.minDownPaymentPct).toBe(10) // 4 §: 100 − 90
    expect(DEFAULT_CONSTANTS.amort).toEqual({
      highLtvPct: 70, highLtvRatePct: 2, // 7 §: above 70 % → 2 %
      midLtvPct: 50, midLtvRatePct: 1, // 7 §: above 50 % up to 70 % → 1 %
      incomeMultiple: 4.5, incomeSurchargePct: 0, // no income rule in the law
    })
  })

  it('GOLDEN: 6 500 000 kr home, 650 000 kr deposit, income 1 200 000 kr → 2 %', () => {
    const f = derive(HIGH_LOAN_PURCHASE)
    expect(f.loanAmount).toBe(5_850_000) // 6 500 000 − 650 000
    expect(f.requiredAmortRate).toBe(2) // 90 % LTV is above 70 %, nothing added
    // Same purchase on the old rules: 5 850 000 > 4.5 × 1 200 000 → 2 + 1
    expect(derive(HIGH_LOAN_PURCHASE, RULES_BEFORE_APRIL_2026).requiredAmortRate).toBe(3)
  })

  it('that example is exactly at the 90 % cap, so not above it', () => {
    const f = derive(HIGH_LOAN_PURCHASE)
    expect(f.ltv).toBe(90) // 5 850 000 / 6 500 000
    expect(f.depositPct).toBe(10) // 650 000 / 6 500 000
    expect(f.ltv > 100 - DEFAULT_CONSTANTS.minDownPaymentPct).toBe(false) // 90 > 90
    expect(f.equityShare < DEFAULT_CONSTANTS.minDownPaymentPct).toBe(false) // 10 < 10
    // One krona less deposit is above the cap.
    const over = derive({ ...HIGH_LOAN_PURCHASE, deposit: 649_999 })
    expect(over.ltv > 100 - DEFAULT_CONSTANTS.minDownPaymentPct).toBe(true)
  })
})

describe('outdatedRules', () => {
  it('reports both rules for a scenario saved before April 2026', () =>
    expect(outdatedRules(RULES_BEFORE_APRIL_2026)).toEqual(['minDownPayment', 'incomeSurcharge']))
  it('reports only the deposit when only the deposit is old', () =>
    expect(outdatedRules({ ...DEFAULT_CONSTANTS, minDownPaymentPct: 15 })).toEqual(['minDownPayment']))
  it('reports only the surcharge when only the surcharge is old', () =>
    expect(outdatedRules({ ...RULES_BEFORE_APRIL_2026, minDownPaymentPct: 10 })).toEqual(['incomeSurcharge']))
  it('leaves the user’s own surcharge alone (1 % above 5 × income)', () =>
    expect(outdatedRules({
      ...DEFAULT_CONSTANTS,
      amort: { ...DEFAULT_CONSTANTS.amort, incomeMultiple: 5, incomeSurchargePct: 1 },
    })).toEqual([]))
  it('reports nothing for today’s defaults', () =>
    expect(outdatedRules(DEFAULT_CONSTANTS)).toEqual([]))
})

describe('withCurrentRules', () => {
  // Every value here that is not an old statutory one is the user's own.
  const customised = (): Constants => ({
    fastighetsavgiftCap: 9_999,
    minDownPaymentPct: 15,
    lagfartPct: 2.5,
    pantbrevPct: 3,
    ranteavdrag: { thresholdKr: 120_000, lowPct: 28, highPct: 19 },
    amort: { highLtvPct: 75, midLtvPct: 55, highLtvRatePct: 2.5, midLtvRatePct: 1.5, incomeMultiple: 4.5, incomeSurchargePct: 1 },
  })

  it('replaces the two outdated values and keeps everything the user changed', () =>
    expect(withCurrentRules(customised())).toEqual({
      fastighetsavgiftCap: 9_999,
      minDownPaymentPct: 10, // was 15
      lagfartPct: 2.5,
      pantbrevPct: 3,
      ranteavdrag: { thresholdKr: 120_000, lowPct: 28, highPct: 19 },
      amort: { highLtvPct: 75, midLtvPct: 55, highLtvRatePct: 2.5, midLtvRatePct: 1.5, incomeMultiple: 4.5, incomeSurchargePct: 0 }, // was 1
    }))

  it('updates the deposit but keeps the user’s own surcharge (1 % above 5 × income)', () => {
    const own: Constants = { ...customised(), amort: { ...customised().amort, incomeMultiple: 5 } }
    const updated = withCurrentRules(own)
    expect(updated.minDownPaymentPct).toBe(10)
    expect(updated.amort).toEqual(own.amort)
  })

  it('updates the surcharge but keeps the user’s own deposit', () => {
    const updated = withCurrentRules({ ...customised(), minDownPaymentPct: 20 })
    expect(updated.minDownPaymentPct).toBe(20)
    expect(updated.amort.incomeSurchargePct).toBe(0)
  })

  it('turns the old statutory set into today’s defaults, with nothing left outdated', () => {
    expect(withCurrentRules(RULES_BEFORE_APRIL_2026)).toEqual(DEFAULT_CONSTANTS)
    expect(outdatedRules(withCurrentRules(RULES_BEFORE_APRIL_2026))).toEqual([])
  })

  it('is idempotent', () => {
    const once = withCurrentRules(customised())
    expect(withCurrentRules(once)).toEqual(once)
    expect(withCurrentRules(DEFAULT_CONSTANTS)).toEqual(DEFAULT_CONSTANTS)
  })

  it('does not mutate its argument, nested objects included', () => {
    const arg = customised()
    Object.freeze(arg.ranteavdrag)
    Object.freeze(arg.amort)
    Object.freeze(arg)
    withCurrentRules(arg)
    expect(arg).toEqual(customised())
  })

  it.each([
    ['outdated', customised],
    ['already current', () => structuredClone(DEFAULT_CONSTANTS)],
  ])('changing the result never changes the argument or the defaults (%s)', (_name, make) => {
    const arg = make()
    const defaultsBefore = structuredClone(DEFAULT_CONSTANTS)
    const result = withCurrentRules(arg)
    result.lagfartPct = 99
    result.ranteavdrag.lowPct = 99
    result.amort.highLtvPct = 99
    expect(arg).toEqual(make())
    expect(DEFAULT_CONSTANTS).toEqual(defaultsBefore)
  })

  it('GOLDEN: updating the rules never changes the monthly cost', () => {
    const updated = withCurrentRules(RULES_BEFORE_APRIL_2026)
    const before = derive(HIGH_LOAN_PURCHASE, RULES_BEFORE_APRIL_2026)
    const after = derive(HIGH_LOAN_PURCHASE, updated)
    expect(after.totalMonthly).toBe(before.totalMonthly)
    // Interest 5 850 000 × 3.5 % / 12 = 17 062.50; the user's own 2 % amortisation
    // 5 850 000 × 2 % / 12 = 9 750; fee 9 725 / 12 = 810.4167; running costs 3 000.
    // Sum 30 622.9167.
    expect(after.totalMonthly).toBeCloseTo(30_622.9167, 4)
    // The rules did change, so the equality above proves something: 2 + 1 → 2.
    expect([before.requiredAmortRate, after.requiredAmortRate]).toEqual([3, 2])
  })
})

// ── derive() honours custom constants ───────────────────────────────
describe('derive with custom constants', () => {
  it('lagfart + pantbrev scale with the rates', () => {
    const f = derive(DEFAULT_INPUTS, { ...DEFAULT_CONSTANTS, lagfartPct: 2, pantbrevPct: 3 })
    expect(Math.round(f.lagfart)).toBe(Math.round(DEFAULT_INPUTS.newPrice * 0.02))
    expect(Math.round(f.pantbrevCost)).toBe(Math.round(Math.max(0, f.loanAmount - DEFAULT_INPUTS.existingPantbrev) * 0.03))
  })
  it('exposes the statutory required amort rate', () => {
    // default LTV is 5.85M/6.5M = 90% (>70%) with no income → 2%
    expect(derive(DEFAULT_INPUTS).requiredAmortRate).toBe(2)
  })
})

// ── derive() — replaces the old summarize() tests ───────────────────
describe('derive', () => {
  it('standard scenario core figures', () => {
    const f = derive(DEFAULT_INPUTS)
    expect(f.loanAmount).toBe(5_850_000)
    expect(f.totalTakeaway).toBe(2_500_000)
    expect(f.netProceeds).toBe(2_360_000)
    expect(f.totalUpfront).toBe(650_000 + 97_500 + 77_000)
    expect(f.cashBalance).toBe(2_360_000 - 824_500)
    const expectedMonthly =
      (5_850_000 * 0.035) / 12 + (5_850_000 * 0.02) / 12 + 9_725 / 12 + 3_000
    expect(f.bankA.total).toBeCloseTo(expectedMonthly, 6)
  })

  it('all-zero money inputs yield zeros', () => {
    const f = derive({
      ...DEFAULT_INPUTS,
      salePrice: 0,
      currentMortgage: 0,
      agentCost: 0,
      movingCost: 0,
      newPrice: 0,
      deposit: 0,
      existingPantbrev: 0,
      propertyTax: 0,
      driftkostnad: 0,
      interestRateA: 0,
      interestRateB: 0,
    })
    expect(f.loanAmount).toBe(0)
    expect(f.totalMonthly).toBe(0)
    expect(f.cashBalance).toBe(0)
  })

  it('ränteavdrag toggle only changes the affordability figure', () => {
    const off = derive({ ...DEFAULT_INPUTS, ranteavdrag: false })
    const on = derive({ ...DEFAULT_INPUTS, ranteavdrag: true })
    expect(on.totalMonthly).toBe(off.totalMonthly) // monthly cost unchanged
    expect(on.reqSalaryMonthly).toBeLessThan(off.reqSalaryMonthly) // relief lowers it
  })
})

// ── GOLDEN regression ───────────────────────────────────────────────
// Exact figures shown for the default inputs, captured from the live vanilla
// app on 2026-06-23. If derive() ever drifts from the legacy recalc() math,
// these fail — the numerical half of the "pixel-match today" guarantee.
describe('golden figures — default inputs match the live vanilla app', () => {
  const f = derive(DEFAULT_INPUTS)
  const r = (n: number) => Math.round(n)

  it('net from sale 2 360 000', () => expect(r(f.netProceeds)).toBe(2_360_000))
  it('loan amount 5 850 000', () => expect(r(f.loanAmount)).toBe(5_850_000))
  it('lagfart 97 500', () => expect(r(f.lagfart)).toBe(97_500))
  it('new pantbrev cost 77 000', () => expect(r(f.pantbrevCost)).toBe(77_000))
  it('total upfront 824 500', () => expect(r(f.totalUpfront)).toBe(824_500))
  it('cash surplus +1 535 500', () => expect(r(f.cashBalance)).toBe(1_535_500))
  it('bank A monthly 30 623', () => expect(r(f.bankA.total)).toBe(30_623))
  it('bank B monthly 32 573', () => expect(r(f.bankB.total)).toBe(32_573))
  it('bank A cheaper by 1 950/mo', () => expect(r(Math.abs(f.bankDiff))).toBe(1_950))
  it('ränteavdrag 4 333/mo', () => expect(r(f.relief / 12)).toBe(4_333))
  it('back from Skatteverket 51 998/yr', () => expect(r(f.relief)).toBe(51_998))
  it('effective monthly 26 290', () => expect(r(f.effectiveMonthly)).toBe(26_290))
  it('required gross salary 102 076/mo', () => expect(r(f.reqSalaryMonthly)).toBe(102_076))
  it('equity at 5y 1 235 000', () => expect(r(f.equity.y5)).toBe(1_235_000))
  it('equity at 10y 1 820 000', () => expect(r(f.equity.y10)).toBe(1_820_000))
  it('equity at 20y 2 990 000', () => expect(r(f.equity.y20)).toBe(2_990_000))
})
