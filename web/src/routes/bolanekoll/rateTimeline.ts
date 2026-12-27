import { addDaysISO, dayBefore, effectiveRatePeriod, ratePeriodStatus } from '../../lib/mortgage'
import type { LoanPart, RatePeriod, RatePeriodStatus } from '../../lib/mortgage'

/** Positions are percent of the timeline's width. */
export interface TimelineBar {
  period: RatePeriod
  status: RatePeriodStatus
  left: number
  width: number
  /** Periods that overlap are drawn above each other. */
  lane: number
}

export interface PartTimeline {
  part: LoanPart
  bars: TimelineBar[]
  lanes: number
  /** Where a new rate is missing: after the last end date, or everywhere. */
  open: { left: number; width: number } | null
  /** Days from today on that no period covers, between two periods. */
  gaps: { from: string; to: string }[]
  /** Not started yet, in date order. */
  upcoming: RatePeriod[]
  overlaps: boolean
}

export interface RateTimeline {
  today: number
  years: { year: number; at: number }[]
  parts: PartTimeline[]
}

const YEAR = 365.25
/** How far the timeline reaches, whatever the dates are. */
const YEARS_BACK = 3, YEARS_AHEAD = 6
/** Room for a button after the last end date, also on a narrow phone. */
const OPEN_SHARE = 0.27
/** A year this close to "today", or to an edge, would be written over it. */
const YEAR_CLEAR = 12, EDGE_CLEAR = 5

function dayNumber(iso: string | null | undefined): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const time = Date.parse(iso + 'T00:00:00Z')
  return Number.isNaN(time) ? null : time / 86_400_000
}

interface Span { period: RatePeriod; start: number; /** The day after the last one. */ end: number }

/** Dates to positions, on one scale shared by every part. */
export function rateTimeline(parts: LoanPart[], periods: RatePeriod[], today: string): RateTimeline {
  const now = dayNumber(today)
  if (now == null) return { today: 0, years: [], parts: [] }

  const spans = parts.map(part => periods
    .filter(p => p?.loan_part_id === part.id && p.rate != null)
    .flatMap((period): Span[] => {
      const start = dayNumber(period.start_date)
      const last = dayNumber(period.end_date)
      // An end date that can't be read, or one before the start, has no bar to draw.
      if (start == null || (period.end_date && last == null) || (last != null && last < start)) return []
      return [{ period, start, end: last == null ? Infinity : last + 1 }]
    })
    .sort((a, b) => a.start - b.start || a.end - b.end))

  const all = spans.flat()
  const earliest = Math.min(now, ...all.map(s => s.start))
  const from = Math.min(now - YEAR / 2, Math.max(earliest, now - YEARS_BACK * YEAR))
  const cap = now + YEARS_AHEAD * YEAR
  const lastEnds = spans.map(list => Math.max(...list.map(s => s.end)))
  const to = Math.max(
    Math.min(cap, Math.max(now + YEAR / 2, ...all.map(s => Number.isFinite(s.end) ? s.end : s.start + YEAR))),
    ...lastEnds.filter(end => Number.isFinite(end) && end <= cap).map(end => from + (Math.max(end, from) - from) / (1 - OPEN_SHARE)),
  )
  const at = (day: number) => (Math.min(Math.max(day, from), to) - from) / (to - from) * 100
  const todayAt = at(now)

  const years: RateTimeline['years'] = []
  for (let year = Number(today.slice(0, 4)) - YEARS_BACK; year <= Number(today.slice(0, 4)) + YEARS_AHEAD + 1; year++) {
    const day = dayNumber(`${year}-01-01`)!
    if (day < from || day > to) continue
    const pos = at(day)
    if (Math.abs(pos - todayAt) >= YEAR_CLEAR && pos >= EDGE_CLEAR && pos <= 100 - EDGE_CLEAR) years.push({ year, at: pos })
  }

  return {
    today: todayAt,
    years,
    parts: parts.map((part, i) => {
      const mine = spans[i]
      const laneEnds: number[] = []
      const gaps: PartTimeline['gaps'] = []
      let covered = -Infinity
      const bars = mine.map(({ period, start, end }): TimelineBar => {
        if (start > covered && start > now && Number.isFinite(covered)) {
          const gapFrom = mine.find(s => s.end === covered)!.period.end_date!
          gaps.push({ from: addDaysISO(gapFrom, 1)!, to: dayBefore(period.start_date)! })
        }
        covered = Math.max(covered, end)
        let lane = laneEnds.findIndex(laneEnd => laneEnd <= start)
        if (lane < 0) lane = laneEnds.length
        laneEnds[lane] = end
        return { period, status: ratePeriodStatus(period, today), left: at(start), width: at(end) - at(start), lane }
      })
      const openFrom = mine.length ? at(lastEnds[i]) : 0
      return {
        part,
        bars: bars.filter(bar => bar.width > 0),
        lanes: Math.max(1, laneEnds.length),
        open: openFrom < 100 ? { left: openFrom, width: 100 - openFrom } : null,
        gaps,
        upcoming: mine.map(s => s.period).filter(p => ratePeriodStatus(p, today) === 'upcoming'),
        overlaps: laneEnds.length > 1,
      }
    }),
  }
}

/**
 * The last day of the rate this part has today, when nobody has entered what
 * comes after it. The rule is that of `rateEnds` in lib/deadlines, which
 * Huskalendern uses; that one groups the parts and keeps no balance or rate.
 */
export function undecidedRateEnd(part: LoanPart, periods: RatePeriod[], today: string): string | null {
  const end = effectiveRatePeriod(part, periods, today)?.end_date
  if (!end) return null
  const dayAfter = addDaysISO(end, 1)
  const next = dayAfter && effectiveRatePeriod(part, periods, dayAfter)
  return next && next.start_date === dayAfter ? null : end
}
