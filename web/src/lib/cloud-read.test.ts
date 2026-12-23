import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAllRows, PAGE_SIZE, readTable, readTables, type GroupSpec, type TableSpec } from './cloud-read'
import { failedReads } from './read-status'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator, type SyncScope } from './sync'
import { createSyncCoordinator } from './sync-coordinator'
import { queueTableDelete, queueTableUpsert, registerTableSync } from './sync-table'
import { createSupabaseMock } from './testSupabaseMock'

const server = vi.hoisted(() => ({
  from: undefined as unknown as (table: string) => unknown,
  rpc: undefined as unknown as (name: string, args: unknown) => unknown,
}))
vi.mock('./supabase', () => ({
  supabase: {
    from: (table: string) => server.from(table),
    rpc: (name: string, args: unknown) => server.rpc(name, args),
  },
}))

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

describe('readTable', () => {
  interface Thing { id: string; name: string; at: string; revision?: number }
  const A = { userId: 'user-a', householdId: 'house-a' }
  const LOCAL = 'things-cache'
  const saved: Thing[] = [
    { id: 'old', name: 'saved earlier', at: '2026-01-01' },
    { id: 'gone', name: 'deleted long ago', at: '2026-01-02' },
    { id: 'older', name: 'saved first', at: '2025-01-01' },
  ]
  const cloud: Thing[] = [
    { id: 'a', name: 'newest', at: '2026-03-01', revision: 4 },
    { id: 'b', name: 'oldest', at: '2024-03-01', revision: 5 },
    { id: 'old', name: 'changed by the partner', at: '2026-01-01', revision: 6 },
  ]
  const newestFirst = (list: Thing[]) => list.slice().sort((x, y) => y.at.localeCompare(x.at))
  /** What the screen shows of the local copy: newest first, without the deleted row. */
  const savedOnScreen = [saved[0], saved[2]]

  const mem = new Map<string, string>()
  let full: (key: string) => boolean
  let asked: string[]
  let scope: SyncScope
  const stored = (key: string) => mem.get(syncCoordinator.scopedStorageKey(key))
  const localCopy = () => JSON.parse(scope.read(LOCAL) ?? 'null') as Thing[] | null
  const revision = (id: string) => syncCoordinator.getRevision(`things:${id}`)
  const deleted = (...ids: string[]) => {
    mock.tables.tool_state = [{
      tool: 'sync-tombstones-v1',
      data: { version: 1, resources: { things: Object.fromEntries(ids.map((id) => [id, '2026-12-01'])) } },
    }]
  }
  /** The local copy, the remembered revisions and the queue, exactly as stored. */
  const disk = () => [scope.read(LOCAL), scope.read('revisions'), scope.read('outbox')]
  const patch = (change: (rows: Thing[]) => Thing[]) => () =>
    scope.write(LOCAL, JSON.stringify(change(localCopy() ?? [])))
  const put = (thing: Thing) => queueTableUpsert('things', [{ ...thing }], [thing.id],
    patch((list) => [thing, ...list.filter((r) => r.id !== thing.id)]))

  const read = (overrides: Partial<TableSpec<Thing>> = {}) => readTable<Thing>({
    table: 'things',
    resource: 'things',
    dirty: ['things', 'things-in-bulk'],
    scope,
    readCache: (from) => JSON.parse(from.read(LOCAL) ?? '[]') as Thing[],
    writeCache: (to, list) => to.write(LOCAL, JSON.stringify(list)),
    parse: (raw) => ({
      value: raw.filter((r) => r.name).map((r) => ({ id: r.id, name: r.name, at: r.at }) as Thing),
      rejected: raw.filter((r) => !r.name).map((r) => ({ record: String(r.id), reason: 'must have a name' })),
    }),
    sort: newestFirst,
    ...overrides,
  })

  registerTableSync('things', 'things')
  syncCoordinator.register('things-in-bulk', async () => {
    if (mock.control.failing.has('things-in-bulk')) throw new TypeError('Failed to fetch')
  })

  beforeEach(() => {
    mem.clear()
    full = () => false
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => mem.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full(key)) throw new Error('QuotaExceededError')
        mem.set(key, value)
      },
    })
    asked = []
    server.from = (table) => { asked.push(table); return mock.supabase.from(table) }
    server.rpc = (name, args) => mock.supabase.rpc(name, args)
    quarantineSyncIdentity()
    activateSyncIdentity(A)
    scope = syncCoordinator.captureScope()
    mock.tables.things = cloud.map((thing) => ({ ...thing }))
    deleted('gone')
    scope.write(LOCAL, JSON.stringify(saved))
    scope.write('sync-tombstones-cache-v1', JSON.stringify({ version: 1, resources: { things: { gone: '2026-12-01' } } }))
    syncCoordinator.recordRevisions({ 'things:old': 2 })
  })

  describe('step 1: before asking', () => {
    it.each([
      ['signed out', () => quarantineSyncIdentity()],
      ['in another household', () => activateSyncIdentity({ ...A, householdId: 'house-b' })],
    ])('%s: the local copy, without asking or reporting anything', async (_name, change) => {
      mock.control.fail = true
      change()
      expect(await read()).toEqual({ rows: savedOnScreen, source: 'pending', rejected: [] })
      expect(asked).toEqual([])
      expect(failedReads().size).toBe(0)
    })

    it.each(['things', 'things-in-bulk'])('unsaved edits of %s: the local copy, without asking', async (resource) => {
      mock.control.failing.add(resource)
      await expect(syncCoordinator.mutate({
        resource, operation: 'upsert', payload: { rows: [{ id: 'old' }] }, entityIds: ['old'],
      })).rejects.toBeTruthy()
      mock.control.failing.clear()
      expect(syncCoordinator.isDirty(resource)).toBe(true)
      const before = disk()
      expect(await read()).toEqual({ rows: savedOnScreen, source: 'pending', rejected: [] })
      expect(asked).toEqual([])
      expect(disk()).toEqual(before)
    })
  })

  it('step 2: asks for the rows and the deletion list together', async () => {
    let open!: () => void
    const held = new Promise<void>((resolve) => { open = resolve })
    mock.control.inTransit = () => held
    const reading = read()
    expect(asked).toEqual(['things', 'tool_state'])
    open()
    expect((await reading).source).toBe('cloud')
  })

  describe('step 3: what happened while the answer was on its way', () => {
    /** Runs `change` once, after the first page is fixed and before it arrives. */
    function meanwhile(change: () => void | Promise<unknown>) {
      let done = false
      mock.control.inTransit = async (table) => {
        if (table !== 'things' || done) return
        done = true
        await change()
      }
    }

    it.each([
      ['a new row', () => put({ id: 'new', name: 'added here', at: '2026-12-01' }),
        ['new', 'old', 'older']],
      ['a changed row', () => put({ id: 'old', name: 'changed here', at: '2024-01-01' }),
        ['older', 'old']],
      ['a deleted row', () => queueTableDelete('things', ['old'], patch((list) => list.filter((r) => r.id !== 'old'))),
        ['older']],
    ])('%s that is already saved again wins over the older answer', async (_name, change, onScreen) => {
      syncCoordinator.recordRevisions({ 'things:old': 6 })
      let after: unknown[] = []
      meanwhile(async () => {
        await change()
        expect(syncCoordinator.isDirty('things')).toBe(false)
        after = disk()
      })
      const result = await read()
      expect(result).toMatchObject({ source: 'pending', rejected: [] })
      expect(result.rows.map((r) => r.id)).toEqual(onScreen)
      expect(after).toHaveLength(3)
      expect(disk()).toEqual(after)

      expect((await read()).source).toBe('cloud') // only the read that was overtaken
    })

    it('an edit that is saved between two pages wins too', async () => {
      mock.tables.things = rows(PAGE_SIZE + 1).map((r) => ({ id: r.id, name: r.kind, at: '2026-01-01', revision: 1 }))
      syncCoordinator.recordRevisions({ 'things:row-00003': 1 })
      meanwhile(() => put({ id: 'row-00003', name: 'changed here', at: '2026-01-01' }))
      const result = await read()
      expect(asked.filter((table) => table === 'things')).toHaveLength(2)
      expect(result.source).toBe('pending')
      expect(localCopy()).toContainEqual({ id: 'row-00003', name: 'changed here', at: '2026-01-01' })
      expect(localCopy()).toHaveLength(4)
    })

    it('a saved change of another resource in `dirty` wins', async () => {
      meanwhile(() => syncCoordinator.mutate({
        resource: 'things-in-bulk', operation: 'upsert', payload: {}, entityIds: ['old'],
        applyLocal: patch((list) => list.map((r) => ({ ...r, name: 'settled' }))),
      }))
      const result = await read()
      expect(result.source).toBe('pending')
      expect(result.rows.map((r) => r.name)).toEqual(['settled', 'settled'])
      expect(revision('a')).toBeNull()
    })

    it('a change of a resource that is not in `dirty` does not matter', async () => {
      syncCoordinator.register('others', async () => {})
      meanwhile(() => syncCoordinator.mutate({ resource: 'others', operation: 'upsert', payload: {}, entityIds: ['x'] }))
      expect((await read()).source).toBe('cloud')
    })

    it('an edit that is still unsaved wins', async () => {
      meanwhile(async () => {
        mock.control.failing.add('things')
        await put({ id: 'new', name: 'added here', at: '2026-12-01' }).catch(() => {})
      })
      const result = await read()
      expect(syncCoordinator.isDirty('things')).toBe(true)
      expect(result.source).toBe('pending')
      expect(result.rows.map((r) => r.id)).toEqual(['new', 'old', 'older'])
      expect(revision('a')).toBeNull()
    })

    it('an unsaved edit from another tab wins, though only the shared queue knows about it', async () => {
      const otherTab = createSyncCoordinator({ storage: localStorage })
      otherTab.activate(A)
      otherTab.register('things', async () => { throw new TypeError('Failed to fetch') })
      meanwhile(() => otherTab.mutate({
        resource: 'things', operation: 'delete', payload: { ids: ['old'] }, entityIds: ['old'],
        applyLocal: patch((list) => list.filter((r) => r.id !== 'old')),
      }).catch(() => {}))
      const result = await read()
      expect(result.source).toBe('pending')
      expect(result.rows.map((r) => r.id)).toEqual(['older'])
      expect(revision('a')).toBeNull()
    })

    it.each([
      ['signing out', () => quarantineSyncIdentity()],
      ['another household', () => activateSyncIdentity({ ...A, householdId: 'house-b' })],
    ])('%s: nothing is written or reported, for either household', async (_name, change) => {
      const before = disk()
      meanwhile(change)
      expect(await read()).toEqual({ rows: savedOnScreen, source: 'pending', rejected: [] })
      expect(disk()).toEqual(before)
      expect([...mem.keys()].filter((key) => key.includes('house-b'))).toEqual([])
      expect(failedReads().size).toBe(0)
    })

    it('reports nothing when the request failed because the user signed out', async () => {
      mock.control.failing.add('things')
      meanwhile(() => quarantineSyncIdentity())
      expect((await read()).source).toBe('pending')
      expect(failedReads().size).toBe(0)
    })
  })

  it.each([
    ['the first page', 1], ['a later page', 2],
  ])('step 4: when %s fails, the local copy is shown and left exactly as it was', async (_name, page) => {
    mock.tables.things = rows(PAGE_SIZE + 1).map((r) => ({ id: r.id, name: r.kind, at: '2026-01-01', revision: 1 }))
    const before = disk()
    server.from = (table) => {
      asked.push(table)
      if (asked.filter((name) => name === 'things').length === page) mock.control.failing.add('things')
      return mock.supabase.from(table)
    }
    expect(await read()).toEqual({ rows: savedOnScreen, source: 'failed', rejected: [] })
    expect(asked.filter((table) => table === 'things')).toHaveLength(page)
    expect(disk()).toEqual(before)
    expect([...failedReads()]).toEqual(['things'])
  })

  describe('step 5: revisions', () => {
    it('are remembered from the raw rows, also for a row that was rejected', async () => {
      mock.tables.things.push({ id: 'z', name: '', at: '2026-01-01', revision: 9 })
      const result = await read()
      expect(result.source).toBe('cloud')
      expect(result.rejected).toEqual([{ record: 'z', reason: 'must have a name' }])
      expect(result.rows.map((r) => r.id)).toEqual(['a', 'old', 'b'])
      expect(['a', 'b', 'old', 'z'].map(revision)).toEqual([4, 5, 6, 9])
    })

    it('are not remembered for a row that the store calls unreadable', async () => {
      const result = await read({
        parse: (raw) => ({ value: raw as unknown as Thing[], rejected: [], unreadable: new Set(['a', 'old']) }),
      })
      expect(result.rows.map((r) => r.id)).toEqual(['a', 'old', 'b'])
      expect(['a', 'b', 'old'].map(revision)).toEqual([null, 5, 2])
    })
  })

  describe('step 6: when every row is rejected', () => {
    it('shows the local copy, leaves it as it was, and says why', async () => {
      for (const thing of mock.tables.things) thing.name = ''
      const before = disk()
      expect(await read()).toEqual({
        rows: savedOnScreen,
        source: 'failed',
        rejected: ['a', 'b', 'old'].map((record) => ({ record, reason: 'must have a name' })),
      })
      // The revisions still belong to the local copy: an edit of it must meet a
      // conflict, not overwrite the row that could not be read.
      expect(disk()).toEqual(before)
      expect([...failedReads()]).toEqual(['things'])
    })

    it('is not confused with a table that is empty', async () => {
      mock.tables.things = []
      expect(await read()).toEqual({ rows: [], source: 'cloud', rejected: [] })
      expect(localCopy()).toEqual([])
    })
  })

  describe('step 7: a good read', () => {
    it('drops deleted rows, writes the local copy in the order shown, and clears the failure', async () => {
      mock.control.failing.add('things')
      await read()
      mock.control.failing.clear()
      deleted('gone', 'b')
      const onScreen = [
        { id: 'a', name: 'newest', at: '2026-03-01' },
        { id: 'old', name: 'changed by the partner', at: '2026-01-01' },
      ]
      expect(await read()).toEqual({ rows: onScreen, source: 'cloud', rejected: [] })
      expect(localCopy()).toEqual(onScreen)
      expect(failedReads().size).toBe(0)
    })

    it('is still a good read when the local copy cannot be written, but its revisions stay with it', async () => {
      const before = disk()
      full = (key) => key.endsWith(LOCAL)
      const result = await read()
      expect(result.source).toBe('cloud')
      expect(result.rows.map((r) => r.id)).toEqual(['a', 'old', 'b'])
      expect(disk()).toEqual(before)
      expect(failedReads().size).toBe(0)
    })

    it('is still a good read when only the revisions cannot be written', async () => {
      full = (key) => key.endsWith(':revisions')
      const result = await read()
      expect(result.source).toBe('cloud')
      expect(localCopy()).toEqual(result.rows)
      expect(stored('revisions')).toBe('{"things:old":2}')
    })
  })

  describe('several lists that belong together (readTables)', () => {
    interface Mark { id: string; thing: string }
    interface Group { things: Thing; marks: Mark }
    const BOTH = 'both-cache'
    const both = () => scope.read(BOTH)
    const onDisk = () => [both(), scope.read('revisions'), scope.read('outbox')]
    const savedBoth = JSON.stringify({ things: saved, marks: [{ id: 'm-old', thing: 'old' }] })
    const shownBoth = { things: savedOnScreen, marks: [{ id: 'm-old', thing: 'old' }] }
    const mark = (id: string) => syncCoordinator.getRevision(`marks:${id}`)
    let writes: number

    const readBoth = (overrides: Partial<GroupSpec<Group>> = {}) => readTables<Group>({
      lists: {
        things: {
          table: 'things', resource: 'things', sort: newestFirst,
          parse: (raw) => ({
            value: raw.filter((r) => r.name).map((r) => ({ id: r.id, name: r.name, at: r.at }) as Thing),
            rejected: raw.filter((r) => !r.name).map((r) => ({ record: String(r.id), reason: 'must have a name' })),
          }),
        },
        marks: {
          table: 'marks', resource: 'marks', sort: (list) => list,
          parse: (raw) => ({ value: raw.map((r) => ({ id: r.id, thing: r.thing }) as Mark), rejected: [] }),
        },
      },
      dirty: ['things', 'marks', 'things-in-bulk'],
      scope,
      readCache: (from) => JSON.parse(from.read(BOTH) ?? '{"things":[],"marks":[]}') as { things: Thing[]; marks: Mark[] },
      writeCache: (to, lists) => { writes += 1; to.write(BOTH, JSON.stringify(lists)) },
      ...overrides,
    })
    registerTableSync('marks', 'marks')

    beforeEach(() => {
      writes = 0
      mock.tables.marks = [{ id: 'm1', thing: 'a', revision: 8 }, { id: 'm2', thing: 'old', revision: 9 }]
      scope.write(BOTH, savedBoth)
    })

    it('asks for the deletion list once, writes the lists together, and then remembers their revisions', async () => {
      const result = await readBoth()
      expect(asked.slice().sort()).toEqual(['marks', 'things', 'tool_state'])
      expect(result.source).toBe('cloud')
      expect(result.rows.things.map((r) => r.id)).toEqual(['a', 'old', 'b'])
      expect(result.rows.marks.map((r) => r.id)).toEqual(['m1', 'm2'])
      expect(writes).toBe(1)
      expect(JSON.parse(both()!)).toEqual(result.rows)
      expect([revision('a'), mark('m1'), mark('m2')]).toEqual([4, 8, 9])
    })

    it.each([['things', 'marks'], ['marks', 'things']])('stores nothing while %s have arrived and %s have not', async (_first, last) => {
      let arrive!: () => void
      const held = new Promise<void>((resolve) => { arrive = resolve })
      mock.control.inTransit = (table) => (table === last ? held : undefined)
      const before = onDisk()
      const reading = readBoth()
      await new Promise((resolve) => { setTimeout(resolve) })
      expect(onDisk()).toEqual(before)
      arrive()
      expect((await reading).source).toBe('cloud')
      expect(writes).toBe(1)
    })

    it.each(['things', 'marks'])('when only %s fail, every list is the local copy, untouched and reported', async (table) => {
      mock.control.failing.add(table)
      const before = onDisk()
      expect(await readBoth()).toEqual({ rows: shownBoth, source: 'failed', rejected: [] })
      expect(onDisk()).toEqual(before)
      expect([...failedReads()].sort()).toEqual(['marks', 'things'])

      mock.control.failing.clear()
      expect((await readBoth()).source).toBe('cloud')
      expect(failedReads().size).toBe(0)
    })

    it('when every row of one list is rejected, neither list is used', async () => {
      for (const thing of mock.tables.things) thing.name = ''
      const before = onDisk()
      expect(await readBoth()).toMatchObject({ rows: shownBoth, source: 'failed', rejected: [{}, {}, {}] })
      expect(onDisk()).toEqual(before)
      expect([...failedReads()].sort()).toEqual(['marks', 'things'])
    })

    it('a change of one list during the fetch, saved again by then, keeps the local copy of both', async () => {
      let after: unknown
      mock.control.inTransit = async (table) => {
        if (table !== 'marks') return
        mock.control.inTransit = null
        await queueTableUpsert('things', [{ id: 'new', name: 'added here', at: '2026-12-01' }], ['new'], () =>
          scope.write(BOTH, JSON.stringify({ things: [{ id: 'new', name: 'added here', at: '2026-12-01' }], marks: [] })))
        after = onDisk()
      }
      expect(await readBoth()).toEqual({
        rows: { things: [{ id: 'new', name: 'added here', at: '2026-12-01' }], marks: [] }, source: 'pending', rejected: [],
      })
      expect(onDisk()).toEqual(after)
    })

    it('keeps the old revisions of every list when the device is full', async () => {
      const before = onDisk()
      full = (key) => key.endsWith(BOTH)
      expect(await readBoth()).toMatchObject({ source: 'cloud', rows: { marks: [{ id: 'm1' }, { id: 'm2' }] } })
      expect(onDisk()).toEqual(before)
    })
  })
})
