/* konsult-view.ts — how Konsultkalkyl's result is shown: the weeks of a year, the coins
   of every 100 kr, the line of salaries with the best one, and the steps from invoice
   to pocket. Pure, and only for showing: every amount comes from `computeContracting`. */

import { layOut, type Step } from './drawn-figures'
import { computeContracting, type KonsultInputs, type KonsultResult } from './konsult'
import type { SwedishFigures } from './yearly-figures'

// ── The weeks of a year ──

export type WeekKind = 'work' | 'holiday' | 'sick' | 'off'
/** `part` of the week is `kind`; the rest of it is work. */
export interface Week { kind: WeekKind; part: number }

const WEEKS = 52
/** Where a holiday and a sick week often are. Only an example of a year. */
const HOLIDAYS = [29, 30, 28, 31, 52, 1, 27, 32, 8, 44, 15, 26, 33, 22]
const SICK = [6, 47, 11, 40, 3, 36, 19, 45, 13, 49]

/** The 52 weeks, with the holiday, the sick weeks and those that are not counted in their places. */
export function yearWeeks({ weeksPerYear, holidayWeeks, sickWeeks }: Pick<KonsultInputs, 'weeksPerYear' | 'holidayWeeks' | 'sickWeeks'>): Week[] {
  const weeks: Week[] = Array.from({ length: WEEKS }, () => ({ kind: 'work', part: 1 }))
  let left = Math.min(WEEKS, Math.max(0, weeksPerYear))
  const place = (kind: WeekKind, count: number, first: number[]) => {
    let rest = Math.max(0, count)
    for (const at of [...first, ...Array.from({ length: WEEKS }, (_, n) => WEEKS - n)]) {
      if (rest <= 0) return
      if (weeks[at - 1].kind !== 'work') continue
      weeks[at - 1] = { kind, part: Math.min(1, rest) }
      rest -= 1
    }
  }
  place('off', WEEKS - left, [])
  for (const [kind, count, first] of [['holiday', holidayWeeks, HOLIDAYS], ['sick', sickWeeks, SICK]] as const) {
    const taken = Math.min(left, Math.max(0, count))
    place(kind, taken, first)
    left -= taken
  }
  return weeks
}

// ── Where every 100 kr goes ──

export const PILES = ['pocket', 'pension', 'tax', 'costs', 'kept', 'missing'] as const
export type Pile = (typeof PILES)[number]
export type Counts = Record<Pile, number>
/** More coins than this say nothing. */
const MOST_COINS = 200

/**
 * How many of every 100 kr invoiced end up where, in whole kronor that add up. When the
 * company pays out more than it invoices, the coins are more than 100, and `missing` is
 * by how many. Null when nothing is invoiced, or nearly nothing.
 */
export function hundred(r: KonsultResult): Counts | null {
  if (!(r.revenue > 0)) return null
  const share = (amount: number) => Math.max(0, amount) / r.revenue * 100
  const missing = Math.round(share(-r.retainedProfit))
  const exact = { pocket: share(r.totalNetIncome), pension: share(r.lonevaxling), tax: share(r.totalTax), costs: share(r.otherCost), kept: share(r.retainedProfit) }
  const total = 100 + missing
  if (total > MOST_COINS) return null
  const keys = Object.keys(exact) as (keyof typeof exact)[]
  const counts = Object.fromEntries(keys.map((key) => [key, Math.floor(exact[key])])) as Record<keyof typeof exact, number>
  // The kronor that rounding left over go to those that lost the most by it.
  const lost = (key: keyof typeof exact) => exact[key] - counts[key]
  for (let left = total - keys.reduce((sum, key) => sum + counts[key], 0); left > 0; left--) {
    counts[keys.reduce((most, key) => (lost(key) > lost(most) ? key : most))] += 1
  }
  return { ...counts, missing }
}

export type Dealt = Record<Pile, readonly number[]>
export const NO_COINS: Dealt = { pocket: [], pension: [], tax: [], costs: [], kept: [], missing: [] }

/** The same coins in new piles: those on top of a pile that shrinks move to one that
 *  grows, and the others stay where they are. */
export function deal(before: Dealt, counts: Counts): Dealt {
  const spare = PILES.flatMap((pile) => before[pile].slice(counts[pile]))
  let next = Math.max(-1, ...PILES.flatMap((pile) => before[pile])) + 1
  const after: Record<Pile, readonly number[]> = { ...NO_COINS }
  for (const pile of PILES) {
    const coins = before[pile].slice(0, counts[pile])
    while (coins.length < counts[pile]) coins.push(spare.shift() ?? next++)
    after[pile] = coins
  }
  return after
}

// ── Salary or dividend ──

/** What ends up in the pocket in a month at a salary, everything else as it is. */
export const pocketAt = (inputs: KonsultInputs, figures: SwedishFigures) => (grossSalaryMonthly: number) =>
  computeContracting({ ...inputs, grossSalaryMonthly }, figures).totalNetIncome / 12

/** The highest salary, in whole kronor, that the invoices pay for. Null when they don't even cover the other costs. */
export function highestSalary(inputs: KonsultInputs, figures: SwedishFigures): number | null {
  const pays = (grossSalaryMonthly: number) => computeContracting({ ...inputs, grossSalaryMonthly }, figures).profitBeforeTax >= 0
  if (!pays(0)) return null
  // A salary costs at least itself, so the revenue is a limit.
  let low = 0, high = Math.ceil(computeContracting(inputs, figures).revenue / 12) + 1
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (pays(middle)) low = middle
    else high = middle
  }
  return low
}

const HUNDRED = 100
/**
 * The salary, in whole hundreds, that leaves the most in the pocket this year. Never more
 * than the invoices pay for: above that the calculation still counts the salary, though
 * the company has no money for it. What stays in the company is not counted as the
 * owner's, so the best salary is often the one that leaves nothing there.
 */
export function bestSalary(inputs: KonsultInputs, figures: SwedishFigures): { amount: number; pocket: number } | null {
  const highest = highestSalary(inputs, figures)
  if (highest === null) return null
  const pocket = pocketAt(inputs, figures)
  let from = 0, to = Math.floor(highest / HUNDRED) * HUNDRED
  let best = { amount: 0, pocket: pocket(0) }
  // Rises and falls more than once: look over all of it, then closer around the best.
  for (let step = Math.max(HUNDRED, Math.ceil(to / 400 / HUNDRED) * HUNDRED); ; step = Math.max(HUNDRED, Math.ceil(step / 20 / HUNDRED) * HUNDRED)) {
    for (let at = from; at < to + step; at += step) {
      const amount = Math.min(at, to), one = pocket(amount)
      if (one > best.pocket + 0.001) best = { amount, pocket: one }
    }
    if (step === HUNDRED) return best
    from = Math.max(0, best.amount - step)
    to = Math.min(to, best.amount + step)
  }
}

/** Where the line of salaries ends: a little past what the invoices pay for. */
export const salaryEnd = (highest: number | null) => Math.max(40_000, Math.ceil((highest ?? 0) * 1.12 / 10_000) * 10_000)

// ── From the invoice to the pocket ──

export const STEPS = ['revenue', 'costs', 'fees', 'corporate', 'kept', 'pension', 'dividend', 'salary', 'pocket'] as const
export type PocketKey = (typeof STEPS)[number]

/** Everything that is taken from what is invoiced, until the pocket is left. A year, in kronor. */
export const pocketSteps = (r: KonsultResult, per = 1): Step<PocketKey>[] => layOut<PocketKey>([
  { key: 'revenue', amount: r.revenue / per, total: true },
  { key: 'costs', amount: -r.otherCost / per },
  { key: 'fees', amount: -(r.employerFee + r.sarskildLoneskatt) / per },
  { key: 'corporate', amount: -r.corporateTax / per },
  { key: 'kept', amount: -r.retainedProfit / per },
  { key: 'pension', amount: -r.lonevaxling / per },
  { key: 'dividend', amount: -r.dividendTax / per },
  { key: 'salary', amount: -(r.municipalTax + r.stateTax - r.workTaxCredit) / per },
  { key: 'pocket', amount: r.totalNetIncome / per, total: true },
])

/** `total`: what the lines above it add up to. */
export type LineKey = keyof KonsultResult | 'fees'
export interface StepLine { key: LineKey; amount: number; total?: true }

/** How each step is worked out: together every line of the calculation. */
export function stepLines(r: KonsultResult, per = 1): Record<PocketKey, StepLine[]> {
  const plus = (key: keyof KonsultResult): StepLine => ({ key, amount: r[key] / per })
  // Not −0, which is written with a minus sign.
  const minus = (key: keyof KonsultResult): StepLine => ({ key, amount: 0 - r[key] / per })
  const total = (key: keyof KonsultResult): StepLine => ({ ...plus(key), total: true })
  return {
    revenue: [total('revenue')],
    costs: [total('otherCost')],
    fees: [plus('employerFee'), plus('sarskildLoneskatt'), { key: 'fees', amount: (r.employerFee + r.sarskildLoneskatt) / per, total: true }, plus('grossSalary'), total('totalSalaryCost')],
    corporate: [plus('revenue'), minus('otherCost'), minus('totalSalaryCost'), total('profitBeforeTax'), minus('corporateTax'), total('profitAfterTax')],
    kept: [plus('profitAfterTax'), minus('dividend'), total('retainedProfit')],
    pension: [plus('grossSalary'), minus('lonevaxling'), total('cashSalary')],
    dividend: [plus('dividend'), minus('dividendTax'), total('netDividend')],
    salary: [plus('cashSalary'), minus('municipalTax'), minus('stateTax'), plus('workTaxCredit'), total('netSalary')],
    pocket: [plus('netSalary'), plus('netDividend'), total('totalNetIncome')],
  }
}
