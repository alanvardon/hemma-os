// rows.ts — the demo's tables, and the query language of the REST requests that
// supabase-js sends (only the parts of it this app uses).
export type Row = Record<string, unknown>
export type Tables = Record<string, Row[]>

/** A database error: `code` is the Postgres code the stores look at. */
export class DemoError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const NOT_FILTERS = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

/** `a,"b,c",d` as in `in.(…)`. */
function listOf(text: string): string[] {
  return [...text.slice(1, -1).matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((m) => m[2] ?? m[1].replace(/\\(.)/g, '$1'))
}

function test(value: unknown, condition: string): boolean {
  const dot = condition.indexOf('.')
  const op = condition.slice(0, dot), wanted = condition.slice(dot + 1)
  if (op === 'is' && wanted === 'null') return value == null
  if (value == null) return false
  if (op === 'eq') return String(value) === wanted
  if (op === 'gt') return String(value) > wanted
  if (op === 'in') return listOf(wanted).includes(String(value))
  if (op === 'ilike') return String(value).toLowerCase() === wanted.toLowerCase()
  throw new DemoError('PGRST100', `Demo mode can't filter by "${op}"`)
}

/** Which rows the request is about. */
export function matching(rows: Row[], query: URLSearchParams): Row[] {
  const filters = [...query].filter(([column]) => !NOT_FILTERS.has(column))
  return rows.filter((row) => filters.every(([column, condition]) => test(row[column], condition)))
}

export function ordered(rows: Row[], query: URLSearchParams): Row[] {
  const by = query.get('order')?.split(',').map((part) => part.split('.'))
  if (!by) return rows
  return rows.slice().sort((a, b) => {
    for (const [column, direction] of by) {
      const x = a[column] as string | number, y = b[column] as string | number
      if (x !== y) return (x < y) === (direction !== 'desc') ? -1 : 1
    }
    return 0
  })
}

export function columns(row: Row, query: URLSearchParams): Row {
  const names = query.get('select')?.split(',').map((name) => name.trim()) ?? ['*']
  return names.includes('*') ? { ...row } : Object.fromEntries(names.map((name) => [name, row[name] ?? null]))
}
