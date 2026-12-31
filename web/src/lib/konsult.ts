import type { ChurchChoice } from './municipal-fees'
import { salaryTax, type TaxFigures } from './swedish-tax'
import type { SwedishFigures } from './yearly-figures'

export interface KonsultInputs {
  rate: number
  hoursPerWeek: number
  weeksPerYear: number
  holidayWeeks: number
  sickWeeks: number
  grossSalaryMonthly: number
  lonevaxlingMonthly: number
  otherCostMonthly: number
  employerFeePct: number
  sarskildLoneskattPct: number
  corporateTaxPct: number
  municipalTaxPct: number
  /** SCB's code. The rate above is then the kommun's, looked up again every year; without one it was written. */
  kommun?: string
  /** Only there for those who pay the church fee. */
  church?: ChurchChoice
  dividendAllowance: number
  dividendTaxPct: number
}

export type KonsultNumber = Exclude<keyof KonsultInputs, 'kommun' | 'church'>

export interface KonsultResult {
  billableWeeks: number
  billableHours: number
  revenue: number
  grossSalary: number
  lonevaxling: number
  cashSalary: number
  employerFee: number
  sarskildLoneskatt: number
  otherCost: number
  totalSalaryCost: number
  profitBeforeTax: number
  corporateTax: number
  profitAfterTax: number
  dividend: number
  dividendTax: number
  netDividend: number
  retainedProfit: number
  grundavdrag: number
  taxableIncome: number
  municipalTax: number
  stateTax: number
  burialFee: number
  churchFee: number
  publicServiceFee: number
  workTaxCredit: number
  incomeTaxCredit: number
  netSalary: number
  totalNetIncome: number
  totalTax: number
  takeHomeRate: number
  effectiveTaxRate: number
}

export function defaultInputs(figures: SwedishFigures): KonsultInputs {
  return {
    rate: 1000,
    hoursPerWeek: 40,
    weeksPerYear: 52,
    holidayWeeks: 6,
    sickWeeks: 6,
    grossSalaryMonthly: 55000,
    lonevaxlingMonthly: 5000,
    otherCostMonthly: 5000,
    employerFeePct: 31.42,
    sarskildLoneskattPct: 24.26,
    corporateTaxPct: 20.6,
    municipalTaxPct: 32.38,
    dividendAllowance: figures.grundbelopp,
    dividendTaxPct: 20,
  }
}

export function computeContracting(input: Partial<KonsultInputs>, figures: TaxFigures): KonsultResult {
  const d: KonsultInputs = { ...defaultInputs(figures), ...input }

  const billableWeeks = Math.max(0, d.weeksPerYear - d.holidayWeeks - d.sickWeeks)
  const billableHours = billableWeeks * d.hoursPerWeek
  const revenue = billableHours * d.rate

  const grossSalary = d.grossSalaryMonthly * 12
  const lonevaxling = Math.min(d.lonevaxlingMonthly * 12, grossSalary)
  const cashSalary = grossSalary - lonevaxling

  const employerFee = cashSalary * (d.employerFeePct / 100)
  const sarskildLoneskatt = lonevaxling * (d.sarskildLoneskattPct / 100)
  const otherCost = d.otherCostMonthly * 12
  const totalSalaryCost = cashSalary + employerFee + lonevaxling + sarskildLoneskatt

  const profitBeforeTax = revenue - totalSalaryCost - otherCost
  const corporateTax = Math.max(0, profitBeforeTax) * (d.corporateTaxPct / 100)
  const profitAfterTax = profitBeforeTax - corporateTax

  const dividend = Math.min(Math.max(0, profitAfterTax), d.dividendAllowance)
  const dividendTax = dividend * (d.dividendTaxPct / 100)
  const netDividend = dividend - dividendTax
  const retainedProfit = profitAfterTax - dividend

  const { tax: salaryTaxes, net: netSalary, ...onSalary } = salaryTax(cashSalary, d.municipalTaxPct, figures)

  const totalNetIncome = netSalary + netDividend
  const totalTax =
    employerFee + sarskildLoneskatt + corporateTax + dividendTax + salaryTaxes

  return {
    billableWeeks,
    billableHours,
    revenue,
    grossSalary,
    lonevaxling,
    cashSalary,
    employerFee,
    sarskildLoneskatt,
    otherCost,
    totalSalaryCost,
    profitBeforeTax,
    corporateTax,
    profitAfterTax,
    dividend,
    dividendTax,
    netDividend,
    retainedProfit,
    ...onSalary,
    netSalary,
    totalNetIncome,
    totalTax,
    takeHomeRate: revenue > 0 ? totalNetIncome / revenue : 0,
    effectiveTaxRate: revenue > 0 ? totalTax / revenue : 0,
  }
}
