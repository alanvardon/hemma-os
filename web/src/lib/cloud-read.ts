// cloud-read.ts — reads a whole list from Supabase, or fails (plan 204).
// `fetchAllRows` is the request; `readTable` is how a store uses it without ever
// replacing its local copy with something older or incomplete.

import type { RejectedRecord } from './persistence-schema'
import { reportRead, type ReadSource } from './read-status'
import { supabase } from './supabase'
import { syncCoordinator, type SyncScope } from './sync'
import { rememberRowRevisions } from './sync-rpc'
import { cachedTombstoneIds, loadTombstoneIds, withoutTombstones } from './sync-table'

export type { ReadSource }
export type Row = Record<string, unknown>
export interface AllRows { data: Row[] | null; error: { message: string } | null }

export const PAGE_SIZE = 500

/**
 * Every row the user may see in `table`, or an error. Never part of the list:
 * callers overwrite the local copy and build backups from this.
 *
 * Pages by "id greater than the last one seen", not by offset. An offset shifts when
 * the partner adds or deletes a row between two pages, which skips or repeats one.
 * The database both sorts and compares the ids. Never do either here: text ids
 * follow its collation, which JavaScript doesn't share.
 *
 * `count` is the number of rows left before any limit, so a lower server limit
 * can't make a short page look like the last one. The price is that the database
 * counts the household's rows on every request. At a few thousand rows that costs
 * next to nothing, and no other signal works without knowing the server's limit.
 *
 * Rows come back sorted by id, and `columns` must include `id`. A network failure
 * arrives as `error` too: supabase-js doesn't reject.
 */
export async function fetchAllRows(
  table: string,
  { columns = '*', eq }: { columns?: string; eq?: [column: string, value: string] } = {},
): Promise<AllRows> {
  const rows: Row[] = []
  let last: string | undefined
  for (;;) {
    let query = supabase.from(table).select(columns, { count: 'exact' })
    if (eq) query = query.eq(eq[0], eq[1])
    if (last !== undefined) query = query.gt('id', last)
    const { data, error, count } = await query.order('id', { ascending: true }).limit(PAGE_SIZE)
    // `count` is null when the server sends no total, NaN when it sends "*" (unknown).
    if (error || !data || count === null || Number.isNaN(count)) return failed(error)

    const page = data as unknown as Row[]
    rows.push(...page)
    if (!page.length) return count === 0 ? { data: rows, error: null } : failed()
    // Without an id to continue after, the next request would be the first page again.
    const id = page[page.length - 1].id
    if (typeof id !== 'string' || !id) return failed({ message: `${table}: rows without an id` })
    if (page.length >= count) return { data: rows, error: null }
    last = id
  }
}

function failed(error?: { message: string } | null): AllRows {
  return { data: null, error: error ?? { message: 'incomplete read' } }
}

export interface ParsedRows<T> {
  value: T[]
  /** Rows that were left out of `value`, and why. */
  rejected: RejectedRecord[]
  /**
   * Ids in `value` that the store shows but could not read. Their revisions are
   * not remembered, so no save can replace what the cloud holds.
   */
  unreadable?: ReadonlySet<string>
}

export interface TableSpec<T> {
  table: string
  resource: string
  /** Resources whose changes on this device make its own copy the right one. */
  dirty: string[]
  scope: SyncScope
  readCache: (scope: SyncScope) => T[]
  /** Must throw when the rows could not be stored: `readTable` handles that. */
  writeCache: (scope: SyncScope, rows: T[]) => void
  parse: (rows: Row[]) => ParsedRows<T>
  /** The order on screen. Rows arrive sorted by id. */
  sort: (rows: T[]) => T[]
}

export interface TableRead<T> {
  rows: T[]
  source: ReadSource
  /** What `parse` rejected. With source 'failed' it means: every row. */
  rejected: RejectedRecord[]
}

/**
 * A store's list: from the cloud when the answer is complete, readable and not
 * older than this device's own changes; otherwise its local copy, untouched.
 */
export async function readTable<T extends { id?: string }>(spec: TableSpec<T>): Promise<TableRead<T>> {
  const { resource, dirty, scope, sort } = spec
  const finish = (rows: T[], source: ReadSource, rejected: RejectedRecord[] = []): TableRead<T> => {
    reportRead(resource, source)
    return { rows, source, rejected }
  }
  const localCopy = () => sort(withoutTombstones(spec.readCache(scope), cachedTombstoneIds(scope, resource)))
  // Also after signing out or changing household: 'pending' reports nothing about the current one.
  const preferLocal = () => !scope.isActive() || dirty.some((name) => syncCoordinator.isDirty(name))
  const changeCounts = () => dirty.map((name) => syncCoordinator.changeCount(name)).join()

  if (preferLocal()) return finish(localCopy(), 'pending')
  const before = changeCounts()

  const [{ data }, deleted] = await Promise.all([fetchAllRows(spec.table), loadTombstoneIds(scope, resource)])

  // A change made meanwhile wins, even one that is saved by now: the rows, or
  // the first of their pages, can be older than the change.
  if (preferLocal() || changeCounts() !== before) return finish(localCopy(), 'pending')
  if (!data) return finish(localCopy(), 'failed')

  const { value, rejected, unreadable } = spec.parse(data)
  if (!value.length && rejected.length) return finish(localCopy(), 'failed', rejected)

  const rows = sort(withoutTombstones(value, deleted))
  try {
    spec.writeCache(scope, rows)
    // Only after the rows are stored. An edit starts from the local copy and is
    // sent with the remembered revision. With new revisions on an old copy, the
    // server would accept old values over the partner's change; with old ones it
    // answers with a conflict.
    rememberRowRevisions(resource, unreadable ? data.filter((row) => !unreadable.has(String(row.id))) : data)
  } catch { /* full storage or private mode: the rows are still good to show */ }
  return finish(rows, 'cloud', rejected)
}
