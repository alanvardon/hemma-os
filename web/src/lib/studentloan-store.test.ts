// The SLC monthly amount is optional. Left empty it is `undefined`, which is not
// a JSON value, and the store then refused to save anything else in the tool.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('./testSupabaseMock').createSupabaseMock>,
}))
vi.mock('./supabase', async () => {
  const { createSupabaseMock } = await import('./testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

import { defaultStudentLoanInputs } from './studentloan'
import * as studentLoanStore from './studentloan-store'
import { activateSyncIdentity } from './sync'

const local = new Map<string, string>()
const TODAY = '2026-12-25'
const savedRow = () => holder.current.tables.tool_state?.find((row) => row.tool === 'studentloan')

beforeEach(() => {
  local.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => { local.set(key, value) },
    removeItem: (key: string) => { local.delete(key) },
    clear: () => local.clear(),
  })
  holder.current.tables.tool_state = []
  activateSyncIdentity({ userId: 'u1', householdId: 'h1' })
})
afterEach(() => { holder.current.control.failing.clear() })

describe('saving without an SLC monthly amount', () => {
  const empty = { ...defaultStudentLoanInputs(TODAY), balance_gbp: 9_000, slc_monthly_gbp: undefined }

  it('saves the other values, and they are there after a reload', async () => {
    await studentLoanStore.save(empty)
    expect(savedRow()?.data).toMatchObject({ balance_gbp: 9_000, interest_rate: 4.1 })
    expect(savedRow()?.data).not.toHaveProperty('slc_monthly_gbp')
    expect(await studentLoanStore.load()).toEqual(empty)
  })

  it('removes an amount saved earlier when the field is cleared', async () => {
    await studentLoanStore.save({ ...empty, slc_monthly_gbp: 404 })
    expect(savedRow()?.data).toMatchObject({ slc_monthly_gbp: 404 })
    await studentLoanStore.save(empty)
    expect((await studentLoanStore.load())?.slc_monthly_gbp).toBeUndefined()
  })

  it('still refuses a number that cannot be stored', async () => {
    await expect(studentLoanStore.save({ ...empty, balance_gbp: Number.NaN })).rejects.toThrow()
    expect(savedRow()).toBeUndefined()
  })

  it('reports a failed cloud write', async () => {
    holder.current.control.failing.add('sync_apply_tool_state')
    await expect(studentLoanStore.save(empty)).rejects.toThrow()
    expect(savedRow()).toBeUndefined()
  })
})
