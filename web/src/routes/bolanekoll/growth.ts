import { totalInterest, type Payment, type Valuation } from '../../lib/mortgage'
import { periodFrom } from './shared'

export type BridgePeriod = 'ytd' | '12m' | 'all'

/** From when, for the figures under "Så har det vuxit". */
export function bridgeStart(period: BridgePeriod, payments: Payment[], valuations: Valuation[], today: string): string {
  const from = periodFrom(period)
  if (from != null) return from
  const dates = [...valuations, ...payments].flatMap(r => (r.date ? [String(r.date)] : [])).sort()
  return dates[0] ?? today
}

/** Interest paid in the period. "All" is every row, with or without a date. */
export function interestIn(period: BridgePeriod, payments: Payment[], today: string): number {
  const from = periodFrom(period)
  if (from == null) return totalInterest(payments)
  return totalInterest(payments.filter(p => p.date), { from, to: today })
}
