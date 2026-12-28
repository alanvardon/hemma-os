// What the House calendar shows: what is ahead, where it sits on the ring of the year,
// how full a contract's bar is, and what has been done. Pure: huskalendern.ts has the rules.
import { daysUntil, isJob, nextDue, status, type HouseItem, type ItemStatus } from './huskalendern'

/** Something to do, or something that runs out. */
export interface Ahead {
  /** The item's id. */
  id: string
  item: HouseItem
  kind: 'job' | 'contract'
  date: string
  days: number
  /** Worked out from when it was last done, so the date is about. */
  soft: boolean
  status: ItemStatus
}

/** Everything with a date ahead or overdue, the most urgent first. */
export function aheadOf(items: readonly HouseItem[], today: string): Ahead[] {
  return items.flatMap((item): Ahead[] => {
    // Something entered as done on a day that has not come: it is planned.
    const planned = item.type === 'log' && (daysUntil(item.date, today) ?? 0) > 0
    const date = planned ? item.date : nextDue(item)
    const days = daysUntil(date, today)
    if (!date || days === null) return []
    return [{
      id: item.id, item, date, days,
      kind: item.type === 'log' || isJob(item) ? 'job' : 'contract',
      soft: item.type === 'log' && !planned,
      status: planned ? 'ok' : status(item, today),
    }]
  }).sort((a, b) => a.days - b.days || a.item.title.localeCompare(b.item.title))
}

export const needsYou = (one: Ahead) => one.status === 'overdue' || one.status === 'soon'

// ── The ring: twelve equal months, January from the top, clockwise ──

/** Where in the year a day is, in months: 0 is 1 January, 6.5 the middle of July. */
export function monthsInto(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  return month - 1 + (day - 1) / new Date(year, month, 0).getDate()
}

/** So far apart that the dots don't touch, in months. The first also keeps clear of today. */
const GAP = 0.36, FIRST = 0.6

export interface RingDot { one: Ahead; /** Months after today, 0 up to 12. */ at: number }

/** The dots for the year ahead. What is overdue waits at today. Those too close to
 *  each other are moved apart, and never change places. */
export function ringDots(ahead: readonly Ahead[], today: string): RingDot[] {
  const start = monthsInto(today)
  const inYear = ahead.filter((one) => one.days < 0 || monthsAhead(one.date, today) < 12)
  const gap = Math.min(GAP, 12 / (inYear.length + 2)), first = Math.min(FIRST, gap * 1.7)
  const dots = inYear.map((one) => ({ one, at: one.days <= 0 ? 0 : (monthsInto(one.date) - start + 12) % 12 }))
  dots.forEach((dot, i) => { dot.at = Math.max(dot.at, i ? dots[i - 1].at + gap : first) })
  // From the end, in case the last ones were pushed past today.
  for (let i = dots.length - 1; i >= 0; i--) dots[i].at = Math.min(dots[i].at, (dots[i + 1]?.at ?? 12) - gap)
  return dots
}

function monthsAhead(date: string, today: string): number {
  return (Number(date.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + (monthsInto(date) - monthsInto(today))
}

/** The dot nearest to a place on the ring, `at` months after today. */
export function nearestDot(dots: readonly RingDot[], at: number): RingDot | null {
  const away = (dot: RingDot) => { const by = Math.abs(dot.at - at); return Math.min(by, 12 - by) }
  return dots.reduce<RingDot | null>((best, dot) => (!best || away(dot) < away(best) ? dot : best), null)
}

export type Season = 'winter' | 'spring' | 'summer' | 'autumn'
export const seasonAt = (months: number): Season =>
  (['winter', 'spring', 'summer', 'autumn'] as const)[Math.floor(((months + 1) % 12) / 3)]

// ── Contracts ──

/** How full the bar is: a year or more is all of it. */
export const yearLeft = (days: number) => Math.min(1, Math.max(0, days / 365))

// ── What has been done ──

export interface DoneYear { year: number; items: HouseItem[]; cost: number }

/** Every year in which something was done, the latest first. */
export function doneYears(items: readonly HouseItem[], today: string): DoneYear[] {
  const years = new Map<number, HouseItem[]>()
  for (const item of items) {
    if (item.type !== 'log' || !item.date) continue
    const days = daysUntil(item.date, today)
    if (days === null || days > 0) continue
    const year = Number(item.date.slice(0, 4))
    years.set(year, [...years.get(year) ?? [], item])
  }
  return [...years].sort(([a], [b]) => b - a).map(([year, done]) => ({
    year,
    items: done.sort((a, b) => b.date!.localeCompare(a.date!) || a.title.localeCompare(b.title)),
    cost: done.reduce((sum, item) => sum + (item.cost ?? 0), 0),
  }))
}

/** The same work done earlier, the latest first. */
export function earlierTimes(item: HouseItem, items: readonly HouseItem[], today: string): HouseItem[] {
  const name = item.title.trim().toLowerCase()
  return doneYears(items, today).flatMap((year) => year.items).filter((one) => one.id !== item.id && one.title.trim().toLowerCase() === name)
}

/** A phone number in what was written about who did it, to call. */
export function phoneIn(text: string | null): string | null {
  const found = text?.match(/(?:\+|\b0)\d[\d\s-]{5,}\d/)?.[0]
  return found ? found.replace(/[\s-]/g, '') : null
}
