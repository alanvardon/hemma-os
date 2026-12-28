// huskalendern-store.ts — persistence for Huskalendern. Reads and writes
// Supabase rows → `house_items`, with a scoped durable cache/outbox. Row-store
// pattern à la manadsavslut-store:
// per-row insert/update/delete, NEVER delete-then-insert (plan 43), save errors
// surface via throw so the route can toast them (plan 44). No legacy pre-cloud
// key exists (new tool), so there is no first-login import step.
//
// Reads go through readTable (cloud-read.ts), which falls back to the cache;
// writes surface via throw (toPersistenceError).

import { isJob, type HouseItem } from './huskalendern'
import { readTable } from './cloud-read'
import { genId } from './id'
import { stamp } from './store-helpers'
import { syncCoordinator, type SyncScope } from './sync'
import { cachedTombstoneIds, queueTableDelete, queueTableUpsert, registerTableSync, withoutTombstones } from './sync-table'

const CACHE_KEY = 'bostadskalkyl_house_items_cache_v1'
const TABLE = 'house_items'
const RESOURCE = TABLE
const VERSION = 1

interface Envelope { version: number; items: HouseItem[] }

// Coerce a loaded row (cloud or cache) into a well-formed HouseItem with safe
// defaults, so malformed/legacy JSON can't crash the timeline math. Idempotent.
export function normalizeItem(raw: unknown): HouseItem {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const type = r.type === 'contract' ? 'contract' : 'log'
  const num = (v: unknown): number | null => {
    if (v == null || v === '') return null
    const n = Number(v)
    return isFinite(n) ? n : null
  }
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
  const category = typeof r.category === 'string' && r.category ? r.category : 'övrigt'
  return {
    id: typeof r.id === 'string' ? r.id : genId('house'),
    created_at: typeof r.created_at === 'string' ? r.created_at : new Date().toISOString(),
    type,
    title: typeof r.title === 'string' ? r.title : '',
    category,
    date: str(r.date),
    cost: num(r.cost),
    vendor: str(r.vendor),
    // A contract runs out once; what is done comes back.
    interval_years: type === 'log' || isJob({ type, category }) ? num(r.interval_years) : null,
    remind_days: (() => { const n = Number(r.remind_days); return isFinite(n) && n > 0 ? n : 60 })(),
    notes: str(r.notes),
  }
}

// Ascending by milestone date is the timeline's job; the store keeps rows in a
// stable created_at order so the cache and cloud lists agree.
function sortedByDate<T extends { date: string | null; created_at: string }>(rows: T[]): T[] {
  return rows.slice().sort((a, b) =>
    String(a.date || '').localeCompare(String(b.date || '')) ||
    String(a.created_at || '').localeCompare(String(b.created_at || '')))
}

// ── Column projector — send exactly the table columns; OMIT household_id +
// updated_at so the column default (current_household()) and the moddatetime
// trigger fill them. The client must never send those.
function _row(it: HouseItem): Record<string, unknown> {
  return {
    id: it.id, created_at: it.created_at,
    type: it.type, title: it.title, category: it.category,
    date: it.date || null, cost: it.cost, vendor: it.vendor || null,
    interval_years: it.interval_years,
    remind_days: it.remind_days, notes: it.notes || null,
  }
}

// Project a partial patch to columns (defined keys only). normalizeItem then
// clears the interval of a row that became a contract.
function _patch(patch: Partial<HouseItem>): Record<string, unknown> {
  const cols: (keyof HouseItem)[] = ['type', 'title', 'category', 'date', 'cost',
    'vendor', 'interval_years', 'remind_days', 'notes']
  const out: Record<string, unknown> = {}
  for (const c of cols) if (c in patch) out[c] = (patch as Record<string, unknown>)[c]
  if ('date' in patch) out.date = patch.date || null
  return out
}

// ── localStorage cache (offline fallback) ───────────────────────────────────
function _readCache(): Envelope {
  return _readCacheFrom(syncCoordinator.captureScope())
}

function _readCacheFrom(scope: SyncScope): Envelope {
  const empty: Envelope = { version: VERSION, items: [] }
  try {
    const raw = scope.read(CACHE_KEY)
    if (!raw) return empty
    const d = JSON.parse(raw) as Record<string, unknown>
    if (!d || typeof d !== 'object') return empty
    return { version: VERSION, items: Array.isArray(d.items) ? d.items.map(normalizeItem) : [] }
  } catch { return empty }
}

function _writeCache(env: Envelope): void {
  try { syncCoordinator.writeScoped(CACHE_KEY, JSON.stringify({ version: VERSION, items: env.items })) }
  catch { /* private mode / quota — cache is best-effort */ }
}

function _patchCache(fn: (env: Envelope) => void): void {
  const env = _readCache(); fn(env); _writeCache(env)
}

// Synchronous snapshot of the write-through cache, sorted to MATCH listItems(),
// so the hub can seed its Huskalendern stat on the first paint. Cold cache →
// empty array.
export function cachedSnapshot(): { items: HouseItem[] } {
  const scope = syncCoordinator.captureScope()
  return { items: sortedByDate(withoutTombstones(_readCacheFrom(scope).items, cachedTombstoneIds(scope, RESOURCE))) }
}

registerTableSync(RESOURCE, TABLE)

// ── Items ──────────────────────────────────────────────────────────────────
export async function listItems(): Promise<HouseItem[]> {
  const read = await readTable<HouseItem>({
    table: TABLE,
    resource: RESOURCE,
    dirty: [RESOURCE],
    scope: syncCoordinator.captureScope(),
    readCache: (scope) => _readCacheFrom(scope).items,
    writeCache: (scope, items) => scope.write(CACHE_KEY, JSON.stringify({ version: VERSION, items })),
    parse: (rows) => ({ value: rows.map(normalizeItem), rejected: [] }),
    sort: sortedByDate,
  })
  return read.rows
}

export async function addItem(record: Omit<HouseItem, 'id' | 'created_at'>): Promise<HouseItem> {
  const saved = normalizeItem(stamp(record, 'house'))
  await queueTableUpsert(RESOURCE, [_row(saved)], [saved.id], () => {
    _patchCache((e) => { e.items = [saved, ...e.items.filter((i) => i.id !== saved.id)] })
  })
  return saved
}

export async function updateItem(id: string, patch: Partial<HouseItem>): Promise<HouseItem | null> {
  const current = _readCache().items.find((item) => item.id === id)
  if (!current) return null
  const saved = normalizeItem({ ...current, ..._patch(patch), id })
  await queueTableUpsert(RESOURCE, [_row(saved)], [id], () => {
    _patchCache((e) => { e.items = e.items.map((i) => (i.id === id ? saved : i)) })
  })
  return saved
}

/**
 * Something to do is done on `date`: a new log, which is what comes back after the
 * interval, and the row it came from. That one stays as history when it was a log
 * itself; a job that had not been done before becomes the log. One write, so that it
 * can't be half done. Returns what `undoDone` needs.
 */
export async function markDone(id: string, date: string): Promise<{ before: HouseItem; added: HouseItem | null } | null> {
  const before = _readCache().items.find((item) => item.id === id)
  if (!before) return null
  if (before.type === 'contract') {
    await _putRows([normalizeItem({ ...before, type: 'log', date })])
    return { before, added: null }
  }
  // The cost and the note were about that time.
  const { id: _, created_at: __, ...rest } = before
  const added = normalizeItem(stamp({ ...rest, date, cost: null, notes: null }, 'house'))
  await _putRows([added, normalizeItem({ ...before, interval_years: null })])
  return { before, added }
}

export async function undoDone({ before, added }: { before: HouseItem; added: HouseItem | null }): Promise<void> {
  // First what must not be lost: should the second fail, the job is only listed twice.
  await _putRows([before])
  if (added) await removeItem(added.id)
}

async function _putRows(rows: HouseItem[]): Promise<void> {
  await queueTableUpsert(RESOURCE, rows.map(_row), rows.map((row) => row.id), () => {
    _patchCache((e) => {
      const ids = new Set(rows.map((row) => row.id))
      e.items = [...rows, ...e.items.filter((item) => !ids.has(item.id))]
    })
  })
}

export async function removeItem(id: string): Promise<number> {
  let n = 0
  await queueTableDelete(RESOURCE, [id], () => {
    _patchCache((e) => { e.items = e.items.filter((i) => i.id !== id); n = e.items.length })
  })
  return n
}
