import { describe, expect, it } from 'vitest'
import { derive, type Constants, type Inputs } from '../calc'
import { computeBudget, type BudgetState, type SalarySubmission } from '../hushallsbudget'
import { computeContracting } from '../konsult'
import { buildSettlement, netBalance, type Item } from '../manadsavslut'
import { bindingStatus, fitBankProfile, resolvePartBalance, totalBalance, type LoanPart, type Payment, type RatePeriod, type Valuation } from '../mortgage'
import { parseBostadScenarios, salvageMonthEndRows, salvageMortgageRows } from '../persistence-schema'
import { sanitizePlan } from '../husplanen/plan'
import { parseSubmission } from '../salary-store'
import { swedishFigures } from '../yearly-figures'
import { buildDemoData, netMonthly } from './data'
import type { Tables } from './rows'

const DAYS = ['2026-12-31', '2027-01-01', '2027-02-28', '2027-03-15', '2028-02-29', '2028-03-01', '2027-10-31']
const at = (day: string) => buildDemoData(new Date(`${day}T11:00:00Z`))
const rows = <T>(tables: Tables, name: string) => tables[name] as unknown as T[]
const tool = <T>(tables: Tables, name: string) => tables.tool_state.find((row) => row.tool === name)?.data as T

describe('netMonthly', () => {
  it.each([56_000, 64_000])('is the net salary of the income-tax calculation for %d kr', (monthly) => {
    const figures = { ...swedishFigures(2026).figures, burialPct: 0.07, churchPct: 0 }
    // In Stockholm, with the lowest grundavdrag, 17 400; the kommun's tax, state tax over
    // the skiktgräns, the fees, and the two credits, worked out by hand from the 2026 figures.
    const gross = monthly * 12, basic = Math.ceil(0.293 * figures.prisbasbelopp / 100) * 100
    const taxable = gross - basic
    const credit = (3.027 * figures.prisbasbelopp - basic) * 0.3055
    const net = gross - taxable * 0.3055 - (taxable - figures.skiktgrans) * 0.2 + credit
      - taxable * 0.0007 - 1_184.28 + 1_500
    expect(gross / figures.prisbasbelopp).toBeGreaterThan(8.08)
    expect(netMonthly(monthly, 30.55, figures)).toBe(Math.round(net / 12))
    expect(netMonthly(0, 30.55, figures)).toBe(0)
  })
})

describe.each(DAYS)('the demo household on %s', (today) => {
  const tables = at(today)
  const parts = rows<LoanPart>(tables, 'mortgage_loan_parts')
  const payments = rows<Payment>(tables, 'mortgage_payments')
  const periods = rows<RatePeriod>(tables, 'mortgage_rate_periods')

  it('is read by the app without a rejected row', () => {
    for (const kind of ['banks', 'mortgages', 'loan_parts', 'rate_periods', 'payments', 'valuations'] as const) {
      const name = kind === 'mortgages' ? 'mortgages' : `mortgage_${kind}`
      const { value, rejected } = salvageMortgageRows(tables[name], kind as never)
      expect(rejected, name).toEqual([])
      expect(value).toHaveLength(tables[name].length)
    }
    for (const kind of ['items', 'payments'] as const) {
      expect(salvageMonthEndRows(tables[`monthend_${kind}`], kind).rejected).toEqual([])
    }
    expect(tables.salary_submissions.every((row) => parseSubmission(row))).toBe(true)
    expect(parseBostadScenarios(tables.scenarios.map(({ saved_at, ...row }) => ({ ...row, savedAt: saved_at }))).ok).toBe(true)
    expect(sanitizePlan(tables.attic_plans[0].plan)).not.toBeNull()
  })

  it('has no two rows with the same id, and nothing recorded in the future', () => {
    for (const [name, list] of Object.entries(tables)) {
      const ids = list.map((row) => row.id).filter((id) => id !== undefined)
      expect(new Set(ids).size, name).toBe(ids.length)
    }
    for (const item of rows<Item>(tables, 'monthend_items')) expect(item.date_purchased <= today).toBe(true)
    for (const payment of payments) expect(payment.date < today).toBe(true)
    for (const row of rows<{ date_purchased: string }>(tables, 'bank_inbox')) expect(row.date_purchased <= today).toBe(true)
  })

  it('charges interest on what was owed, for the days it was owed', () => {
    // 31 months of 2 700 + 2 650 + 1 400 kr on 4 050 000 kr.
    expect(totalBalance(parts, payments)).toBe(4_050_000 - 31 * 6_750)
    // The app works the bank's rule out from the charges alone: days / 365, to the öre.
    const fit = fitBankProfile(parts, periods, payments)
    expect(fit).toMatchObject({ year_basis: 365, charge_basis: 'days', billing: 'month-end', residual: 0, proven: true })
    for (const part of parts) {
      const own = payments.filter((p) => p.loan_part_id === part.id)
      expect(resolvePartBalance(part, own).balance).toBe(own.filter((p) => p.kind === 'amortization').at(-1)?.balance_after)
      expect(own.filter((p) => p.kind === 'interest')).toHaveLength(31)
    }
    // The first charge of the fixed loan: 1 600 000 kr at 3.89 %.
    const [first] = payments.filter((p) => p.loan_part_id === parts[0].id && p.kind === 'interest')
    const days = Math.round((Date.parse(first.date) - Date.parse(parts[0].start_date)) / 86_400_000)
    expect(first.amount).toBe(Math.round(1_600_000 * 0.0389 * days / 365 * 100) / 100)
    expect(bindingStatus(parts[0], periods, today)).toBeTruthy()
  })

  it('paid the price of the home with the loan and the two deposits', () => {
    const price = rows<Valuation>(tables, 'mortgage_valuations').find((v) => v.is_purchase)?.value
    const deposits = payments.filter((p) => p.kind === 'down_payment').reduce((sum, p) => sum + p.amount, 0)
    expect(deposits + parts.reduce((sum, part) => sum + part.start_balance, 0)).toBe(price)
  })

  it('splits every salary month equally', () => {
    const months = rows<SalarySubmission>(tables, 'salary_submissions')
    expect(months).toHaveLength(12)
    for (const row of months) {
      expect(row.income_items.reduce((sum, item) => sum + item.amount, 0)).toBe(row.income_a + row.income_b)
      expect(row.income_a - row.transfer_amount).toBe(row.equal_share)
      expect(row.income_b + row.transfer_amount).toBe(row.equal_share)
      expect(row.month < today.slice(0, 7)).toBe(true)
    }
  })

  it('settled each earlier month with what its purchases add up to', () => {
    const items = rows<Item>(tables, 'monthend_items')
    const settled = rows<{ id: string; amount: number; from_person: string; item_ids: string[] }>(tables, 'monthend_payments')
    expect(settled).toHaveLength(4)
    for (const payment of settled) {
      const own = items.filter((item) => item.payment_id === payment.id)
      expect(own.map((item) => item.id)).toEqual(payment.item_ids)
      const again = buildSettlement(own.map((item) => ({ ...item, paid: false, payment_id: null })))
      expect([payment.amount, payment.from_person]).toEqual([again.amount, again.from_person])
    }
    const open = items.filter((item) => !item.paid)
    expect(open.every((item) => item.date_purchased.startsWith(today.slice(0, 7)))).toBe(true)
    expect(netBalance(open).amount).toBeGreaterThan(0)
  })

  it('uses the same figures in every tool', () => {
    const latest = rows<SalarySubmission>(tables, 'salary_submissions').at(-1)!
    const budget = tool<BudgetState>(tables, 'hushallsbudget')
    const totals = computeBudget(budget)
    expect([totals.incomeA, totals.incomeB]).toEqual([latest.income_a, latest.income_b])
    // There is money left also after the mortgage, which the app adds itself.
    expect(totals.surplus).toBeGreaterThan(20_000)
    const income = tool<{ household_income_yearly: number }>(tables, 'bolanekoll-settings').household_income_yearly
    for (const { inputs, constants } of rows<{ inputs: Inputs; constants: Constants }>(tables, 'scenarios')) {
      expect(inputs.currentMortgage).toBe(totalBalance(parts, payments))
      expect(inputs.grossAnnualIncome).toBe(income)
      const figures = derive(inputs, constants)
      expect(Object.values(figures).filter((v) => typeof v === 'number').every(Number.isFinite)).toBe(true)
      // The sale pays for the deposit.
      expect(inputs.salePrice - inputs.currentMortgage - inputs.agentCost).toBeGreaterThan(inputs.deposit)
    }
    const konsult = computeContracting(tool(tables, 'konsultkalkyl'), { ...swedishFigures(Number(today.slice(0, 4))).figures, burialPct: 0.08, churchPct: 0 })
    expect(konsult.profitBeforeTax).toBeGreaterThan(0)
  })
})
