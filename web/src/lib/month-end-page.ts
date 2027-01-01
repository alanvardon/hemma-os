// month-end-page.ts — the month page of Månadsavslut: which month it is about, how far
// both people have come, and which of its three steps is next. Pure.
import { stockholmTodayISO } from './date'
import { monthKey, monthsLeft } from './manadsavslut'

/** Months where everything that was sorted is settled, newest first. */
export function settledMonths(items: readonly { date_purchased: string; paid: boolean }[]): string[] {
  const open = new Set(items.filter((item) => !item.paid).map((item) => monthKey(item.date_purchased)))
  return monthsLeft(items.filter((item) => item.paid).map((item) => item.date_purchased)).filter((key) => !open.has(key))
}

/** Months that have been settled and have nothing new to settle. Something can still wait
 *  in them (not sorted, or to talk about): that is for the next time they are settled. */
export function closedMonths(items: readonly { date_purchased: string; paid: boolean; pending: boolean }[]): string[] {
  const open = new Set(items.filter((item) => !item.paid && !item.pending).map((item) => monthKey(item.date_purchased)))
  return monthsLeft(items.filter((item) => item.paid).map((item) => item.date_purchased)).filter((key) => !open.has(key))
}

/** Where to go on after a month: the next later one that is to do, else the earliest. */
export function nextMonth(todo: readonly string[], month: string): string | undefined {
  const others = todo.filter((key) => key !== '' && key !== month).sort()
  return (month === 'all' ? undefined : others.find((key) => key > month)) ?? others[0]
}

/** The month the page opens on: the newest one before this month with something left to
 *  do, else the newest with something left, else the one that was settled last. */
export function openingMonth(left: readonly string[], settled: readonly string[], todayISO: string): string {
  const now = monthKey(todayISO)
  return left.find((key) => key !== '' && key < now) ?? left[0] ?? settled[0] ?? 'all'
}

/** The month a settlement is named after: the one that is settled. With purchases from
 *  more than one, the calendar month that ended last. '' when it has no date. */
export function settlementMonth(month: string, purchases: readonly { date_purchased: string }[], todayISO: string): string {
  if (month !== 'all') return month
  const months = new Set(purchases.map((one) => monthKey(one.date_purchased)))
  if (months.size === 1) return [...months][0]
  const [year, now] = todayISO.split('-').map(Number)
  return now === 1 ? `${year - 1}-12` : `${year}-${String(now - 1).padStart(2, '0')}`
}

/** The months to choose from, oldest first; '' (no date) last. */
export function monthTabs(left: readonly string[], settled: readonly string[], month: string): string[] {
  return [...new Set([...left, ...settled.slice(0, 1), ...(month === 'all' ? [] : [month])])]
    .sort((x, y) => (x === '' ? 1 : y === '' ? -1 : x.localeCompare(y)))
}

/** YYYY-MM → a count, as the database tells it. Null when it can't be read as that. */
export function readLeftCounts(raw: unknown): Readonly<Record<string, number>> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const counts = Object.entries(raw)
  return counts.every(([key, n]) => /^\d{4}-\d{2}$/.test(key) && Number.isInteger(n) && n >= 0) ? Object.fromEntries(counts) as Record<string, number> : null
}

/**
 * How far somebody has come with a month.
 * - `unknown`: the app was not told.
 * - `byHand`: no bank is connected, so only they know whether everything is in.
 * - `left`: so many purchases are not sorted.
 * - `stale`: nothing is left of what has come in, but their bank was not asked since the
 *   month ended (this month: not today), so more can come. `since` is when it was.
 * - `done`
 */
export type Progress = { kind: 'unknown' } | { kind: 'byHand' } | { kind: 'left'; n: number } | { kind: 'stale'; since: string | null } | { kind: 'done' }

/** `month`: YYYY-MM, '' or 'all'. `newest` is the newest month in 'all'. */
export function progressOf({ counts, accounts, month, newest, todayISO }: {
  counts: Readonly<Record<string, number>> | null
  accounts: readonly { last_sync_at: string | null }[]
  month: string; newest: string; todayISO: string
}): Progress {
  if (!counts) return { kind: 'unknown' }
  const n = month === 'all' ? Object.values(counts).reduce((sum, one) => sum + one, 0) : counts[month] ?? 0
  if (n) return { kind: 'left', n }
  if (!accounts.length) return { kind: 'byHand' }
  const until = month === 'all' ? newest : month
  if (until === '') return { kind: 'done' }
  const over = until < monthKey(todayISO)
  // The card that was asked longest ago decides.
  const asked = accounts.map(({ last_sync_at }) => { const at = Date.parse(last_sync_at ?? ''); return Number.isFinite(at) ? stockholmTodayISO(new Date(at)) : null })
  const enough = (day: string | null) => day !== null && (over ? monthKey(day) > until : day >= todayISO)
  if (asked.every(enough)) return { kind: 'done' }
  return { kind: 'stale', since: asked.includes(null) ? null : (asked as string[]).sort()[0] }
}

/** What can be said about the sum. `none`: the app can't know, and says so in words. */
export type SumState = 'settled' | 'open' | 'soFar' | 'final' | 'none'
export function sumState({ settled, mine, talk, partner, over }: {
  settled: boolean; mine: Progress; talk: number; partner: Progress
  /** The month has ended. */
  over: boolean
}): SumState {
  if (settled) return 'settled'
  if (talk || [mine, partner].some(({ kind }) => kind === 'left' || kind === 'stale') || mine.kind === 'unknown') return 'open'
  if (!over) return 'soFar'
  return partner.kind === 'done' ? 'final' : 'none'
}

export type StepNumber = 1 | 2 | 3
/** What there is to do: sort one's own, look at what is shared, settle. That step opens
 *  by itself; the others are opened by the user. */
export function stepNow({ settled, left, talk, partner }: { settled: boolean; left: number; talk: number; partner: Progress }): StepNumber {
  if (settled) return 3
  if (left) return 1
  return !talk && partner.kind === 'done' ? 3 : 2
}

/** The day a purchase that is added to a month starts on: today, or in another month the
 *  day in it that is closest to today. */
export function dayIn(month: string, todayISO: string): string {
  const now = monthKey(todayISO)
  if (!/^\d{4}-\d{2}$/.test(month) || month === now) return todayISO
  return month > now ? month + '-01' : `${month}-${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()}`
}
