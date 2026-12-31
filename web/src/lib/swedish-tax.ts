// Shared Swedish personal-tax math, used by both Konsultkalkyl (contractor
// take-home) and Löneväxling (pension-sacrifice take-home). Both files
// independently encoded the same grundavdrag/jobbskatteavdrag tables before this
// extraction — see swedish-tax.test.ts for the characterization test pinning the
// pre-extraction outputs.
//
// The amounts that change every year (prisbasbelopp, skiktgräns) are arguments;
// they come from yearly-figures.ts. The steps below are the law's and are the
// same for income years 2026 and 2027: checked 2026-12-25 against Skatteverket's
// tax tables 32 and 34 for both years (plan 207).

import type { SwedishFigures } from './yearly-figures'

/** State income tax on taxable income above the skiktgräns. Set by law, not indexed. */
export const STATE_TAX_RATE = 0.2

/**
 * The basic deduction and the tax credit below are for someone who had not turned this
 * age when the income year began; both are larger from then on. It follows the
 * pension age: Skatteverket, "Belopp och procent", short version for 2026 (66) and
 * 2027 (67), under "Brytpunkt". Checked 2026-12-28.
 */
export const higherDeductionAge = (year: number): number => (year < 2027 ? 66 : 67)

/** Grundavdrag (basic deduction) for a given yearly income. */
export function grundavdrag(income: number, pbb: number): number {
  const ff = Math.max(0, income)
  let g: number
  if (ff <= 0.99 * pbb) g = 0.423 * pbb
  else if (ff <= 2.72 * pbb) g = 0.423 * pbb + 0.2 * (ff - 0.99 * pbb)
  else if (ff <= 3.11 * pbb) g = 0.77 * pbb
  else if (ff <= 7.88 * pbb) g = 0.77 * pbb - 0.1 * (ff - 3.11 * pbb)
  else g = 0.293 * pbb
  return Math.ceil(g / 100) * 100
}

/**
 * Jobbskatteavdrag (earned income tax credit). Flat above 8.08 prisbasbelopp: the
 * reduction at high incomes was abolished from income year 2025. Skatteverket,
 * SKV 433 "Teknisk beskrivning", section 7.5.2, for 2026 and 2027. Checked 2026-12-31.
 */
export function jobbskatteavdrag(
  arbetsinkomst: number,
  ga: number,
  kommunalRate: number,
  pbb: number,
): number {
  const ai = Math.max(0, arbetsinkomst)
  const PLATEAU = 3.027
  let base: number
  if (ai <= 0.91 * pbb) {
    base = ai
  } else if (ai <= 3.24 * pbb) {
    base = 0.91 * pbb + 0.3874 * (ai - 0.91 * pbb)
  } else if (ai <= 8.08 * pbb) {
    const b2end = 0.91 * pbb + 0.3874 * (3.24 - 0.91) * pbb
    const slope = (PLATEAU * pbb - b2end) / ((8.08 - 3.24) * pbb)
    base = b2end + slope * (ai - 3.24 * pbb)
  } else {
    base = PLATEAU * pbb
  }
  return Math.max(0, (base - ga) * kommunalRate)
}

/** Fees on the taxable income, in %, which differ by where one lives and who one is. */
export interface FeeRates {
  /** Begravningsavgift. */
  burialPct: number
  /** Kyrkoavgift: 0 for those who are not members. */
  churchPct: number
}
/** The amounts of the year, and the fees of one person. */
export type TaxFigures = SwedishFigures & FeeRates

/** Public service-avgift: 1 % of the taxable income, up to 1.42 inkomstbasbelopp of it.
 *  Skatteverket, SKV 433, "Public service-avgiften", for 2026 and 2027. Checked 2026-12-31. */
export const publicServiceFee = (taxable: number, ibb: number): number => 0.01 * Math.min(Math.max(0, taxable), 1.42 * ibb)

/** Skattereduktion för förvärvsinkomst: 0.75 % of the taxable income between 40 000 and
 *  240 000 kr, so at most 1 500 kr. Set by law, not indexed. Skatteverket, SKV 433,
 *  "Skattereduktion för förvärvsinkomst", for 2026 and 2027. Checked 2026-12-31. */
export const earnedIncomeReduction = (taxable: number): number => 0.0075 * Math.min(Math.max(0, taxable - 40_000), 200_000)

export interface SalaryTax {
  grundavdrag: number
  taxableIncome: number
  municipalTax: number
  stateTax: number
  burialFee: number
  churchFee: number
  publicServiceFee: number
  /** Jobbskatteavdrag. */
  workTaxCredit: number
  /** Skattereduktion för förvärvsinkomst. */
  incomeTaxCredit: number
  /** Everything above that is paid, less the two credits. */
  tax: number
  net: number
}

/** The tax and fees on a year's salary. The credits lower the tax, but never the fees. */
export function salaryTax(salary: number, municipalTaxPct: number, figures: TaxFigures): SalaryTax {
  const income = Math.max(0, salary), rate = municipalTaxPct / 100
  const ga = grundavdrag(income, figures.prisbasbelopp)
  const taxable = Math.max(0, income - ga)
  const municipalTax = taxable * rate
  const stateTax = Math.max(0, taxable - figures.skiktgrans) * STATE_TAX_RATE
  const burialFee = taxable * figures.burialPct / 100
  const churchFee = taxable * figures.churchPct / 100
  const publicService = publicServiceFee(taxable, figures.inkomstbasbelopp)
  const workTaxCredit = Math.min(jobbskatteavdrag(income, ga, rate, figures.prisbasbelopp), municipalTax + stateTax)
  // Only from the municipal tax that jobbskatteavdraget left.
  const incomeTaxCredit = Math.min(earnedIncomeReduction(taxable), Math.max(0, municipalTax - workTaxCredit))
  const tax = municipalTax + stateTax + burialFee + churchFee + publicService - workTaxCredit - incomeTaxCredit
  return {
    grundavdrag: ga, taxableIncome: taxable, municipalTax, stateTax, burialFee, churchFee, publicServiceFee: publicService,
    workTaxCredit, incomeTaxCredit, tax, net: income - tax,
  }
}
