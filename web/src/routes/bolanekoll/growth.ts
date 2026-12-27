import { ranteavdrag, totalInterest, type Payment, type Valuation } from '../../lib/mortgage'
import { periodFrom } from './shared'

export type BridgePeriod = 'ytd' | '12m' | 'all'

/** From when, for the figures under "Så har det vuxit". */
export function bridgeStart(period: BridgePeriod, payments: Payment[], valuations: Valuation[], today: string): string {
  const from = periodFrom(period)
  if (from != null) return from
  const dates = [...valuations, ...payments].flatMap(r => (r.date ? [String(r.date)] : [])).sort()
  return dates[0] ?? today
}

/** The interest rows of the period. "All" is every row, with or without a date. */
function interestRows(period: BridgePeriod, payments: Payment[], today: string): Payment[] {
  const from = periodFrom(period)
  return payments.filter(p => p.kind === 'interest' && (from == null || (!!p.date && p.date >= from && p.date <= today)))
}

export function interestIn(period: BridgePeriod, payments: Payment[], today: string): number {
  return totalInterest(interestRows(period, payments, today))
}

/**
 * The estimated tax deduction on that interest. The limit of 100 000 kr, above
 * which it is 21 % and not 30 %, is for one calendar year (Skatteverket, "Belopp
 * och procent" 2026), so each year is counted by itself. Rows without a date
 * can't be placed in a year and are counted together.
 */
export function interestDeductionIn(period: BridgePeriod, payments: Payment[], today: string): number {
  const years = new Map<string, Payment[]>()
  for (const row of interestRows(period, payments, today)) {
    const year = (row.date ?? '').slice(0, 4)
    years.set(year, [...(years.get(year) ?? []), row])
  }
  const sum = [...years.values()].reduce((total, rows) => total + ranteavdrag(totalInterest(rows)), 0)
  return Math.round(sum * 100) / 100
}
