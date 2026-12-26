// Pure house-purchase math — ported from the vanilla calc.js + the recalc()
// body in app.js, now typed. `derive(inputs)` is the single source of truth:
// it returns every figure the UI renders, so React components stay dumb.
import type { SwedishFigures } from './yearly-figures'

// ── Tunable statutory constants ─────────────────────────────────────
// These change with Swedish law (yearly indexing, reforms), so they're editable
// per scenario (with a global default) rather than hardcoded. Rates are stored
// as percentages so the settings UI is a direct number input.
export interface Constants {
  fastighetsavgiftCap: number // kr/yr — småhus cap (indexed to inkomstbasbeloppet)
  minDownPaymentPct: number // % — minimum kontantinsats (→ max LTV 100 − this)
  lagfartPct: number // % of purchase price — stamp duty
  pantbrevPct: number // % of the new mortgage-deed amount
  ranteavdrag: { thresholdKr: number; lowPct: number; highPct: number }
  amort: {
    highLtvPct: number // LTV above this → highLtvRatePct
    midLtvPct: number // LTV above this → midLtvRatePct
    highLtvRatePct: number
    midLtvRatePct: number
    incomeMultiple: number // loan above this × gross income → +incomeSurchargePct
    incomeSurchargePct: number
  }
}

// Values for 2026. Fastighetsavgift småhus cap = 10 425 kr for income year 2026
// (10 074 kr for 2025); lagfart 1.5%, pantbrev 2%; ränteavdrag 30% up to
// 100 000 kr then 21%. (verified 2026-06-27)
// Loan cap and amortisation: lag (2026:226) om begränsning av bostadskrediter, in
// force 1 April 2026. 4 §: at most 90% LTV when a home loan is granted, so a
// deposit of at least 10%. 7 §: at least 2% a year above 70% LTV, at least 1%
// above 50% up to and including 70%. The +1% above 4.5× gross income was abolished
// for new loans the same day (fi.se 2026-03-19), so the surcharge defaults to 0;
// the fields stay because saved scenarios carry them. (riksdagen.se, SFS 2026:226,
// consolidated up to SFS 2026:1028, checked 2026-12-22)
// The cap here is the 2026 one and stays: old saved settings without a cap get it
// (parseConstants). `constantsFor` gives the cap of another year.
export const DEFAULT_CONSTANTS: Constants = {
  fastighetsavgiftCap: 10_425,
  minDownPaymentPct: 10,
  lagfartPct: 1.5,
  pantbrevPct: 2,
  ranteavdrag: { thresholdKr: 100_000, lowPct: 30, highPct: 21 },
  amort: { highLtvPct: 70, midLtvPct: 50, highLtvRatePct: 2, midLtvRatePct: 1, incomeMultiple: 4.5, incomeSurchargePct: 0 },
}

/** The default settings with that income year's fastighetsavgift cap, as a new object. */
export function constantsFor(figures: SwedishFigures): Constants {
  return {
    ...DEFAULT_CONSTANTS,
    fastighetsavgiftCap: figures.fastighetsavgiftCap,
    ranteavdrag: { ...DEFAULT_CONSTANTS.ranteavdrag },
    amort: { ...DEFAULT_CONSTANTS.amort },
  }
}

/** Statutory values that lag (2026:226) replaced on 1 April 2026. */
const BEFORE_APRIL_2026 = { minDownPaymentPct: 15, incomeMultiple: 4.5, incomeSurchargePct: 1 } as const

export type OutdatedRule = 'minDownPayment' | 'incomeSurcharge'

/**
 * Which settings still hold exactly the old statutory value. Detection is by
 * value, so someone who deliberately wants a 15% deposit is told it is outdated
 * until they pick another number. Accepted: remembering a dismissal would change
 * the persisted shape for a rare case.
 */
export function outdatedRules(c: Constants): OutdatedRule[] {
  const out: OutdatedRule[] = []
  if (c.minDownPaymentPct === BEFORE_APRIL_2026.minDownPaymentPct) out.push('minDownPayment')
  if (
    c.amort.incomeSurchargePct === BEFORE_APRIL_2026.incomeSurchargePct &&
    c.amort.incomeMultiple === BEFORE_APRIL_2026.incomeMultiple
  ) out.push('incomeSurcharge')
  return out
}

/** Replace only the outdated values, in a new object. Everything the user changed stays. */
export function withCurrentRules(c: Constants): Constants {
  const old = outdatedRules(c)
  return {
    ...c,
    minDownPaymentPct: old.includes('minDownPayment') ? DEFAULT_CONSTANTS.minDownPaymentPct : c.minDownPaymentPct,
    ranteavdrag: { ...c.ranteavdrag },
    amort: {
      ...c.amort,
      incomeSurchargePct: old.includes('incomeSurcharge') ? DEFAULT_CONSTANTS.amort.incomeSurchargePct : c.amort.incomeSurchargePct,
    },
  }
}

/**
 * The LTV limits these settings imply: above `high` the higher amortisation
 * requirement applies, above `max` the loan is over the cap.
 */
export function ltvLimits(c: Constants): { high: number; max: number } {
  return { high: c.amort.highLtvPct, max: 100 - c.minDownPaymentPct }
}

// ── Standalone pure functions (also used by charts / previews) ──────
export function lagfart(price: number, pct: number = DEFAULT_CONSTANTS.lagfartPct): number {
  return price * (pct / 100)
}

export function pantbrevCost(
  loan: number,
  existingPantbrev: number,
  pct: number = DEFAULT_CONSTANTS.pantbrevPct,
): number {
  return Math.max(0, loan - existingPantbrev) * (pct / 100)
}

export function ranteavdrag(
  annualInterest: number,
  cfg: Constants['ranteavdrag'] = DEFAULT_CONSTANTS.ranteavdrag,
): number {
  if (annualInterest <= cfg.thresholdKr) return annualInterest * (cfg.lowPct / 100)
  return cfg.thresholdKr * (cfg.lowPct / 100) + (annualInterest - cfg.thresholdKr) * (cfg.highPct / 100)
}

export interface MortgageComparisonLeg {
  balance: number
  rate: number
  interest: number
  amortization: number
  gross: number
  relief: number
  effective: number
}

/**
 * The mortgage-only monthly figures shared by current Bolånkoll and both
 * proposed-bank legs. Relief is monthly, while its brackets are evaluated on
 * annual interest so every leg uses the same Bostadskalkyl tax assumptions.
 */
export function mortgageComparisonLeg(
  balance: number,
  rate: number,
  regularAmortization: number,
  reliefConfig: Constants['ranteavdrag'] = DEFAULT_CONSTANTS.ranteavdrag,
): MortgageComparisonLeg {
  const annualInterest = balance * rate / 100
  const interest = annualInterest / 12
  const gross = interest + regularAmortization
  const relief = ranteavdrag(annualInterest, reliefConfig) / 12
  return {
    balance,
    rate,
    interest,
    amortization: regularAmortization,
    gross,
    relief,
    effective: gross - relief,
  }
}

export type MortgageComparisonCheaper = 'current' | 'a' | 'b' | 'equal'
export interface MortgageComparisonDelta {
  amount: number
  cheaper: MortgageComparisonCheaper
}

export interface MortgageComparisonDeltas {
  currentVsA: MortgageComparisonDelta
  currentVsB: MortgageComparisonDelta
  aVsB: MortgageComparisonDelta
}

/** Signed gross-payment deltas: first leg minus second leg. */
export function mortgageComparisonDeltas(
  current: MortgageComparisonLeg,
  bankA: MortgageComparisonLeg,
  bankB: MortgageComparisonLeg,
): MortgageComparisonDeltas {
  const compare = (
    first: MortgageComparisonLeg,
    second: MortgageComparisonLeg,
    firstName: Exclude<MortgageComparisonCheaper, 'equal'>,
    secondName: Exclude<MortgageComparisonCheaper, 'equal'>,
  ): MortgageComparisonDelta => {
    const amount = first.gross - second.gross
    return { amount, cheaper: amount < 0 ? firstName : amount > 0 ? secondName : 'equal' }
  }
  return {
    currentVsA: compare(current, bankA, 'current', 'a'),
    currentVsB: compare(current, bankB, 'current', 'b'),
    aVsB: compare(bankA, bankB, 'a', 'b'),
  }
}

export function fastighetsavgiftCap(
  propertyTax: number,
  cap: number = DEFAULT_CONSTANTS.fastighetsavgiftCap,
): number {
  return Math.min(propertyTax, cap)
}

/**
 * Statutory minimum amortisation rate (%) from LTV, plus the income surcharge if
 * the constants carry one. The surcharge was abolished for new loans on 1 April
 * 2026 (default 0); scenarios saved before then may still have it.
 */
export function requiredAmortRate(
  ltvPct: number,
  loanAmount: number,
  grossAnnualIncome: number,
  c: Constants = DEFAULT_CONSTANTS,
): number {
  let rate = ltvPct > c.amort.highLtvPct ? c.amort.highLtvRatePct : ltvPct > c.amort.midLtvPct ? c.amort.midLtvRatePct : 0
  if (grossAnnualIncome > 0 && loanAmount > c.amort.incomeMultiple * grossAnnualIncome) {
    rate += c.amort.incomeSurchargePct
  }
  return rate
}

export function equityPct(loanAmount: number, price: number): number {
  if (price === 0) return 0
  return (loanAmount / price) * 100
}

export interface AmortPoint {
  year: number
  balance: number
}
export interface LumpPayment {
  year: number
  amount: number
}

export function buildAmortSchedule(
  startBalance: number,
  annualAmortRate: number,
  lumpPayments: LumpPayment[] = [],
  termCap = 200,
): AmortPoint[] {
  const yearlyAmort = startBalance * (annualAmortRate / 100)
  let balance = startBalance
  const points: AmortPoint[] = [{ year: 0, balance }]
  let year = 0
  while (balance > 0 && year < termCap) {
    year++
    const lump = lumpPayments
      .filter((p) => p.year === year)
      .reduce((s, p) => s + p.amount, 0)
    balance = Math.max(0, balance - yearlyAmort - lump)
    points.push({ year, balance })
    if (balance === 0) break
  }
  return points
}

// ── The input model + derived figures ──────────────────────────────
export interface Inputs {
  // Section 1 — selling the current property
  salePrice: number
  currentMortgage: number
  agentCost: number
  movingCost: number
  currentTerm: number // remaining years (used by the amort chart, Phase 5)
  currentAmortRate: number // % (used by the amort chart, Phase 5)
  // The tax on the gain. 0 = not entered, also in scenarios saved before these fields.
  purchasePrice: number // what the current home cost; without it the tax is unknown
  purchaseCosts: number // lagfart, pantbrev and similar at that purchase
  improvements: number // the improvements that are deductible
  previousDeferral: number // earlier uppskov that this sale brings back into taxation
  // Section 2 — buying the new property
  newPrice: number
  deposit: number
  existingPantbrev: number
  // Section 3 — monthly costs
  amortRate: number
  propertyTax: number
  driftkostnad: number
  interestRateA: number
  interestRateB: number
  bankAName: string
  bankBName: string
  // Toggles
  ranteavdrag: boolean // include tax relief in the affordability figure
  affordThreshold: number // monthly cost as % of gross salary
  grossAnnualIncome: number // household gross income — only used by the amort income surcharge (0 by default since 1 April 2026)
}

/**
 * Tax on the gain from selling a private home, in %: 30 % of 22/30 of the gain.
 * Skatteverket, "Räkna ut vinst, förlust och skatt" (the rate, and the example
 * 150 000 kr gain → 33 000 kr tax) and "Försäljning av småhus eller ägarlägenhet"
 * (the formula in `saleTax`). 22/30 applies to income years 2026 and 2027
 * ("Belopp och procent"). All checked 2026-12-26.
 */
export const HOME_SALE_TAX_PCT = 22

export type SaleTax =
  | { kind: 'unknown' } // no purchase price entered, or no home to sell
  | { kind: 'loss'; gain: number; tax: 0 } // the deduction comes with the tax return, not with the sale
  | { kind: 'gain'; gain: number; tax: number } // also a gain of exactly 0

/**
 * Sale price − selling costs − purchase price with its costs − improvements +
 * earlier uppskov. Moving costs are not deductible, so they are not an argument here.
 */
export function saleTax(
  i: Pick<Inputs, 'salePrice' | 'agentCost' | 'purchasePrice' | 'purchaseCosts' | 'improvements' | 'previousDeferral'>,
): SaleTax {
  if (!(i.purchasePrice > 0) || !(i.salePrice > 0)) return { kind: 'unknown' }
  const gain = i.salePrice - i.agentCost - i.purchasePrice - i.purchaseCosts - i.improvements + i.previousDeferral
  // Asked this way round, a gain that is not a number stays visible instead of reading as a loss with 0 kr tax.
  return gain < 0 ? { kind: 'loss', gain, tax: 0 } : { kind: 'gain', gain, tax: gain * (HOME_SALE_TAX_PCT / 100) }
}

/** A home is being sold but its tax is not known, so figures built on the proceeds are before tax. */
export function isBeforeTax(i: Pick<Inputs, 'salePrice'>, sale: SaleTax): boolean {
  return sale.kind === 'unknown' && i.salePrice > 0
}

export interface BankFigures {
  interest: number // monthly
  amort: number // monthly
  tax: number // monthly
  drift: number // monthly
  total: number // monthly total
  annualInterest: number
  relief: number // annual ränteavdrag
  effective: number // total − relief/12
  mortgage: MortgageComparisonLeg // mortgage-only comparison, excluding tax/drift
}

export interface Figures {
  // Section 1
  totalTakeaway: number
  sale: SaleTax
  netProceeds: number // after the tax on the sale, or before it while `sale` is unknown
  // Section 2
  loanAmount: number
  lagfart: number
  newPantbrevNeeded: number
  pantbrevCost: number
  totalUpfront: number
  cashBalance: number
  ltv: number // loan / price, %
  equityShare: number // 100 − ltv, %
  depositPct: number
  // Monthly
  monthlyAmort: number
  taxMonthly: number
  bankA: BankFigures
  bankB: BankFigures
  bankDiff: number // bankA.total − bankB.total
  totalMonthly: number // = bankA.total
  relief: number // = bankA.relief (annual)
  effectiveMonthly: number // = bankA.effective
  // Affordability
  reqSalaryMonthly: number
  requiredAmortRate: number // statutory minimum amortisation rate (%)
  // Equity projection
  equity: { y5: number; y10: number; y20: number }
}

function bankFigures(
  loanAmount: number,
  ratePct: number,
  monthlyAmort: number,
  taxMonthly: number,
  drift: number,
  ravCfg: Constants['ranteavdrag'] = DEFAULT_CONSTANTS.ranteavdrag,
): BankFigures {
  const mortgage = mortgageComparisonLeg(loanAmount, ratePct, monthlyAmort, ravCfg)
  const interest = (loanAmount * (ratePct / 100)) / 12
  const total = interest + monthlyAmort + taxMonthly + drift
  const annualInterest = interest * 12
  const relief = ranteavdrag(annualInterest, ravCfg)
  return {
    interest,
    amort: monthlyAmort,
    tax: taxMonthly,
    drift,
    total,
    annualInterest,
    relief,
    effective: total - relief / 12,
    mortgage,
  }
}

/** Consolidates the legacy recalc() into one pure function. */
export function derive(i: Inputs, c: Constants = DEFAULT_CONSTANTS): Figures {
  const totalTakeaway = i.salePrice - i.currentMortgage
  const sale = saleTax(i)
  const netProceeds = totalTakeaway - i.agentCost - i.movingCost - (sale.kind === 'gain' ? sale.tax : 0)

  const loanAmount = i.newPrice - i.deposit
  const lagfartAmt = lagfart(i.newPrice, c.lagfartPct)
  const newPantbrevNeeded = Math.max(0, loanAmount - i.existingPantbrev)
  const pantbrevCostAmt = pantbrevCost(loanAmount, i.existingPantbrev, c.pantbrevPct)
  const totalUpfront = i.deposit + lagfartAmt + pantbrevCostAmt
  const cashBalance = netProceeds - totalUpfront

  const ltv = equityPct(loanAmount, i.newPrice)
  const equityShare = 100 - ltv
  const depositPct = i.newPrice > 0 ? (i.deposit / i.newPrice) * 100 : 0

  const monthlyAmort = (loanAmount * (i.amortRate / 100)) / 12
  const taxMonthly = i.propertyTax / 12

  const bankA = bankFigures(loanAmount, i.interestRateA, monthlyAmort, taxMonthly, i.driftkostnad, c.ranteavdrag)
  const bankB = bankFigures(loanAmount, i.interestRateB, monthlyAmort, taxMonthly, i.driftkostnad, c.ranteavdrag)
  const totalMonthly = bankA.total
  const relief = bankA.relief
  const effectiveMonthly = bankA.effective

  const monthlyBase = i.ranteavdrag ? effectiveMonthly : totalMonthly
  const reqSalaryMonthly = i.affordThreshold > 0 ? monthlyBase / (i.affordThreshold / 100) : 0

  const annualAmort = loanAmount * (i.amortRate / 100)
  const equityAt = (yr: number) => Math.min(i.deposit + annualAmort * yr, i.newPrice)

  return {
    totalTakeaway,
    sale,
    netProceeds,
    loanAmount,
    lagfart: lagfartAmt,
    newPantbrevNeeded,
    pantbrevCost: pantbrevCostAmt,
    totalUpfront,
    cashBalance,
    ltv,
    equityShare,
    depositPct,
    monthlyAmort,
    taxMonthly,
    bankA,
    bankB,
    bankDiff: bankA.total - bankB.total,
    totalMonthly,
    relief,
    effectiveMonthly,
    reqSalaryMonthly,
    requiredAmortRate: requiredAmortRate(ltv, loanAmount, i.grossAnnualIncome, c),
    equity: { y5: equityAt(5), y10: equityAt(10), y20: equityAt(20) },
  }
}

export interface StressFigures {
  monthlyInterest: number
  total: number
  afterRelief: number
}

/** Interest-rate stress test at an arbitrary rate (the slider, Phase 2/5). */
export function stressAt(i: Inputs, ratePct: number, c: Constants = DEFAULT_CONSTANTS): StressFigures {
  const loanAmount = i.newPrice - i.deposit
  const monthlyAmort = (loanAmount * (i.amortRate / 100)) / 12
  const taxMonthly = i.propertyTax / 12
  const monthlyInterest = (loanAmount * (ratePct / 100)) / 12
  const total = monthlyInterest + monthlyAmort + taxMonthly + i.driftkostnad
  const annual = loanAmount * (ratePct / 100)
  return { monthlyInterest, total, afterRelief: total - ranteavdrag(annual, c.ranteavdrag) / 12 }
}

// Default scenario — mirrors the value="" attributes in bostadskalkyl.html,
// reused as the initial form state (Phase 2) and by the golden test.
export const DEFAULT_INPUTS: Inputs = {
  salePrice: 4_500_000,
  currentMortgage: 2_000_000,
  agentCost: 120_000,
  movingCost: 20_000,
  currentTerm: 48,
  currentAmortRate: 2,
  purchasePrice: 0,
  purchaseCosts: 0,
  improvements: 0,
  previousDeferral: 0,
  newPrice: 6_500_000,
  deposit: 650_000,
  existingPantbrev: 2_000_000,
  amortRate: 2,
  propertyTax: 9_725,
  driftkostnad: 3_000,
  interestRateA: 3.5,
  interestRateB: 3.9,
  bankAName: 'Bank A',
  bankBName: 'Bank B',
  ranteavdrag: false,
  affordThreshold: 30,
  grossAnnualIncome: 0,
}
