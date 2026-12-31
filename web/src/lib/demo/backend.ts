/* backend.ts — the server in demo mode. Answers what supabase-js asks for from
   tables in memory, so every page, store and calculation runs exactly as usual.
   It has no way to reach a network, and it refuses whatever it doesn't know: the
   page then shows its normal error instead of something made up. */
import { demoUser } from './client'
import { buildDemoData } from './data'
import { createDemoRpc } from './rpc'
import { DEMO_HOUSEHOLD } from './people'
import { columns, DemoError, matching, ordered, type Row } from './rows'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const refuse = (status: number, code: string, message = 'Not available in demo mode') =>
  json({ code, message, details: null, hint: null }, status)

export function createDemoBackend(today = new Date()): (request: Request) => Promise<Response> {
  const tables = buildDemoData(today)
  // Each write gets its own time, because an unchanged time means "not edited".
  let last = 0
  const now = () => new Date(last = Math.max(last + 1, Date.now())).toISOString()
  const rpc = createDemoRpc(tables, now)

  function rows(request: Request, table: string, query: URLSearchParams, body: unknown): Response {
    const all = (tables[table] ??= [])
    const returned = request.headers.get('prefer')?.includes('return=representation')
    if (request.method === 'GET') {
      const found = ordered(matching(all, query), query)
      const page = found.slice(0, Number(query.get('limit') ?? found.length)).map((row) => columns(row, query))
      if (request.headers.get('accept')?.includes('vnd.pgrst.object')) {
        return page.length === 1 ? json(page[0]) : refuse(406, 'PGRST116', 'Not exactly one row')
      }
      return json(page, 200, { 'content-range': `${page.length ? `0-${page.length - 1}` : '*'}/${found.length}` })
    }
    if (request.method === 'POST') {
      const conflict = query.get('on_conflict')?.split(',') ?? ['id']
      const incoming = (Array.isArray(body) ? body : [body]) as Row[]
      for (const row of incoming) {
        const existing = row[conflict[0]] === undefined ? undefined : all.find((r) => conflict.every((c) => r[c] === row[c]))
        if (existing) Object.assign(existing, row, { updated_at: now() })
        else all.push({ household_id: DEMO_HOUSEHOLD, created_at: now(), updated_at: now(), ...row })
      }
      return returned ? json(incoming, 201) : new Response(null, { status: 201 })
    }
    if (request.method === 'PATCH') {
      const changed = matching(all, query)
      for (const row of changed) Object.assign(row, body, { updated_at: now() })
      return returned ? json(changed.map((row) => columns(row, query))) : new Response(null, { status: 204 })
    }
    if (request.method === 'DELETE') {
      const gone = new Set(matching(all, query))
      tables[table] = all.filter((row) => !gone.has(row))
      return new Response(null, { status: 204 })
    }
    return refuse(405, 'DEMO')
  }

  function bank(body: Row): Response {
    // The purchases are already here, so a check finds nothing new.
    if (body.action === 'sync') {
      const accounts = tables.bank_accounts.filter((a) => !body.account_id || a.id === body.account_id)
      for (const account of accounts) account.last_sync_at = now()
      return json({ accounts: accounts.map((a) => ({ id: a.id, inserted: 0, pending: 0, skipped: 0 })) })
    }
    if (body.action === 'disconnect') {
      const id = body.account_id
      tables.bank_accounts = tables.bank_accounts.filter((a) => a.id !== id)
      tables.bank_inbox = tables.bank_inbox.filter((row) => row.account_id !== id)
      return json({ removed_accounts: 1 })
    }
    return json({ error: 'bank_unavailable' }, 502)
  }

  return async (request) => {
    const url = new URL(request.url)
    const [, area, , ...rest] = url.pathname.split('/')
    const name = rest.join('/')
    const text = await request.text()
    const body: unknown = text ? JSON.parse(text) : {}
    try {
      if (area === 'rest' && rest[0] === 'rpc') {
        const run = Object.hasOwn(rpc, rest[1]) ? rpc[rest[1]] : undefined
        return run ? json(run(body as never)) : refuse(404, 'PGRST202')
      }
      if (area === 'rest') return rows(request, name, url.searchParams, body)
      if (area === 'auth' && name === 'user' && request.method === 'GET') return json(demoUser)
      if (area === 'functions' && url.pathname.endsWith('/bank-feed')) return bank(body as Row)
      return refuse(503, 'DEMO')
    } catch (error) {
      if (error instanceof DemoError) return refuse(400, error.code, error.message)
      throw error
    }
  }
}
