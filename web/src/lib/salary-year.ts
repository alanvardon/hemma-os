/* salary-year.ts — what Löner draws: the two columns of a month and what moves
   between them, and the months and sums of a year. Pure, and only for showing:
   the transfer itself is worked out by buildSubmission in hushallsbudget.ts. */

import type { SalarySubmission } from './hushallsbudget'
import type { MonthView, Slot } from './loner'

const other = (slot: Slot): Slot => (slot === 'a' ? 'b' : 'a')

export interface Columns {
  /** How high each column is without what moves, 0–1 of the tallest salary. */
  a: number
  b: number
  /** Where the halves meet. */
  each: number
  /** What moves: on top of the giver before the transfer, and of the receiver after. Null when they are even. */
  piece: { from: Slot; before: Block; after: Block } | null
}
interface Block { bottom: number; height: number }

/** The heights for two salaries and the transfer that was worked out from them.
 *  A salary below zero has no height, so then the piece is lower where it lands. */
export function salaryColumns(incomeA: number, incomeB: number, transfer: { amount: number; from: Slot }): Columns {
  const top = Math.max(incomeA, incomeB)
  const high = (amount: number) => (top > 0 ? Math.min(1, Math.max(0, amount / top)) : 0)
  const each = high((incomeA + incomeB) / 2)
  if (transfer.amount < 0.5) return { a: high(incomeA), b: high(incomeB), each, piece: null }
  const { from } = transfer
  const gives = high(from === 'a' ? incomeA : incomeB)
  const gets = high(other(from) === 'a' ? incomeA : incomeB)
  return {
    a: from === 'a' ? Math.min(gives, each) : gets,
    b: from === 'b' ? Math.min(gives, each) : gets,
    each,
    piece: {
      from,
      before: { bottom: Math.min(gives, each), height: Math.max(0, gives - each) },
      after: { bottom: gets, height: Math.max(0, each - gets) },
    },
  }
}

/** One month in the year. A month can have several rows from before there could only be one (D6). */
export interface MonthEntry {
  key: string
  view: MonthView
  row: SalarySubmission | null
  duplicate: boolean
}

const emptyMonth = (month: string): MonthView => ({ month, status: 'empty', halves: {}, submission: null, duplicates: [] })
const monthKey = (year: string, month: number) => `${year}-${String(month).padStart(2, '0')}`

/** The years with anything in them, newest first. */
export function yearsOf(views: readonly MonthView[]): string[] {
  const years = new Set(views.filter((view) => view.status !== 'empty').map((view) => view.month.slice(0, 4)))
  return [...years].sort((x, y) => y.localeCompare(x))
}

/** The year's months, oldest first, from the first with anything in it to the last
 *  (in this year: to this month). Those in between that nobody sent in are there too. */
export function entriesOf(views: readonly MonthView[], year: string, thisMonth: string): MonthEntry[] {
  const byMonth = new Map(views.filter((view) => view.status !== 'empty' && view.month.startsWith(year + '-')).map((view) => [view.month, view]))
  if (!byMonth.size) return []
  const months = [...byMonth.keys(), ...(thisMonth.startsWith(year + '-') ? [thisMonth] : [])].map((month) => Number(month.slice(5)))
  const first = Math.min(...months), last = Math.max(...months)
  return Array.from({ length: last - first + 1 }, (_, i) => monthKey(year, first + i)).flatMap((month): MonthEntry[] => {
    const view = byMonth.get(month)
    if (!view) return [{ key: month, view: emptyMonth(month), row: null, duplicate: false }]
    if (view.status !== 'complete') return [{ key: month, view, row: null, duplicate: false }]
    // Newest first in the view, so the ones it replaced stand before it.
    return view.duplicates.map((row, i) => ({ key: row.id ?? `${month}-${i}`, view, row, duplicate: i > 0 })).reverse()
  })
}

export interface YearSum {
  /** How many finished months. */
  months: number
  a: number
  b: number
  /** What the year's transfers come to: from one to the other, or 0. */
  net: { from: Slot; amount: number }
}

/** What was earned in the year's finished months, and the transfers against each other. */
export function yearSum(subs: readonly SalarySubmission[], year: string): YearSum {
  let a = 0, b = 0, fromA = 0
  const rows = subs.filter((row) => String(row.month || '').startsWith(year + '-'))
  for (const row of rows) {
    a += row.income_a || 0
    b += row.income_b || 0
    fromA += (row.transfer_from === 'b' ? -1 : 1) * (row.transfer_amount || 0)
  }
  return { months: rows.length, a, b, net: { from: fromA < 0 ? 'b' : 'a', amount: Math.abs(fromA) } }
}

/** The months a new salary can be for, newest first: from next month and three years back. */
export function monthsToChoose(thisMonth: string, back = 36): string[] {
  const [year, month] = thisMonth.split('-').map(Number)
  return Array.from({ length: back + 2 }, (_, i) => {
    const at = year * 12 + (month - 1) + 1 - i
    return monthKey(String(Math.floor(at / 12)), at % 12 + 1)
  })
}

/** Where somebody's next salary goes: this month, or else the next one. Null when both are in. */
export function nextMonthFor(views: readonly MonthView[], slot: Slot, thisMonth: string): string | null {
  const [next, now] = monthsToChoose(thisMonth, 0)
  return [now, next].find((month) => !views.find((view) => view.month === month)?.halves[slot]) ?? null
}
