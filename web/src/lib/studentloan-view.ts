/* studentloan-view.ts — how the student loan is shown: every year it could be paid in,
   which choice is the cheapest, and what would change that. Pure: every amount comes
   from lib/studentloan.ts. */

import { simulateStrategy, type StudentLoanInputs, type StudentLoanResult } from './studentloan'

// ── The years ──

/** What it costs, in pounds, if everything that is left is paid in one go that year. */
export interface PayYear {
  year: number
  /** Nothing is paid in one go: the loan runs until it is paid off or written off. The last one. */
  run: boolean
  /** In today's money. */
  pv: number
  /** As it is paid: `monthly` and `lump` together. */
  nominal: number
  monthly: number
  lump: number
  writtenOff: number
}

/** From paying it all now to letting it run. Ends when there is no loan left. Empty when
 *  it should have been written off already. */
export function payYears(inputs: StudentLoanInputs, result: StudentLoanResult): PayYear[] {
  const now = inputs.current_year, left = result.writeoff_year - now
  if (left <= 0) return []
  const cleared = result.cleared_month_index
  const end = cleared === null ? left : Math.min(left, Math.floor(cleared / 12) + 1)
  const years = Array.from({ length: end }, (_, n): PayYear => {
    const { nominal, pv } = simulateStrategy(inputs, n * 12), lump = result.balance_series[n].balance_gbp
    return { year: now + n, run: false, pv, nominal, monthly: nominal - lump, lump, writtenOff: 0 }
  })
  const { nominal_gbp: nominal, pv_gbp: pv } = result.ride_it_out
  return [...years, { year: now + end, run: true, pv, nominal, monthly: nominal, lump: 0, writtenOff: result.outcome === 'written_off' ? result.balance_series.at(-1)!.balance_gbp : 0 }]
}

/** The amount at a place between two years, for a line that is drawn or a point that glides. */
export function costAt(years: readonly PayYear[], at: number): number {
  const place = Math.min(years.length - 1, Math.max(0, at)), before = Math.floor(place)
  const from = years[before].pv
  return before === place ? from : from + (years[before + 1].pv - from) * (place - before)
}

// ── The cheapest ──

export interface Cheapest {
  way: 'run' | 'now' | 'later'
  /** Its place in `payYears`. */
  at: number
  /** How much less than the other choice, in today's money: than paying it all now when
   *  it is cheapest to let it run, and else than letting it run. */
  gain: number
}

export function cheapest(result: StudentLoanResult, years: readonly PayYear[]): Cheapest {
  if (result.recommendation === 'never') return { way: 'run', at: years.length - 1, gain: Math.max(0, result.pay_off_now.pv_gbp - result.ride_it_out.pv_gbp) }
  return { way: result.recommendation === 'pay_now' ? 'now' : 'later', at: Math.floor((result.optimal_month_index ?? 0) / 12), gain: result.savings_gbp }
}

// ── What would change the answer ──

export type Lever = 'income_sek' | 'opportunity_rate_pct' | 'fx_sek_per_gbp'
export const LEVERS: readonly Lever[] = ['income_sek', 'opportunity_rate_pct', 'fx_sek_per_gbp']
/** `step`: how round the amounts are. Nobody has use for a tip outside `min` and `max`. */
const REACH: Record<Lever, { step: number; min: number; max: number }> = {
  income_sek: { step: 10_000, min: 0, max: 2_000_000 },
  opportunity_rate_pct: { step: 0.1, min: 0, max: 12 },
  fx_sek_per_gbp: { step: 0.1, min: 6, max: 25 },
}

export interface Tip {
  lever: Lever
  /** The first round amount where the other choice is cheaper. */
  value: number
  /** That is at this amount or more, and else at this or less. */
  more: boolean
}

/**
 * Whether letting it run is the cheapest, from one run of the calculation instead of one
 * for every month. With the same rates all the time waiting never helps: a sum that grows
 * faster than it is discounted only gets dearer, and otherwise not paying it at all is
 * cheaper still. So the only other choice is to pay now. Tested against the calculation.
 */
export const runIsCheapest = (inputs: StudentLoanInputs) => simulateStrategy(inputs, null).pv <= Math.max(0, inputs.balance_gbp) + 1e-9

/** The nearest amount, of one thing at a time, that changes the answer. */
export function tips(inputs: StudentLoanInputs): Tip[] {
  const now = runIsCheapest(inputs)
  return LEVERS.flatMap((lever): Tip | [] => {
    const { step, min, max } = REACH[lever], from = inputs[lever]
    const round = (n: number) => Number((n * step).toFixed(1))
    const tipped = (value: number) => value >= min && value <= max && runIsCheapest({ ...inputs, [lever]: value }) !== now
    // Rounded first, or 4 / 0.1 is a little less than 40.
    const place = Number((from / step).toFixed(6)), below = Math.ceil(place) - 1, above = Math.floor(place) + 1
    const last = Math.max(below - Math.ceil(min / step), Math.floor(max / step) - above)
    for (let n = 0; n <= last; n++) {
      const less = round(below - n), more = round(above + n)
      const nearer = from - less <= more - from ? [less, more] : [more, less]
      const value = nearer.find(tipped)
      if (value !== undefined) return { lever, value, more: value > from }
    }
    return []
  })
}

// ── The coins ──

export const LOAN_PILES = ['monthly', 'lump', 'writtenOff'] as const
export type LoanPile = (typeof LOAN_PILES)[number]
const MOST_COINS = 72

/** What a coin is worth, in pounds: the same for every year, so that they can be compared. */
export function coinWorth(years: readonly PayYear[]): number {
  const most = Math.max(0, ...years.map((one) => one.nominal + one.writtenOff))
  for (let size = 10; ; size *= 10) for (const worth of [size, 2 * size, 5 * size]) if (most / worth <= MOST_COINS) return worth
}

export const loanCoins = (one: PayYear, worth: number) =>
  Object.fromEntries(LOAN_PILES.map((pile) => [pile, Math.round(one[pile] / worth)])) as Record<LoanPile, number>
