// Plan 207: the yearly figures are defaults for NEW inputs. What a household has
// saved must load exactly as saved, also when the year has changed since.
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

import * as konsultStore from './konsult-store'
import * as lonevaxlingStore from './lonevaxling-store'
import * as studentLoanStore from './studentloan-store'
import { defaultInputs as konsultDefaults } from './konsult'
import { defaultStudentLoanInputs } from './studentloan'
import { activateSyncIdentity } from './sync'
import { swedishFigures } from './yearly-figures'

const local = new Map<string, string>()

beforeEach(() => {
  local.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => { local.set(key, value) },
    removeItem: (key: string) => { local.delete(key) },
    clear: () => local.clear(),
  })
  activateSyncIdentity({ userId: 'u1', householdId: 'h1' })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-02T10:00:00+01:00'))
})
afterEach(() => { vi.useRealTimers() })

const inCloud = (tool: string, data: unknown) => {
  holder.current.tables.tool_state = [{ tool, data, revision: 1 }]
}

const konsult2026 = { ...konsultDefaults(swedishFigures(2026).figures), rate: 1_150 }
const lonevaxling2026 = { grossSalaryMonthly: 62_000, sacrificeMonthly: 3_000, upliftPct: 5.76, withdrawalTaxPct: 30, municipalTaxPct: 30.5 }
const studentLoan2026 = { ...defaultStudentLoanInputs('2026-03-01'), balance_gbp: 12_345, slc_monthly_gbp: 404 }

describe('inputs saved in 2026, opened in 2027', () => {
  it.each([
    ['konsultkalkyl', konsult2026, konsultStore.load],
    ['lonevaxling', lonevaxling2026, lonevaxlingStore.load],
    ['studentloan', studentLoan2026, studentLoanStore.load],
  ])('%s: every value is the saved one, from the cloud and from the copy on the device', async (tool, saved, load) => {
    inCloud(tool, saved)
    expect(await load()).toEqual(saved)

    holder.current.control.failing.add('tool_state')
    try {
      expect(await load()).toEqual(saved)
    } finally {
      holder.current.control.failing.clear()
    }
    expect(holder.current.tables.tool_state).toEqual([{ tool, data: saved, revision: 1 }])
  })

  it('keeps the 2026 figures themselves, not only the values the user typed', async () => {
    inCloud('konsultkalkyl', konsult2026)
    expect((await konsultStore.load())!.dividendAllowance).toBe(322_400)
    inCloud('studentloan', studentLoan2026)
    expect(await studentLoanStore.load()).toMatchObject({ interest_rate: 3.2, se_threshold_gbp: 26_065, current_year: 2026 })
  })
})

describe('a saved kommun', () => {
  const chosen = { municipalTaxPct: 30.55, kommun: '0180' } // Stockholm, 2026
  it.each([
    ['konsultkalkyl', konsult2026, konsultStore.load],
    ['lonevaxling', lonevaxling2026, lonevaxlingStore.load],
  ])('%s: has the tax of the new year when it is opened, and nothing is written by itself', async (tool, saved, load) => {
    inCloud(tool, { ...saved, ...chosen })
    expect(await load()).toEqual({ ...saved, kommun: '0180', municipalTaxPct: 30.5 })
    vi.setSystemTime(new Date('2026-12-31T23:30:00+01:00'))
    expect(await load()).toEqual({ ...saved, ...chosen })
    expect(holder.current.tables.tool_state).toEqual([{ tool, data: { ...saved, ...chosen }, revision: 1 }])
  })
  it.each(['0000', 180, null])('keeps the saved tax when the kommun is not one, %o', async (kommun) => {
    inCloud('lonevaxling', { ...lonevaxling2026, kommun })
    expect(await lonevaxlingStore.load()).toStrictEqual(lonevaxling2026)
  })
})

describe('a saved church fee', () => {
  it.each([
    ['konsultkalkyl', konsult2026, konsultStore.load],
    ['lonevaxling', lonevaxling2026, lonevaxlingStore.load],
  ])('%s: only the choice is saved, never the rate, and it is read back as it was', async (tool, saved, load) => {
    const member = { ...saved, municipalTaxPct: 30.5, kommun: '0180', church: { parish: 'Bromma församling' } }
    inCloud(tool, member)
    expect(await load()).toStrictEqual(member)
  })
  it.each([true, 'Bromma', null, []])('is left out when it can not be read, %o, and the rest is kept', async (church) => {
    inCloud('lonevaxling', { ...lonevaxling2026, church })
    expect(await lonevaxlingStore.load()).toStrictEqual(lonevaxling2026)
  })
})

describe('a saved row without the field', () => {
  const without = (data: object, ...keys: string[]) =>
    Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)))

  it('gets the current official figure', async () => {
    inCloud('konsultkalkyl', without(konsult2026, 'dividendAllowance'))
    expect(await konsultStore.load()).toEqual({ ...konsult2026, dividendAllowance: 333_600 })
    inCloud('studentloan', without(studentLoan2026, 'interest_rate', 'current_year'))
    expect(await studentLoanStore.load()).toEqual({ ...studentLoan2026, interest_rate: 4.1, current_year: 2027 })
  })
})
