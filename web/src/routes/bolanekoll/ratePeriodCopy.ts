// ratePeriodCopy.ts — the copy for the rate-period save contract
// (plan 127 §3), kept in one place so the dialog's live validation, the
// workspace's save failures and the tests all quote the same sentences.
//
// Every message names the concrete repair where one exists: a rate-period
// conflict is always fixable by hand, and a message that only says "kunde inte
// spara" leaves the owner with an overlapping timeline and no instruction.
import { addDaysISO, dayBefore } from '../../lib/mortgage'
import type { RatePeriod, RatePeriodNeighbours, RatePeriodStatus, RatePeriodTransitionReason } from '../../lib/mortgage'
import { fmtPct } from './shared'
import type { BolanekollMessages } from './messages'

/** Plan 127 §5 — the word shown next to an open-ended period in the history
 * list, replacing the old "nu · now" placeholder. */
export function ratePeriodStatusLabel(status: RatePeriodStatus, t: BolanekollMessages): string {
  return t.periodStatus[status]
}

/**
 * Copy for a rejected draft. `neighbours` lets the two timeline reasons name
 * the exact date to use; without it they fall back to wording that still tells
 * the owner what to change.
 */
export function ratePeriodInvalidMessage(
  reason: RatePeriodTransitionReason,
  neighbours: RatePeriodNeighbours | null | undefined,
  t: BolanekollMessages,
): string {
  const c = t.periodCopy
  switch (reason) {
    case 'invalid-date':
      return c.invalidDate
    case 'invalid-rate':
      return c.invalidRate
    case 'start-after-end':
      return c.startAfterEnd
    case 'duplicate-start':
      return c.duplicateStart
    case 'gap-before': {
      // The predecessor closed before the draft starts, so the days between are
      // uncovered. Plan 127 §2 is explicit: do NOT offer to stretch the old
      // rate over days it never governed — name the contiguous date instead.
      const contiguous = neighbours?.previous?.end_date
        ? addDaysISO(neighbours.previous.end_date, 1)
        : null
      return contiguous ? c.gapAt(contiguous) : c.gap
    }
    case 'overlap-after': {
      const required = neighbours?.next?.start_date ? dayBefore(neighbours.next.start_date) : null
      return required ? c.overlapAt(required) : c.overlap
    }
  }
}

/** Disclosed before saving, so the write matches what the owner was shown. */
export function predecessorCloseDisclosure(previous: RatePeriod, endDate: string, t: BolanekollMessages): string {
  const rate = previous.rate != null ? fmtPct(previous.rate) : '—'
  return t.periodCopy.disclosure(rate, t.rateType[previous.rate_type] ?? t.rateType.rörlig, endDate)
}

/**
 * The one failure the deliberately non-atomic write (plan 127 Fix 3) can leave
 * behind: the new period is stored but its predecessor still runs past it. The
 * message must name the date, because repairing it by hand is the whole reason
 * the atomic RPC was cut.
 */
export function predecessorCloseFailedMessage(endDate: string, t: BolanekollMessages): string {
  return t.periodCopy.closeFailed(endDate)
}

/**
 * Plan 127 §2 — the delta shown beside the new rate once a valid number is
 * entered, e.g. "+0,36 pp". Built on `fmtPct` (never re-derives Swedish
 * number formatting) with its " %" suffix swapped for " pp" (percentage
 * points, not a percentage), and an explicit sign so the meaning never rests
 * on colour alone.
 */
export function rateDeltaLabel(currentRate: number, enteredRate: number): string {
  const delta = enteredRate - currentRate
  const magnitude = fmtPct(Math.abs(delta)).replace(' %', ' pp')
  if (delta > 0) return `+${magnitude}`
  if (delta < 0) return `−${magnitude}`
  return `±${magnitude}`
}
