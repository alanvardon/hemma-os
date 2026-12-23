// The mock has to fail the way the real server does (plan 204): a list that is
// too long is cut without an error, and only `count` tells.
import { describe, expect, it } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'

function mockWith(rows: Record<string, unknown>[]) {
  const mock = createSupabaseMock()
  mock.tables.things = rows
  return { ...mock, things: () => mock.supabase.from('things') }
}
const numbered = (count: number) => Array.from({ length: count }, (_, n) => ({ id: n, even: n % 2 === 0 }))
const ids = (data: unknown) => (data as { id: unknown }[]).map((row) => row.id)

describe('createSupabaseMock lists', () => {
  it('cuts a list at 1000 rows without an error, unless the test sets another limit', async () => {
    const { things, control } = mockWith(numbered(1001))
    const cut = await things().select('*')
    expect(cut.error).toBeNull()
    expect(cut.data).toHaveLength(1000)

    control.maxRows = 3
    expect(ids((await things().select('*')).data)).toEqual([0, 1, 2])
  })

  it('limits after sorting, and never above maxRows', async () => {
    const { things, control } = mockWith(numbered(10))
    const newest = () => things().select('*').order('id', { ascending: false })
    expect(ids((await newest().limit(2)).data)).toEqual([9, 8])
    control.maxRows = 3
    expect(ids((await newest().limit(5)).data)).toEqual([9, 8, 7])
  })

  it('counts the rows that match every filter, before limit and maxRows', async () => {
    const { things, control } = mockWith(numbered(20))
    control.maxRows = 4
    const page = await things().select('*', { count: 'exact' }).eq('even', true).gt('id', 5).order('id').limit(2)
    expect(ids(page.data)).toEqual([6, 8])
    expect(page.count).toBe(7)
    expect((await things().select('*', { count: 'exact' })).count).toBe(20)
  })

  it('gives a null count when none was asked for, and on an error', async () => {
    const { things, control } = mockWith(numbered(2))
    expect((await things().select('*')).count).toBeNull()
    control.fail = true
    expect(await things().select('*', { count: 'exact' })).toMatchObject({ data: null, count: null, error: {} })
  })

  it('leaves rows without a value out of gt, like SQL', async () => {
    const { things } = mockWith([{ id: 'a', cost: null }, { id: 'b' }, { id: 'c', cost: 0 }])
    expect(ids((await things().select('*').gt('cost', -1)).data)).toEqual(['c'])
  })

  it('sorts by the first order, then by the next', async () => {
    const { things } = mockWith([
      { id: 'a', date: '2026-02-01', cost: 1 },
      { id: 'b', date: '2026-01-01', cost: 1 },
      { id: 'c', date: '2026-02-01', cost: 2 },
    ])
    const { data } = await things().select('*').order('date').order('cost', { ascending: false })
    expect(ids(data)).toEqual(['b', 'c', 'a'])
  })

  it('answers with the rows from before whatever happens in transit', async () => {
    const { things, tables, control } = mockWith([{ id: 'a' }])
    const seen: string[] = []
    control.inTransit = async (table) => {
      seen.push(table)
      await Promise.resolve()
      tables.things.push({ id: 'b' })
    }
    expect(ids((await things().select('*')).data)).toEqual(['a'])
    expect((await things().select('*').eq('id', 'b').maybeSingle()).data).toEqual({ id: 'b' })
    expect(seen).toEqual(['things', 'things'])
  })
})

describe('createSupabaseMock saves', () => {
  const rows = (count: number) => numbered(count).map(({ id }) => ({ id: `r${id}` }))
  const revisions = (count: number, revision: number | null) => Object.fromEntries(rows(count).map(({ id }) => [`things:${id}`, revision]))

  it('refuses a call with no rows or more than 1000, like the server', async () => {
    const { supabase, tables } = createSupabaseMock()
    const save = (count: number) => supabase.rpc('sync_apply_rows', {
      p_operation_id: `save-${count}`, p_resource: 'things', p_rows: rows(count), p_expected_revisions: revisions(count, null),
    })
    const remove = (count: number) => supabase.rpc('sync_delete_rows', {
      p_operation_id: `delete-${count}`, p_resource: 'things', p_ids: rows(count).map(({ id }) => id), p_expected_revisions: revisions(count, 1),
    })
    expect(await save(1001)).toMatchObject({ data: null, error: { code: '22023' } })
    expect(await save(0)).toMatchObject({ data: null, error: { code: '22023' } })
    expect(tables.things ?? []).toEqual([])
    expect(await save(1000)).toMatchObject({ data: { status: 'applied' }, error: null })

    expect(await remove(1001)).toMatchObject({ data: null, error: { code: '22023' } })
    expect(await remove(0)).toMatchObject({ data: null, error: { code: '22023' } })
    expect(tables.things).toHaveLength(1000)
    expect(await remove(1000)).toMatchObject({ data: { status: 'applied' }, error: null })
  })
})
