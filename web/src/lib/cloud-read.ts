// cloud-read.ts — reads a whole list from Supabase, or fails (plan 204).

import { supabase } from './supabase'

type Row = Record<string, unknown>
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
