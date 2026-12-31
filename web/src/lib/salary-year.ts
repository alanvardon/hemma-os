/* salary-year.ts — the months and sums of a year in Löner. Pure, and only for
   showing: the transfer itself is worked out by buildSubmission in hushallsbudget.ts. */

import type { SalarySubmission } from './hushallsbudget'
import type { MonthView, Slot } from './loner'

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

/** Every month from the first to the last, oldest first, also those that nobody sent in. */
function entriesBetween(views: readonly MonthView[], first: string, last: string): MonthEntry[] {
  const byMonth = new Map(views.filter((view) => view.status !== 'empty').map((view) => [view.month, view]))
  const count = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1
  return Array.from({ length: count(last) - count(first) + 1 }, (_, i) => {
    const at = count(first) + i
    return monthKey(String(Math.floor(at / 12)), at % 12 + 1)
  }).flatMap((month): MonthEntry[] => {
    const view = byMonth.get(month)
    if (!view) return [{ key: month, view: emptyMonth(month), row: null, duplicate: false }]
    if (view.status !== 'complete') return [{ key: month, view, row: null, duplicate: false }]
    // Newest first in the view, so the ones it replaced stand before it.
    return view.duplicates.map((row, i) => ({ key: row.id ?? `${month}-${i}`, view, row, duplicate: i > 0 })).reverse()
  })
}
const sentInFor = (views: readonly MonthView[], year = '') => (
  views.filter((view) => view.status !== 'empty' && view.month.startsWith(year)).map((view) => view.month))

/** The year's months, oldest first, from the first with anything in it to the last
 *  (in this year: to this month). */
export function entriesOf(views: readonly MonthView[], year: string, thisMonth: string): MonthEntry[] {
  const months = sentInFor(views, year + '-')
  if (!months.length) return []
  if (thisMonth.startsWith(year + '-')) months.push(thisMonth)
  months.sort()
  return entriesBetween(views, months[0], months.at(-1)!)
}

/** The months to choose from, oldest first: from the first with anything in it to this
 *  one, and on to `next`, the one somebody's next salary goes to. */
export function monthRow(views: readonly MonthView[], thisMonth: string, next: string | null): MonthEntry[] {
  const months = [...sentInFor(views), thisMonth, ...(next ? [next] : [])].sort()
  return entriesBetween(views, months[0], months.at(-1)!)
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
