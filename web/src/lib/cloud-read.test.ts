import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAllRows, PAGE_SIZE } from './cloud-read'
import { createSupabaseMock } from './testSupabaseMock'

const server = vi.hoisted(() => ({ from: undefined as unknown as (table: string) => unknown }))
vi.mock('./supabase', () => ({ supabase: { from: (table: string) => server.from(table) } }))

type Answer = { data: unknown; error: { message: string } | null; count: number | null }
type Row = { id: string; kind: string }

let mock: ReturnType<typeof createSupabaseMock>
let requests: number
/** Runs just before the request with this number is answered: what the partner did meanwhile. */
let before: Record<number, () => void>

function countRequest() {
  requests += 1
  // A read that never ends would hang the test run instead of failing it.
  if (requests > 40) throw new Error('fetchAllRows does not stop asking')
}

beforeEach(() => {
  mock = createSupabaseMock()
  requests = 0
  before = {}
  server.from = (table) => {
    countRequest()
    before[requests]?.()
    return mock.supabase.from(table)
  }
})
afterEach(() => { vi.useRealTimers() })

/** Replaces the server. `answer` gets the id that the request continues after. */
function serverAnswers(answer: (after: string | undefined) => Answer) {
  server.from = () => {
    countRequest()
    let after: string | undefined
    const query = {
      select: () => query,
      gt: (_column: string, value: string) => { after = value; return query },
      order: () => query,
      limit: () => Promise.resolve(answer(after)),
    }
    return query
  }
}

const row = (n: number): Row => ({ id: `row-${String(n).padStart(5, '0')}`, kind: n % 2 ? 'odd' : 'even' })
const rows = (count: number) => Array.from({ length: count }, (_, n) => row(n))
const seed = (count: number) => { mock.tables.things = rows(count).reverse() }
const things = () => mock.tables.things as Row[]
const remove = (...ids: string[]) => { mock.tables.things = things().filter((r) => !ids.includes(r.id)) }

describe('fetchAllRows', () => {
  it.each([
    [0, 1], [1, 1], [400, 1], [499, 1], [500, 1], [501, 2], [1000, 2], [1001, 3], [2500, 5],
  ])('returns all of %i rows, each once, in %i request(s)', async (count, expectedRequests) => {
    seed(count)
    expect(await fetchAllRows('things')).toEqual({ data: rows(count), error: null })
    expect(requests).toBe(expectedRequests)
  })

  it('returns every row when the server allows fewer per answer than a page', async () => {
    seed(501)
    mock.control.maxRows = 100
    expect(mock.control.maxRows).toBeLessThan(PAGE_SIZE)
    expect(await fetchAllRows('things')).toEqual({ data: rows(501), error: null })
    expect(requests).toBe(6)
  })

  it('keeps the eq filter on every page', async () => {
    seed(1202)
    const { data, error } = await fetchAllRows('things', { eq: ['kind', 'even'] })
    expect(error).toBeNull()
    expect(data).toEqual(rows(1202).filter((r) => r.kind === 'even'))
    expect(requests).toBe(2)
  })

  it('gives the error, never the first page, when a later page fails', async () => {
    seed(1001)
    before[2] = () => {
      mock.control.failing.add('things')
      mock.control.errors.things = { message: 'permission denied', code: '42501' }
    }
    expect(await fetchAllRows('things')).toEqual({
      data: null, error: { message: 'permission denied', code: '42501' },
    })
  })

  it('returns every untouched row exactly once when rows come and go between two pages', async () => {
    seed(1001)
    const added = ['row-00002-new', 'row-00700-new']
    // One row that is already read, the row the next page continues after, one still to come.
    const deleted = ['row-00003', 'row-00499', 'row-00800']
    before[2] = () => {
      remove(...deleted)
      things().push(...added.map((id) => ({ id, kind: 'even' })))
    }
    const { data, error } = await fetchAllRows('things')
    expect(error).toBeNull()
    const ids = data!.map((r) => r.id as string)
    expect(new Set(ids).size).toBe(ids.length)
    const touched = new Set([...added, ...deleted])
    expect(ids.filter((id) => !touched.has(id)))
      .toEqual(rows(1001).map((r) => r.id).filter((id) => !touched.has(id)))
  })

  it('is complete when the rest was deleted after the first page', async () => {
    seed(502)
    before[2] = () => remove('row-00500', 'row-00501')
    expect(await fetchAllRows('things')).toEqual({ data: rows(500), error: null })
  })

  it("follows the server's order of ids, not JavaScript's", async () => {
    // The database sorts "a" before "B"; JavaScript's own comparison does not.
    const sorted = ['a', 'B', 'c', 'D', 'e'].map((id) => ({ id }))
    serverAnswers((after) => {
      const left = sorted.slice(after === undefined ? 0 : sorted.findIndex((r) => r.id === after) + 1)
      return { data: left.slice(0, 2), error: null, count: left.length }
    })
    expect(await fetchAllRows('things')).toEqual({ data: sorted, error: null })
    expect(requests).toBe(3)
  })

  it.each([
    ['one page', 3], ['several pages', 501],
  ])('gives an error after one request when the columns lack id (%s)', async (_name, count) => {
    mock.tables.things = rows(count).map(({ kind }) => ({ kind }))
    const { data, error } = await fetchAllRows('things', { columns: 'kind' })
    expect(data).toBeNull()
    expect(error).toEqual({ message: expect.stringContaining('id') })
    expect(requests).toBe(1)
  })

  it.each([
    ['from the start', 1], ['after a full page', 2],
  ])('gives an error when the server sends nothing although rows are left (%s)', async (_name, request) => {
    seed(501)
    before[request] = () => { mock.control.maxRows = 0 }
    expect(await fetchAllRows('things')).toEqual({ data: null, error: { message: 'incomplete read' } })
    expect(requests).toBe(request)
  })

  it.each([
    ['is missing', null], ['is unknown', NaN],
  ])('gives an error when the total %s, however complete the page looks', async (_name, count) => {
    serverAnswers(() => ({ data: rows(3), error: null, count }))
    expect(await fetchAllRows('things')).toEqual({ data: null, error: { message: 'incomplete read' } })
    expect(requests).toBe(1)
  })
})

// The mock is our own idea of supabase-js. These run the real client against a
// fake `fetch`, so nothing leaves the machine.
describe('fetchAllRows through supabase-js', () => {
  function client(fetch: (url: URL, init?: RequestInit) => Response) {
    const real = createClient('http://supabase.invalid', 'anon', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url, init) => { countRequest(); return fetch(new URL(String(url)), init) } },
    })
    server.from = (table) => real.from(table)
  }

  it('asks for a page and its total, and accepts 206 Partial Content', async () => {
    const asked: string[] = []
    const pages = [
      new Response(JSON.stringify([{ id: 'a' }, { id: 'b,(1)' }]), { status: 206, headers: { 'Content-Range': '0-1/3' } }),
      new Response(JSON.stringify([{ id: 'c' }]), { status: 200, headers: { 'Content-Range': '0-0/1' } }),
    ]
    client((url, init) => {
      asked.push(url.search)
      expect(new Headers(init?.headers).get('Prefer')).toBe('count=exact')
      return pages.shift()!
    })
    expect(await fetchAllRows('things', { columns: 'id,kind', eq: ['kind', 'odd'] }))
      .toEqual({ data: [{ id: 'a' }, { id: 'b,(1)' }, { id: 'c' }], error: null })
    expect(asked.map((search) => [...new URLSearchParams(search)])).toEqual([
      [['select', 'id,kind'], ['kind', 'eq.odd'], ['order', 'id.asc'], ['limit', '500']],
      [['select', 'id,kind'], ['kind', 'eq.odd'], ['id', 'gt.b,(1)'], ['order', 'id.asc'], ['limit', '500']],
    ])
  })

  it('gives an error, and does not throw, when the network fails', async () => {
    vi.useFakeTimers() // supabase-js tries a failed GET three more times, over 7 seconds
    client(() => { throw new TypeError('Failed to fetch') })
    const read = fetchAllRows('things')
    await vi.runAllTimersAsync()
    expect(await read).toMatchObject({ data: null, error: { message: 'TypeError: Failed to fetch' } })
    expect(requests).toBe(4)
  })
})
