import { projectDebt, rateWhatIf } from '../../lib/mortgage'

const r2 = (n: number) => Math.round(n * 100) / 100

/** One column of the comparison, in kronor a month. */
export interface MonthlyCost {
  interest: number
  amortization: number
  /** Interest + amortisation: what the bank takes. */
  gross: number
  /** 0 when the household doesn't count with it. */
  deduction: number
  net: number
}

export interface WhatIfComparison {
  today: MonthlyCost
  hyp: MonthlyCost
  diff: MonthlyCost
  /** The difference in what the bank takes, over a year. */
  diffYear: number
  /** Half of the household's shared costs. Null without any. */
  household: { today: number; hyp: number; diff: number; diffYear: number } | null
}

/**
 * Today beside a changed rate and an extra amortisation (plan 213, D9). The extra
 * amount is only in `hyp`, so the difference is the whole monthly payment and not
 * `delta_month`, which holds the rate alone. Null without a debt or a rate today.
 */
export function compareWhatIf({ balance, blended, rate, amortization, extra, householdCosts, deduct }: {
  balance: number
  blended: number
  rate: number
  amortization: number
  extra: number
  householdCosts: number | null
  deduct: boolean
}): WhatIfComparison | null {
  const amortizations = { today: r2(amortization), hyp: r2(amortization + extra) }
  const now = rateWhatIf(balance, blended, blended, amortizations.today)
  const changed = rateWhatIf(balance, blended, rate, amortizations.hyp)
  if (!now || !changed) return null
  const column = (leg: typeof now.now, amortizationPaid: number): MonthlyCost => ({
    interest: leg.interest, amortization: amortizationPaid, gross: leg.gross,
    deduction: deduct ? leg.deduction : 0, net: deduct ? leg.net : leg.gross,
  })
  const today = column(now.now, amortizations.today)
  const hyp = column(changed.hyp, amortizations.hyp)
  const diff = {
    interest: r2(hyp.interest - today.interest), amortization: r2(hyp.amortization - today.amortization),
    gross: r2(hyp.gross - today.gross), deduction: r2(hyp.deduction - today.deduction), net: r2(hyp.net - today.net),
  }
  const diffYear = r2(diff.gross * 12)
  const shared = Math.max(0, householdCosts ?? 0)
  // Halved to whole öre before the subtraction, so that the row adds up as shown.
  const half = { today: r2(shared / 2), hyp: r2((shared + diff.gross) / 2) }
  return {
    today, hyp, diff, diffYear,
    household: shared > 0 ? { ...half, diff: r2(half.hyp - half.today), diffYear: r2(diffYear / 2) } : null,
  }
}

type Projection = Pick<ReturnType<typeof projectDebt>, 'flat' | 'start_balance' | 'schedule'>

export interface DebtOverTime {
  /** Months from today. */
  months: number[]
  /** Null once it is paid. */
  today: (number | null)[]
  hyp: (number | null)[]
}

/** Both debts, for as long as the longer one lasts. Null when neither is ever smaller. */
export function debtByMonth(today: Projection, hyp: Projection): DebtOverTime | null {
  const last = Math.max(today.schedule.length, hyp.schedule.length)
  if (!last) return null
  const months = Array.from({ length: last + 1 }, (_, i) => i)
  const line = (p: Projection) => months.map(i => (i === 0 || p.flat ? p.start_balance : p.schedule[i - 1]?.balance ?? null))
  return { months, today: line(today), hyp: line(hyp) }
}

/** The debts at the end of every year, until both are paid. */
export function debtByYear(debt: DebtOverTime, today: string): { year: number; today: number; hyp: number }[] {
  const year = Number(today.slice(0, 4))
  const toDecember = 12 - Number(today.slice(5, 7))
  const years = Math.ceil(Math.max(0, debt.months.length - 1 - toDecember) / 12) + 1
  return Array.from({ length: years }, (_, n) => {
    // The last December can be after the last month: paid by then, or interest-only and unchanged.
    const i = Math.min(toDecember + n * 12, debt.months.length - 1)
    return { year: year + n, today: debt.today[i] ?? 0, hyp: debt.hyp[i] ?? 0 }
  })
}
