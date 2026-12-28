// @vitest-environment jsdom
// Plan 207: the notice about yearly figures in each tool. Updating goes through
// the tool's own save, so a failed save is reported like any other edit there.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('../lib/testSupabaseMock').createSupabaseMock>,
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../lib/yearly-figures.json', () => import('../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))
vi.mock('../lib/konsult-store')
vi.mock('../lib/lonevaxling-store')
vi.mock('../lib/studentloan-store')
vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

import Bostadskalkyl from './Bostadskalkyl'
import Konsultkalkyl from './Konsultkalkyl'
import Lonevaxling from './Lonevaxling'
import StudentLoan from './StudentLoan'
import { LanguageProvider } from '../components/LanguageProvider'
import PersistenceNotice from '../components/PersistenceNotice'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, type Constants } from '../lib/calc'
import * as BudgetStore from '../lib/hushallsbudget-store'
import { defaultInputs } from '../lib/konsult'
import * as KonsultStore from '../lib/konsult-store'
import * as LonevaxlingStore from '../lib/lonevaxling-store'
import * as MortgageStore from '../lib/mortgage-store'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import { defaultStudentLoanInputs } from '../lib/studentloan'
import * as StudentLoanStore from '../lib/studentloan-store'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import { swedishFigures } from '../lib/yearly-figures'
import { useStore } from '../store/useStore'
import { choose } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

const NEW_YEAR = '2027-01-02T10:00:00+01:00'
const rejected = () => new PersistenceError('offline')
const failureText = persistenceErrorMessage(rejected(), 'en')

function renderAt(now: string, page: ReactElement, address = '/') {
  vi.setSystemTime(new Date(now))
  return render(
    <LanguageProvider initial="en">
      <MemoryRouter initialEntries={[address]}>{page}</MemoryRouter>
      <PersistenceNotice />
    </LanguageProvider>,
  )
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const digits = (label: string) => field(label).value.replace(/\D/g, '')
const notice = () => screen.queryByRole('note', { name: 'Yearly figures' })

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.mocked(KonsultStore.load).mockResolvedValue(null)
  vi.mocked(LonevaxlingStore.load).mockResolvedValue(null)
  vi.mocked(StudentLoanStore.load).mockResolvedValue(null)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Konsultkalkyl', () => {
  let removeDialog = () => {}
  beforeEach(() => { removeDialog = installNativeDialog() })
  afterEach(() => { removeDialog() })
  const saved = { ...defaultInputs(swedishFigures(2026).figures), rate: 1_150 }
  const label = 'Dividend allowance (gränsbelopp)'

  it.each([
    ['is saved', false],
    ['fails to save', true],
  ])('updates a 2026 allowance from the button and %s', async (_, fails) => {
    vi.mocked(KonsultStore.load).mockResolvedValue(saved)
    if (fails) vi.mocked(KonsultStore.save).mockRejectedValue(rejected())
    else vi.mocked(KonsultStore.save).mockResolvedValue()
    renderAt(NEW_YEAR, <Konsultkalkyl />)

    const button = await screen.findByRole('button', { name: 'Update to 2027' })
    expect(KonsultStore.save).not.toHaveBeenCalled()
    await userEvent.click(button)

    await waitFor(() => expect(KonsultStore.save).toHaveBeenCalledExactlyOnceWith({ ...saved, dividendAllowance: 333_600 }))
    expect(notice()).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /What we count with/ }))
    await screen.findByRole('dialog', { name: 'Tax rates 2027' })
    expect(digits(label)).toBe('333600')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Hourly rate', hidden: true }).value.replace(/\D/g, '')).toBe('1150')
    if (fails) expect(await screen.findByText(failureText)).toBeInTheDocument()
    else expect(screen.queryByText(failureText)).toBeNull()
  })

  it('says in 2028 that the amounts are not added, and names the year it uses', async () => {
    renderAt('2028-01-02T10:00:00+01:00', <Konsultkalkyl />)
    await act(async () => {})
    expect(notice()).toHaveTextContent('The 2028 amounts have not been added yet. We use the 2027 amounts.')
    expect(screen.getByText(/income year 2027/)).toBeInTheDocument()
    expect(KonsultStore.save).not.toHaveBeenCalled()
  })
})

describe('Löneväxling', () => {
  let removeDialog = () => {}
  beforeEach(() => { removeDialog = installNativeDialog() })
  afterEach(() => { removeDialog() })

  it('writes the year and its amounts into the page', async () => {
    renderAt(NEW_YEAR, <Lonevaxling />)
    await act(async () => {})
    expect(notice()).toBeNull()
    expect(screen.getByText(/income year 2027/)).toHaveTextContent(/≈ 58.239.kr\/month/)
    await userEvent.click(screen.getByRole('button', { name: /What we count with/ }))
    expect(await screen.findByText(/state tax threshold \(skiktgräns\) of 660.300.kr, is fixed for 2027/)).toBeInTheDocument()
  })

  it('says in 2028 that the amounts are not added', async () => {
    renderAt('2028-01-02T10:00:00+01:00', <Lonevaxling />)
    await act(async () => {})
    expect(notice()).toHaveTextContent('The 2028 amounts have not been added yet.')
    expect(LonevaxlingStore.save).not.toHaveBeenCalled()
  })
})

describe('Studielån', () => {
  let removeDialog = () => {}
  beforeEach(() => { removeDialog = installNativeDialog() })
  afterEach(() => { removeDialog() })
  const saved = { ...defaultStudentLoanInputs('2026-03-01'), balance_gbp: 12_345, se_threshold_gbp: 25_000 }

  it.each([
    ['is saved', false],
    ['fails to save', true],
  ])('updates a 3.2 %% rate from the button and %s', async (_, fails) => {
    vi.mocked(StudentLoanStore.load).mockResolvedValue(saved)
    if (fails) vi.mocked(StudentLoanStore.save).mockRejectedValue(rejected())
    else vi.mocked(StudentLoanStore.save).mockResolvedValue()
    renderAt('2026-12-25T10:00:00+01:00', <StudentLoan />)

    const button = await screen.findByRole('button', { name: /^Update the rate to 4,1%$/ })
    expect(StudentLoanStore.save).not.toHaveBeenCalled()
    await userEvent.click(button)

    await waitFor(() => expect(StudentLoanStore.save).toHaveBeenCalledExactlyOnceWith({ ...saved, interest_rate: 4.1 }))
    expect(notice()).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^What we count with/ }))
    expect(field('The loan’s rate')).toHaveValue('4,1')
    if (fails) expect(await screen.findByText(failureText)).toBeInTheDocument()
    else expect(screen.queryByText(failureText)).toBeNull()
  })
})

// The real store, storage and sync run here; only the Supabase client is a stand-in.
describe('Bostadskalkyl settings', () => {
  const OWN: Constants = { ...DEFAULT_CONSTANTS, lagfartPct: 2, fastighetsavgiftCap: 10_425 }
  const savedGlobals = () => holder.current.tables.tool_state?.[0]?.data as Constants | undefined
  const scenarioConstants = () => holder.current.tables.scenarios[0].constants as Constants
  const settle = () => act(async () => { await syncCoordinator.waitForIdle() })

  beforeEach(() => {
    const { tables, control } = holder.current
    Object.keys(tables).forEach((key) => delete tables[key])
    control.failing.clear()
    control.errors = {}
    tables.scenarios = [{
      id: 'villa', name: 'Villa', saved_at: '2026-07-01T00:00:00.000Z', revision: 1, inputs: DEFAULT_INPUTS, constants: OWN,
    }]
    activateSyncIdentity({ userId: 'yearly-user', householdId: 'yearly-house' })
    useStore.setState({
      inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS, mode: 'draft', activeScenarioId: null, scenarios: [],
      draftInputs: null, draftConstants: null, globalConstants: DEFAULT_CONSTANTS, hydrated: false, savePending: false,
    })
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
    vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
  })
  let removeDialog = () => {}
  beforeEach(() => { removeDialog = installNativeDialog() })
  afterEach(() => { removeDialog(); quarantineSyncIdentity() })

  it.each([
    ['is saved', false],
    ['fails to save', true],
  ])('changes only the cap of the global settings and %s', async (_, fails) => {
    useStore.setState({
      globalConstants: OWN,
      hydrated: true,
      scenarios: [{ id: 'villa', name: 'Villa', savedAt: '2026-07-01T00:00:00.000Z', inputs: DEFAULT_INPUTS }],
    })
    renderAt(NEW_YEAR, <Bostadskalkyl />, '/bostadskalkyl')
    await choose('More', 'Calculation settings')
    const dialog = await screen.findByRole('dialog')
    expect(syncCoordinator.getOutbox()).toEqual([])
    expect(savedGlobals()).toBeUndefined()

    if (fails) {
      holder.current.control.failing.add('sync_apply_tool_state')
      holder.current.control.errors.sync_apply_tool_state = { message: 'network unreachable', status: 0 }
    }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update to 2027' }))

    const updated = { ...OWN, fastighetsavgiftCap: 10_824 }
    expect(useStore.getState().globalConstants).toEqual(updated)
    expect(digits('Cap for houses (småhus)')).toBe('10824')
    expect(within(dialog).queryByRole('note', { name: 'Yearly figures' })).toBeNull()
    if (fails) {
      expect(await screen.findByText(failureText)).toBeInTheDocument()
      expect(savedGlobals()).toBeUndefined()
    } else {
      await waitFor(() => expect(savedGlobals()).toEqual(updated))
    }
  })

  it('changes only the cap of the open scenario, and saves nothing before that', async () => {
    renderAt(NEW_YEAR, <Routes><Route path="/bostadskalkyl/:id" element={<Bostadskalkyl />} /></Routes>, '/bostadskalkyl/villa')
    await waitFor(() => expect(useStore.getState().hydrated).toBe(true))
    await act(async () => {})
    expect(useStore.getState().activeScenarioId).toBe('villa')
    await settle()
    expect(scenarioConstants()).toEqual(OWN)
    expect(holder.current.tables.scenarios[0].revision).toBe(1)

    await userEvent.click(screen.getByRole('button', { name: 'Update to 2027' }))
    await waitFor(() => expect(scenarioConstants()).toEqual({ ...OWN, fastighetsavgiftCap: 10_824 }), { timeout: 5000 })
    expect(holder.current.tables.scenarios[0].inputs).toEqual(DEFAULT_INPUTS)
    expect(notice()).toBeNull()
  })
})
