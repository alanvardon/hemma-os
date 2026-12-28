// huskalendern.ts — Huskalendern (the house's memory): the PURE core.
// Derives the vertical timeline around "today" from a flat list of house items.
// No DOM/storage/React — importable by a Deno Edge Function later (plan 72), so
// only self-contained date math here (mirrors lib/date.ts, duplicated to stay
// dependency-free for the Deno port).
//
// Two item kinds:
//  - 'log'      — something that was done on `date`. With `interval_years` it
//                 also projects a SOFT future milestone ("due again ≈ …").
//  - 'contract' — something that has a last day, `date`; flagged within `remind_days`.
//                 Mostly a contract that runs out, but in a work category
//                 (isJob) it is something to do that has not been done before.

export type HouseItemType = 'log' | 'contract'
export type HouseCategory = 'underhåll' | 'avtal' | 'besiktning' | 'övrigt'

export interface HouseItem {
  id: string
  created_at: string
  type: HouseItemType
  title: string
  category: string
  /** log: when it was done · contract: when it expires. YYYY-MM-DD or ''/null. */
  date: string | null
  cost: number | null
  vendor: string | null
  /** logs and jobs: "every N years" soft hint. */
  interval_years: number | null
  /** contracts: flag when within this many days of `date`. */
  remind_days: number
  notes: string | null
  /** Set on rows calculated from another tool (plan 210: deadlines.ts and
   * bank-deadlines.ts). Never stored: the store sends and caches its listed
   * columns only. */
  auto?: {
    source: 'rate-end' | 'bank-access'
    path: '/bolanekoll' | '/manadsavslut'
    /** It has already run out, whatever the time of day. */
    expired?: boolean
  }
}

/** Something to do by its `date`, as opposed to a contract that runs out on it. */
export function isJob(item: Pick<HouseItem, 'type' | 'category' | 'auto'>): boolean {
  return item.type === 'contract' && !item.auto && (item.category === 'underhåll' || item.category === 'besiktning')
}

export type ItemStatus = 'overdue' | 'soon' | 'ok' | 'none'

// Interval-hint items enter the "soon" (amber) window this many days before
// their projected next-due date — softer than a contract's own remind_days
// because the date itself is only an estimate.
export const INTERVAL_SOON_DAYS = 90

// ── Self-contained date helpers (no imports — Deno-portable) ─────────────────

const pad = (n: number) => String(n).padStart(2, '0')

/** Parse YYYY-MM-DD → a local Date at midnight, or null on bad/empty input. */
function parseISO(iso: string | null | undefined): Date | null {
  if (!iso || typeof iso !== 'string') return null
  const d = new Date(iso + 'T00:00:00')
  return isNaN(d.getTime()) ? null : d
}

function toISO(d: Date): string {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

/** Whole days from `today` to `target` (both YYYY-MM-DD); null on bad input. */
export function daysUntil(target: string | null, today: string): number | null {
  const dt = parseISO(target), dn = parseISO(today)
  if (!dt || !dn) return null
  return Math.round((dt.getTime() - dn.getTime()) / 86400000)
}

/** `iso` shifted by whole years, as YYYY-MM-DD. Leap-day overflow rolls forward
 * the way Date does (2028-02-29 + 1 år → 2029-03-01). null on bad input. */
export function addYearsISO(iso: string | null, years: number): string | null {
  const d = parseISO(iso)
  if (d == null || !isFinite(years)) return null
  d.setFullYear(d.getFullYear() + years)
  return toISO(d)
}

// ── Derivations ──────────────────────────────────────────────────────────────

/**
 * The next date this item is "due":
 *  - contract → its expiry `date`.
 *  - log with a positive `interval_years` → date + interval (soft estimate).
 *  - log without an interval → none (it's just history).
 * Returns YYYY-MM-DD or null.
 */
export function nextDue(item: HouseItem): string | null {
  if (!item || !item.date) return null
  if (item.type === 'contract') return item.date
  const iv = Number(item.interval_years)
  if (item.type === 'log' && isFinite(iv) && iv > 0) return addYearsISO(item.date, iv)
  return null
}

/**
 * Attention status relative to `today` (YYYY-MM-DD):
 *  - 'none'    — no future due date (a plain history log).
 *  - 'overdue' — the next-due date is in the past (< today).
 *  - 'soon'    — within the reminder window (contract: `remind_days`;
 *                interval hint: INTERVAL_SOON_DAYS).
 *  - 'ok'      — a future due date beyond the window.
 * Expiry/next-due falling exactly ON today counts as 'soon', not 'overdue',
 * unless the row is known to have run out already (`auto.expired`).
 */
export function status(item: HouseItem, today: string): ItemStatus {
  const due = nextDue(item)
  if (!due) return 'none'
  const days = daysUntil(due, today)
  if (days == null) return 'none'
  if (days < 0 || item.auto?.expired) return 'overdue'
  const window = item.type === 'contract'
    ? (isFinite(Number(item.remind_days)) ? Number(item.remind_days) : 60)
    : INTERVAL_SOON_DAYS
  return days <= window ? 'soon' : 'ok'
}

// ── What needs somebody (the page and the hub) ──

/** Items needing attention (soon/overdue), for the hub count. Sorted by nearest due date first. */
export function needsAttention(items: HouseItem[], today: string): HouseItem[] {
  return (items || [])
    .filter((it) => it && (status(it, today) === 'soon' || status(it, today) === 'overdue'))
    .sort((a, b) => {
      const da = daysUntil(nextDue(a), today) ?? Infinity
      const db = daysUntil(nextDue(b), today) ?? Infinity
      return da - db
    })
}

/** The nearest upcoming (non-past) milestone, for the hub tile when nothing
 * needs attention. null when there is no future milestone at all. */
export function nextMilestone(items: HouseItem[], today: string): { title: string; date: string; days: number } | null {
  let best: { title: string; date: string; days: number } | null = null
  for (const item of items || []) {
    const due = nextDue(item)
    if (!due) continue
    const days = daysUntil(due, today)
    if (days == null || days < 0) continue
    if (!best || days < best.days) best = { title: item.title, date: due, days }
  }
  return best
}
