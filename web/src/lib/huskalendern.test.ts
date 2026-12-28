import { describe, it, expect } from 'vitest'
import {
  nextDue, status, needsAttention, nextMilestone, isJob, addYearsISO, daysUntil, INTERVAL_SOON_DAYS,
  type HouseItem,
} from './huskalendern'

// ── Fixture builder ───────────────────────────────────────────────────────────
function item(over: Partial<HouseItem>): HouseItem {
  return {
    id: over.id ?? 'x',
    created_at: '2026-01-01T00:00:00.000Z',
    type: over.type ?? 'log',
    title: over.title ?? 'Item',
    category: over.category ?? 'övrigt',
    date: over.date ?? null,
    cost: over.cost ?? null,
    vendor: over.vendor ?? null,
    interval_years: over.interval_years ?? null,
    remind_days: over.remind_days ?? 60,
    notes: over.notes ?? null,
    ...over,
  }
}

const TODAY = '2026-07-12'

// ── date helpers ──────────────────────────────────────────────────────────────
describe('date helpers', () => {
  it('addYearsISO crosses a year boundary and handles leap-day overflow', () => {
    expect(addYearsISO('2024-05-01', 3)).toBe('2027-05-01')
    // 2028-02-29 + 1yr → 2029 has no Feb 29 → rolls to Mar 1 (Date semantics).
    expect(addYearsISO('2028-02-29', 1)).toBe('2029-03-01')
    expect(addYearsISO(null, 2)).toBeNull()
    expect(addYearsISO('', 2)).toBeNull()
  })
  it('daysUntil is 0 for the same day and null on bad input', () => {
    expect(daysUntil(TODAY, TODAY)).toBe(0)
    expect(daysUntil('2026-07-13', TODAY)).toBe(1)
    expect(daysUntil('not-a-date', TODAY)).toBeNull()
  })
})

// ── nextDue ───────────────────────────────────────────────────────────────────
describe('nextDue', () => {
  it('contract → its expiry date', () => {
    expect(nextDue(item({ type: 'contract', date: '2027-03-01' }))).toBe('2027-03-01')
  })
  it('log with interval → date + interval', () => {
    expect(nextDue(item({ type: 'log', date: '2023-05-01', interval_years: 4 }))).toBe('2027-05-01')
  })
  it('log without interval → none', () => {
    expect(nextDue(item({ type: 'log', date: '2023-05-01' }))).toBeNull()
    expect(nextDue(item({ type: 'log', date: '2023-05-01', interval_years: 0 }))).toBeNull()
  })
  it('no date → none', () => {
    expect(nextDue(item({ type: 'contract', date: null }))).toBeNull()
  })
})

// ── status ────────────────────────────────────────────────────────────────────
describe('status', () => {
  it('no-interval log has status none', () => {
    expect(status(item({ type: 'log', date: '2020-01-01' }), TODAY)).toBe('none')
  })
  it('expiry exactly today counts as soon, not overdue', () => {
    expect(status(item({ type: 'contract', date: TODAY }), TODAY)).toBe('soon')
  })
  it('contract inside its remind window is soon; outside is ok', () => {
    // remind_days 60 → 2026-08-01 is 20 days out → soon; 2026-12-01 is far → ok.
    expect(status(item({ type: 'contract', date: '2026-08-01', remind_days: 60 }), TODAY)).toBe('soon')
    expect(status(item({ type: 'contract', date: '2026-12-01', remind_days: 60 }), TODAY)).toBe('ok')
  })
  it('a passed contract expiry is overdue', () => {
    expect(status(item({ type: 'contract', date: '2026-06-01' }), TODAY)).toBe('overdue')
  })
  it('interval hint uses the 90-day soft window, independent of remind_days', () => {
    // Due 2026-09-01 (~51 days) → within 90 → soon, even though remind_days is 60.
    const due = item({ type: 'log', date: '2022-09-01', interval_years: 4, remind_days: 60 })
    expect(nextDue(due)).toBe('2026-09-01')
    expect(daysUntil('2026-09-01', TODAY)! <= INTERVAL_SOON_DAYS).toBe(true)
    expect(status(due, TODAY)).toBe('soon')
    // Due 2027-01-01 (far) → ok.
    expect(status(item({ type: 'log', date: '2023-01-01', interval_years: 4 }), TODAY)).toBe('ok')
    // An interval already in the past → overdue.
    expect(status(item({ type: 'log', date: '2020-01-01', interval_years: 3 }), TODAY)).toBe('overdue')
  })
})

// ── isJob ─────────────────────────────────────────────────────────────────────
describe('isJob', () => {
  it('is work with a date, not a contract, a log or a row from another tool', () => {
    const work = { type: 'contract', date: '2026-09-01', category: 'underhåll' } as const
    expect(isJob(item(work))).toBe(true)
    expect(isJob(item({ ...work, category: 'besiktning' }))).toBe(true)
    expect(isJob(item({ ...work, category: 'avtal' }))).toBe(false)
    expect(isJob(item({ ...work, category: 'övrigt' }))).toBe(false)
    expect(isJob(item({ ...work, type: 'log' }))).toBe(false)
    expect(isJob(item({ ...work, auto: { source: 'rate-end', path: '/bolanekoll' } }))).toBe(false)
  })
  it('is due on its date, whatever its interval: that is counted from when it is done', () => {
    expect(nextDue(item({ type: 'contract', category: 'underhåll', date: '2026-09-01', interval_years: 3 }))).toBe('2026-09-01')
  })
})

// ── needsAttention / nextMilestone (hub + strip) ──────────────────────────────
describe('needsAttention', () => {
  it('collects soon + overdue, nearest first', () => {
    const items = [
      item({ id: 'ok', type: 'contract', date: '2027-12-01' }),           // ok
      item({ id: 'soon', type: 'contract', date: '2026-08-01' }),          // soon (20d)
      item({ id: 'over', type: 'contract', date: '2026-06-01' }),          // overdue
      item({ id: 'hist', type: 'log', date: '2020-01-01' }),              // none
    ]
    const flagged = needsAttention(items, TODAY)
    expect(flagged.map((i) => i.id)).toEqual(['over', 'soon'])
  })
})

describe('nextMilestone', () => {
  it('returns the nearest future milestone, ignoring overdue and history', () => {
    const items = [
      item({ id: 'over', type: 'contract', date: '2026-06-01' }),
      item({ id: 'near', type: 'contract', date: '2026-09-01', title: 'TV-paket' }),
      item({ id: 'far', type: 'contract', date: '2028-01-01' }),
    ]
    const m = nextMilestone(items, TODAY)
    expect(m?.title).toBe('TV-paket')
    expect(m?.date).toBe('2026-09-01')
  })
  it('returns null when nothing is upcoming', () => {
    expect(nextMilestone([item({ id: 'h', type: 'log', date: '2020-01-01' })], TODAY)).toBeNull()
  })
})

// ── Rows calculated from another tool (plan 210) ──────────────────────────────
describe('automatic rows', () => {
  const rateEnd = item({
    id: 'auto:rate-end:2026-09-10', type: 'contract', date: '2026-09-10', title: 'Villkorsändringsdag: Del 1',
    category: 'avtal', remind_days: 60, auto: { source: 'rate-end', path: '/bolanekoll' },
  })
  const bankAccess = item({
    id: 'auto:bank-access:x', type: 'contract', date: '2026-07-20', title: 'Bankåtkomst går ut: SEB Kort (du)',
    category: 'avtal', remind_days: 14, auto: { source: 'bank-access', path: '/manadsavslut' },
  })
  const saved = [
    item({ id: 'roof', type: 'log', date: '2024-05-01', title: 'Nytt tak' }),
    item({ id: 'el', type: 'contract', date: '2026-08-01', title: 'Elavtal' }),
    item({ id: 'tv', type: 'contract', date: '2027-02-01', title: 'TV-paket' }),
  ]
  const items = [rateEnd, ...saved, bankAccess]

  it('count like contracts in the attention strip and as the next milestone', () => {
    // 8, 20 and 60 days left; each inside its own window (14, 60 and 60).
    expect(needsAttention(items, TODAY).map((i) => i.id)).toEqual([bankAccess.id, 'el', rateEnd.id])
    expect(nextMilestone(items, TODAY)).toEqual({ title: bankAccess.title, date: '2026-07-20', days: 8 })
  })

  it('are treated exactly as the same contract without `auto`', () => {
    const plain = items.map(({ auto: _auto, ...rest }) => rest)
    const withoutAuto = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'auto' ? undefined : v)))
    expect(withoutAuto(needsAttention(items, TODAY))).toEqual(needsAttention(plain, TODAY))
    expect(nextMilestone(items, TODAY)).toEqual(nextMilestone(plain, TODAY))
  })
})
