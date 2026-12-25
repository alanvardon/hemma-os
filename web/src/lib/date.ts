// Shared date helpers — kept apart from the tool-specific math libs.

/** Today's local date as YYYY-MM-DD. */
export function todayISO(): string {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

/** Today's date (YYYY-MM-DD) on the Europe/Stockholm calendar, whatever the device zone. */
export function stockholmTodayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** The current income year: it changes at midnight in Sweden, not on the device. */
export function stockholmYear(now?: Date): number {
  return Number(stockholmTodayISO(now).slice(0, 4))
}

/** Whole days from `today` to `target` (both YYYY-MM-DD); null on bad input. */
export function daysUntil(target: string, today: string): number | null {
  const dt = new Date(target + 'T00:00:00'), dn = new Date(today + 'T00:00:00')
  if (isNaN(dt.getTime()) || isNaN(dn.getTime())) return null
  return Math.round((dt.getTime() - dn.getTime()) / 86400000)
}

/** `iso` shifted by whole days, as YYYY-MM-DD; null on an unparseable date or a
 * non-finite offset. Built on Date arithmetic, so month, year and leap
 * boundaries fall out for free (2028-03-01 shifted by −1 → 2028-02-29). */
export function addDaysISO(iso: string, days: number): string | null {
  if (!isFinite(days)) return null
  const d = new Date(iso + 'T00:00:00')
  if (isNaN(d.getTime())) return null
  d.setDate(d.getDate() + days)
  const p = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

/** The calendar day before `iso`; null on an unparseable date. */
export function dayBefore(iso: string): string | null {
  return addDaysISO(iso, -1)
}

/** `iso` shifted by whole years, as YYYY-MM-DD. Leap-day overflow rolls
 * forward the way Date does (2028-02-29 − 5 år → 2023-03-01). */
export function addYearsISO(iso: string, years: number): string {
  const d = new Date(iso + 'T00:00:00')
  d.setFullYear(d.getFullYear() + years)
  const p = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}
