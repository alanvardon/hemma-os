import { STATE_TAX_RATE, grundavdrag, jobbskatteavdrag } from './swedish-tax'
import type { SwedishFigures } from './yearly-figures'

const EMPLOYER_FEE = 31.42
const SARSKILD_LONESKATT = 24.26

/** Salary above this earns no more public pension, kr a year. */
export const pensionCeilingYr = (figures: SwedishFigures): number => 8.07 * figures.inkomstbasbelopp
/** Salary above this gives no more sickness and parental benefit, kr a year. */
export const sgiCeilingYr = (figures: SwedishFigures): number => 10 * figures.prisbasbelopp
export const DEFAULT_UPLIFT =
  ((1 + EMPLOYER_FEE / 100) / (1 + SARSKILD_LONESKATT / 100) - 1) * 100 // ≈ 5.76

export interface LonevaxlingInputs {
  grossSalaryMonthly: number
  sacrificeMonthly: number
  upliftPct: number
  withdrawalTaxPct: number
  municipalTaxPct: number
  /** SCB's code. The rate above is then the kommun's, looked up again every year; without one it was written. */
  kommun?: string
}

export interface LonevaxlingFlags {
  notEligible: boolean
  overSacrificed: boolean
  belowSgi: boolean
  belowBrytpunkt: boolean
  withdrawalNotBelowMarginal: boolean
}

export interface LonevaxlingResult {
  grossSalary: number
  sacrifice: number
  cashAfter: number
  netGivenUp: number
  taxSavedNow: number
  marginalRateNow: number
  premiumToPension: number
  upliftAmount: number
  netPensionValue: number
  netBenefit: number
  withdrawalRate: number
  leverage: number
  leveragePct: number
  eligible: boolean
  ceilingMonthly: number
  sgiCeilingMonthly: number
  brytpunktMonthly: number
  maxSafeSacrifice: number
  /** The same in whole kronor, rounded down: half a krona more would be too much. */
  suggestedSacrifice: number
  flags: LonevaxlingFlags
}

export function defaultInputs(): LonevaxlingInputs {
  return {
    grossSalaryMonthly: 60000,
    sacrificeMonthly: 3000,
    upliftPct: 5.76,
    withdrawalTaxPct: 32,
    municipalTaxPct: 32.38,
  }
}

function netEmploymentSalary(grossAnnual: number, kommunalRate: number, figures: SwedishFigures): { net: number } {
  const gross = Math.max(0, grossAnnual)
  const ga = grundavdrag(gross, figures.prisbasbelopp)
  const taxable = Math.max(0, gross - ga)
  const municipalTax = taxable * kommunalRate
  const stateTax = Math.max(0, taxable - figures.skiktgrans) * STATE_TAX_RATE
  const jsaRaw = jobbskatteavdrag(gross, ga, kommunalRate, figures.prisbasbelopp)
  const workTaxCredit = Math.min(jsaRaw, municipalTax + stateTax)
  return { net: gross - municipalTax - stateTax + workTaxCredit }
}

export function computeLonevaxling(input: Partial<LonevaxlingInputs>, figures: SwedishFigures): LonevaxlingResult {
  const d = { ...defaultInputs(), ...input }
  const kommunalRate = d.municipalTaxPct / 100

  const grossMo = Math.max(0, d.grossSalaryMonthly)
  const grossYr = grossMo * 12
  const sacrificeMo = Math.max(0, d.sacrificeMonthly)
  const sacrificeYr = Math.min(sacrificeMo * 12, grossYr)
  const cashAfterYr = grossYr - sacrificeYr
  const cashAfterMo = cashAfterYr / 12

  const before = netEmploymentSalary(grossYr, kommunalRate, figures)
  const after = netEmploymentSalary(cashAfterYr, kommunalRate, figures)
  const takeHomeReduction = before.net - after.net
  const taxSavedNow = sacrificeYr - takeHomeReduction
  const marginalRateNow = sacrificeYr > 0 ? taxSavedNow / sacrificeYr : 0

  const upliftPct = d.upliftPct
  const premiumToPension = sacrificeYr * (1 + upliftPct / 100)
  const upliftAmount = premiumToPension - sacrificeYr
  const withdrawalRate = d.withdrawalTaxPct / 100
  const netPensionValue = premiumToPension * (1 - withdrawalRate)
  const leverage = takeHomeReduction > 0 ? netPensionValue / takeHomeReduction : 0
  const netBenefit = sacrificeYr > 0 ? netPensionValue - takeHomeReduction : 0

  const ceilingMo = pensionCeilingYr(figures) / 12
  const sgiCeilingMo = sgiCeilingYr(figures) / 12
  const brytpunktYr = figures.skiktgrans + grundavdrag(figures.skiktgrans, figures.prisbasbelopp)
  const brytpunktMo = brytpunktYr / 12

  const eligible = grossMo > ceilingMo
  const maxSafeSacrifice = Math.max(0, grossMo - ceilingMo)

  const EPS = 1e-6
  const flags: LonevaxlingFlags = {
    notEligible: !eligible,
    overSacrificed: eligible && cashAfterMo < ceilingMo - EPS,
    belowSgi: sacrificeYr > 0 && cashAfterMo < sgiCeilingMo - EPS,
    belowBrytpunkt: sacrificeYr > 0 && cashAfterMo < brytpunktMo - EPS,
    withdrawalNotBelowMarginal: sacrificeYr > 0 && withdrawalRate >= marginalRateNow - 1e-9,
  }

  return {
    grossSalary: grossYr,
    sacrifice: sacrificeYr,
    cashAfter: cashAfterYr,
    netGivenUp: takeHomeReduction,
    taxSavedNow,
    marginalRateNow,
    premiumToPension,
    upliftAmount,
    netPensionValue,
    netBenefit,
    withdrawalRate,
    leverage,
    leveragePct: (leverage - 1) * 100,
    eligible,
    ceilingMonthly: ceilingMo,
    sgiCeilingMonthly: sgiCeilingMo,
    brytpunktMonthly: brytpunktMo,
    maxSafeSacrifice,
    suggestedSacrifice: Math.floor(maxSafeSacrifice + EPS),
    flags,
  }
}
