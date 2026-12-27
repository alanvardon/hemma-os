import { monthKey } from '../../lib/mortgage'
import type { Payment } from '../../lib/mortgage'

/** What the ledger lists: everything on the active agreement, or one kind of paid-in capital. */
export type LedgerKind = 'all' | 'down' | 'extra'

/** What a set of ledger rows comes to. `null` means that it can't be said from the rows. */
export interface LedgerSum {
  /** What left the account. */
  total: number | null
  interest: number | null
  amortisation: number | null
  /** Down payments: in `total`, never in `amortisation`. */
  down: number
}

const NOTHING: LedgerSum = { total: 0, interest: 0, amortisation: 0, down: 0 }

const r2 = (n: number) => Math.round(n * 100) / 100
const plus = (a: number | null, b: number | null) => (a == null || b == null ? null : r2(a + b))
const add = (a: LedgerSum, b: LedgerSum): LedgerSum => ({
  total: plus(a.total, b.total),
  interest: plus(a.interest, b.interest),
  amortisation: plus(a.amortisation, b.amortisation),
  down: r2(a.down + b.down),
})

/** One loan part, one month. */
function sumGroup(rows: Payment[], dated: boolean): LedgerSum {
  const of = (kind: Payment['kind']) => {
    const mine = rows.filter(p => p.kind === kind)
    return { count: mine.length, sum: mine.reduce((s, p) => s + (Number(p.amount) || 0), 0) }
  }
  const betalning = of('payment'), ranta = of('interest'), amortering = of('amortization')
  const down = of('down_payment'), fee = of('fee'), other = of('other')

  // The bank's "Betalning" is the whole debit, interest included, so it is never
  // added to the interest row beside it. Without a date there is no telling
  // which interest it includes.
  const mixed = betalning.count > 0 && ranta.count > 0 && !dated
  let total: number | null = mixed ? null
    : (betalning.count ? betalning.sum : ranta.sum) + amortering.sum + down.sum + fee.sum
  // A fee may already be in the bank's debit, and "other" can be anything.
  if (other.count || (betalning.count && fee.count)) total = null

  let interest: number | null = ranta.sum
  let amortisation: number | null = amortering.sum
  if (betalning.count) {
    if (mixed || !ranta.count || ranta.sum > betalning.sum) {
      amortisation = null
      if (!ranta.count) interest = null
    } else amortisation += betalning.sum - ranta.sum
  }
  return {
    total: total == null ? null : r2(total),
    interest: interest == null ? null : r2(interest),
    amortisation: amortisation == null ? null : r2(amortisation),
    down: r2(down.sum),
  }
}

/**
 * Sums any set of ledger rows. Works per loan part and month, as
 * `resolvePartBalance` in lib/mortgage does, and then adds up; one month that
 * can't be split leaves the whole split unknown. A loan the bank paid out is not
 * a payment and is left out.
 */
export function sumLedger(rows: Payment[]): LedgerSum {
  const groups = new Map<string, { rows: Payment[]; dated: boolean }>()
  for (const row of rows) {
    if (row.kind === 'loan') continue
    const mk = monthKey(row.date)
    const key = (row.loan_part_id ?? '') + '|' + mk
    const group = groups.get(key)
    if (group) group.rows.push(row)
    // Rows without a part can come from different parts, just as undated ones
    // can come from different months.
    else groups.set(key, { rows: [row], dated: mk !== '' && row.loan_part_id != null })
  }
  return [...groups.values()].reduce((sum, g) => add(sum, sumGroup(g.rows, g.dated)), NOTHING)
}

export interface LedgerMonth { key: string; rows: Payment[]; sum: LedgerSum }
/** `year` is '' for rows without a usable date. */
export interface LedgerYear { year: string; months: LedgerMonth[]; rows: Payment[]; sum: LedgerSum }

/**
 * The ledger by year and month, newest first, rows without a date last. Rows keep
 * the order they came in: the store's date and created_at order decides within a
 * month.
 */
export function ledgerYears(rows: Payment[]): LedgerYear[] {
  const months = new Map<string, Payment[]>()
  for (const row of rows) {
    const mk = monthKey(row.date)
    const bucket = months.get(mk)
    if (bucket) bucket.push(row)
    else months.set(mk, [row])
  }
  const years = new Map<string, LedgerMonth[]>()
  // '' sorts last here, after every dated month.
  for (const key of [...months.keys()].sort((a, b) => b.localeCompare(a))) {
    const month = { key, rows: months.get(key)!, sum: sumLedger(months.get(key)!) }
    const year = key.slice(0, 4)
    const list = years.get(year)
    if (list) list.push(month)
    else years.set(year, [month])
  }
  return [...years].map(([year, list]) => {
    const all = list.flatMap(m => m.rows)
    return { year, months: list, rows: all, sum: sumLedger(all) }
  })
}
