import { STATE_TAX_RATE, grundavdrag, jobbskatteavdrag } from './swedish-tax'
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
  dividendAllowance: number
  dividendTaxPct: number
}

export type KonsultNumber = Exclude<keyof KonsultInputs, 'kommun'>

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
  workTaxCredit: number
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

export function computeContracting(input: Partial<KonsultInputs>, figures: SwedishFigures): KonsultResult {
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

  const kommunalRate = d.municipalTaxPct / 100
  const ga = grundavdrag(cashSalary, figures.prisbasbelopp)
  const taxableIncome = Math.max(0, cashSalary - ga)
  const municipalTax = taxableIncome * kommunalRate
  const stateTax = Math.max(0, taxableIncome - figures.skiktgrans) * STATE_TAX_RATE
  const jsaRaw = jobbskatteavdrag(cashSalary, ga, kommunalRate, figures.prisbasbelopp)
  const workTaxCredit = Math.min(jsaRaw, municipalTax + stateTax)
  const netSalary = cashSalary - municipalTax - stateTax + workTaxCredit

  const totalNetIncome = netSalary + netDividend
  const totalTax =
    employerFee + sarskildLoneskatt + corporateTax + dividendTax + municipalTax + stateTax - workTaxCredit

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
    grundavdrag: ga,
    taxableIncome,
    municipalTax,
    stateTax,
    workTaxCredit,
    netSalary,
    totalNetIncome,
    totalTax,
    takeHomeRate: revenue > 0 ? totalNetIncome / revenue : 0,
    effectiveTaxRate: revenue > 0 ? totalTax / revenue : 0,
  }
}
