// @vitest-environment jsdom
// Plan 118 — Bostadskalkyl's "Hämta från Bolånekoll" pull. Drives the real
// route + store and asserts the AGENTS.md writes/failures gate for the two
// destinations (bound scenario vs scratch draft) plus the two do-not-overwrite
// guarantees (read failure and empty Bolånekoll data leave the field intact).
//
// The mock boundary is mortgage-store (loadMortgageBalanceSnapshot) and storage
// (the persistence adapter): this proves the component reacts to the store's
// result and routes the applied value through the existing setField/persist
// path — activeAgreementBalance itself stays REAL so the pulled number is the
// genuine authoritative balance, not a hand-fed constant.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Bostadskalkyl from './Bostadskalkyl'
import { flushScenarioSave, useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS } from '../lib/calc'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import * as storage from '../lib/storage'
import type { Scenario } from '../lib/storage'
import type { LoanPart, Payment, Mortgage, RatePeriod } from '../lib/mortgage'
import type { ActiveMortgageBalanceSnapshot, ActiveMortgageCostSnapshot } from '../lib/mortgage-store'
import { defaultState } from '../lib/hushallsbudget'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

// Fully mock the persistence adapter so hydrate + auto-save run against
// controllable stubs (real storage would hit idb/localStorage jsdom lacks).
vi.mock('../lib/storage', () => ({
  runMigrations: vi.fn(),
  loadScenarios: vi.fn(async () => [] as Scenario[]),
  saveScenarios: vi.fn(async () => {}),
  deleteScenarios: vi.fn(async () => {}),
  loadDraft: vi.fn(async () => null),
  saveDraft: vi.fn(async () => {}),
  clearDraft: vi.fn(async () => {}),
  loadSession: vi.fn(async () => null),
  clearSession: vi.fn(async () => {}),
  loadDriftItems: vi.fn(async () => []),
  saveDriftItems: vi.fn(async () => {}),
  loadSavingsItems: vi.fn(async () => []),
  saveSavingsItems: vi.fn(async () => {}),
  loadDriftYearly: vi.fn(async () => false),
  saveDriftYearly: vi.fn(async () => {}),
  loadGlobalConstants: vi.fn(async () => null),
  saveGlobalConstants: vi.fn(async () => {}),
  loadDraftConstants: vi.fn(async () => null),
  saveDraftConstants: vi.fn(async () => {}),
  clearDraftConstants: vi.fn(async () => {}),
}))

// ── Snapshot fixtures (real activeAgreementBalance resolves the number) ───────
const mortgage = (over: Partial<Mortgage> = {}): Mortgage => ({ id: 'm1', created_at: '', bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false, end_date: null, ...over })
const part = (over: Partial<LoanPart> = {}): LoanPart => ({ id: 'p1', created_at: '', label: 'Del 1', loan_number: '', start_balance: 0, start_date: '2024-01-01', archived: false, mortgage_id: 'm1', original_balance: null, original_date: null, ...over })
const saldo = (loan_part_id: string, balance_after: number): Payment => ({ id: 's-' + loan_part_id, created_at: '', loan_part_id, date: '2026-05-31', kind: 'payment', description: '', amount: 0, balance_after, paid_by: 'joint', source: 'import' })

// One active agreement, one part with an explicit Saldo of 2 340 000 → the real
// selector resolves exactly 2 340 000.
const snapshotWithBalance = (): ActiveMortgageBalanceSnapshot => ({
  mortgages: [mortgage()],
  parts: [part()],
  payments: [saldo('p1', 2_340_000)],
})
const PULLED = 2_340_000
const emptySnapshot = (): ActiveMortgageBalanceSnapshot => ({ mortgages: [], parts: [], payments: [] })
const rate = (loan_part_id = 'p1', value = 3.25): RatePeriod => ({ id: `r-${loan_part_id}`, created_at: '', loan_part_id, start_date: '2026-01-01', end_date: null, rate: value, rate_type: 'rörlig' })
const costSnapshot = (over: Partial<ActiveMortgageCostSnapshot> = {}): ActiveMortgageCostSnapshot => ({
  ...snapshotWithBalance(), periods: [rate()], ...over,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function resetStore() {
  useStore.setState({
    inputs: DEFAULT_INPUTS,
    constants: DEFAULT_CONSTANTS,
    mode: 'draft',
    activeScenarioId: null,
    scenarios: [],
    draftInputs: null,
    draftConstants: null,
    hydrated: false,
    savePending: false,
    driftItems: [],
    savingsItems: [],
    driftYearly: false,
  })
}

function renderRoute(path: string) {
  const router = createMemoryRouter(
    [{ path: '/bostadskalkyl/:id', element: <Bostadskalkyl /> }, { path: '/bostadskalkyl/new', element: <Bostadskalkyl /> }, { path: '/bostadskalkyl', element: <Bostadskalkyl /> }],
    { initialEntries: [path] },
  )
  return render(<RouterProvider router={router} />)
}

const scenario = (over: Partial<Scenario> = {}): Scenario => ({
  id: 'sc1', name: 'Nuvarande bostad', savedAt: '2026-07-01T00:00:00.000Z',
  inputs: { ...DEFAULT_INPUTS, currentMortgage: 1_000_000 },
  constants: DEFAULT_CONSTANTS, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetStore()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
  vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
})

describe('Bostadskalkyl — live Bolånkoll mortgage comparison (plan 125)', () => {
  it('shows that current shared costs are still loading rather than a made-up total', async () => {
    const request = deferred<Awaited<ReturnType<typeof BudgetStore.loadBudget>>>()
    vi.mocked(BudgetStore.loadBudget).mockReturnValueOnce(request.promise)

    renderRoute('/bostadskalkyl/new')

    expect(await screen.findByTestId('current-shared-cost-column')).toHaveTextContent('Hämtar delade kostnader från Hushållsbudget…')
    request.resolve(null)
  })

  it('loads the saved Hushållsbudget joint-cost total read-only', async () => {
    const budget = defaultState()
    budget.costs = [
      { id: 'joint-a', label: 'Boende', amount: 30_000, owner: 'joint' },
      { id: 'joint-b', label: 'Mat', amount: 10_000, owner: 'joint' },
      { id: 'individual', label: 'Eget', amount: 999, owner: 'a' },
    ]
    vi.mocked(BudgetStore.loadBudget).mockResolvedValue(budget)

    renderRoute('/bostadskalkyl/new')

    const proposedCosts = await screen.findByLabelText('Föreslagen bostads övriga kostnader')
    await waitFor(() => expect(proposedCosts).toHaveAttribute('data-current-shared-cost-status', 'ready'))
    expect(proposedCosts).toHaveAttribute('data-current-shared-cost', '40000')
    const currentCosts = screen.getByTestId('current-shared-cost-column')
    expect(currentCosts).toHaveTextContent('Hushåll nu')
    expect(currentCosts).toHaveTextContent('40000')
    expect(currentCosts).toHaveTextContent('Ingår i Hushåll nu')
    expect(currentCosts).toHaveTextContent('Inte beräknad')
    expect(BudgetStore.saveBudget).not.toHaveBeenCalled()
    expect(storage.saveScenarios).not.toHaveBeenCalled()
    expect(storage.saveDraft).not.toHaveBeenCalled()
  })

  it('distinguishes no saved Hushållsbudget from a rejected read without using defaults', async () => {
    vi.mocked(BudgetStore.loadBudget).mockResolvedValueOnce(null)
    const first = renderRoute('/bostadskalkyl/new')
    const missing = await screen.findByLabelText('Föreslagen bostads övriga kostnader')
    await waitFor(() => expect(missing).toHaveAttribute('data-current-shared-cost-status', 'empty'))
    expect(missing).not.toHaveAttribute('data-current-shared-cost')
    expect(screen.getByTestId('current-shared-cost-column')).toHaveTextContent('Ingen sparad Hushållsbudget hittades.')
    first.unmount()

    resetStore()
    vi.mocked(BudgetStore.loadBudget).mockRejectedValueOnce(new Error('budget unavailable'))
    renderRoute('/bostadskalkyl/new')
    const rejected = await screen.findByLabelText('Föreslagen bostads övriga kostnader')
    await waitFor(() => expect(rejected).toHaveAttribute('data-current-shared-cost-status', 'unavailable'))
    expect(rejected).not.toHaveAttribute('data-current-shared-cost')
    expect(screen.getByTestId('current-shared-cost-column')).toHaveTextContent('Hushållsbudget är inte tillgänglig just nu. Ingen nuvarande kostnad visas.')
    expect(BudgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('auto-loads a read-only current leg without persisting or replacing Plan 118 currentMortgage', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(costSnapshot())
    renderRoute('/bostadskalkyl/sc1')

    expect(await screen.findByTestId('current-mortgage-column')).toBeTruthy()
    expect(await screen.findByTestId('current-mortgage-info')).toBeTruthy()
    expect(screen.getByTestId('mortgage-comparison')).toBeTruthy()
    expect(screen.getByTestId('current-mortgage-column')).toBeTruthy()
    expect(screen.getByTestId('proposed-bank-a')).toBeTruthy()
    expect(screen.getByTestId('proposed-bank-b')).toBeTruthy()
    expect(screen.getByText('Föreslagen bostad · utöver bolånejämförelsen')).toBeTruthy()
    // The current leg uses the same rate slot as both proposed banks; the rate
    // is not repeated in the aligned monthly-breakdown rows below it.
    expect(screen.getByTestId('current-mortgage-rate')).toHaveTextContent('3,25 %')
    expect(screen.getAllByText('Räntesats')).toHaveLength(3)
    expect(screen.getByText(/Hushåll nu visar alla delade kostnader från Hushållsbudget/)).toBeTruthy()
    // Deterministic fixture/defaults: current 6 337,50 kr/mån gross, Bank A
    // 26 812,50 and Bank B 28 762,50. All three gross-payment comparisons
    // must identify the cheaper leg and keep Swedish grouped `kr/mån` copy.
    const deltas = screen.getByLabelText('Skillnader i bolånebetalning').textContent ?? ''
    expect(deltas).toMatch(/Bank A j.mf.rt med nuvarande/)
    expect(deltas).toMatch(/Bank B j.mf.rt med nuvarande/)
    expect(deltas).toMatch(/Bank A j.mf.rt med Bank B/)
    expect(deltas).toMatch(/Nuvarande bol.n .r 20\s?475 kr\/m.n billigare/)
    expect(deltas).toMatch(/Nuvarande bol.n .r 22\s?425 kr\/m.n billigare/)
    expect(deltas).toMatch(/Bank A .r 1\s?950 kr\/m.n billigare/)
    const currentLeg = screen.getByTestId('current-mortgage-column').textContent ?? ''
    expect(currentLeg).toMatch(/6\s?337[,.]5/)
    // Provenance now lives behind the info popover (source · freshness ·
    // amortisation basis), keeping the column lean; open it to assert.
    const user = userEvent.setup()
    await user.click(screen.getByTestId('current-mortgage-info'))
    const info = await screen.findByTestId('current-mortgage-info-popover')
    expect(info).toHaveTextContent('Uppdaterad nu')
    expect(info).toHaveTextContent(/amortering hittad/)
    expect(useStore.getState().inputs.currentMortgage).toBe(1_000_000)
    expect(storage.saveScenarios).not.toHaveBeenCalled()
    expect(storage.saveDraft).not.toHaveBeenCalled()
  })

  it('keeps no plausible 0 kr leg for empty, missing-rate, or unavailable Bolånkoll data', async () => {
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce({ mortgages: [], parts: [], periods: [], payments: [] })
    const first = renderRoute('/bostadskalkyl/new')
    expect(await screen.findByText(/Inget aktivt bolån med saldo/)).toBeTruthy()
    first.unmount()

    resetStore()
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(costSnapshot({ periods: [] }))
    const second = renderRoute('/bostadskalkyl/new')
    expect(await screen.findByText(/saknar räntesats/)).toBeTruthy()
    second.unmount()

    resetStore()
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(null)
    renderRoute('/bostadskalkyl/new')
    expect(await screen.findByText(/inte tillgängligt just nu/)).toBeTruthy()
    expect(screen.queryByText('0 kr')).toBeNull()
  })

  it('retries unavailable data and discards a superseded household-scope request', async () => {
    const first = deferred<ActiveMortgageCostSnapshot | null>()
    const second = deferred<ActiveMortgageCostSnapshot | null>()
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/new')

    await user.click(await screen.findByRole('button', { name: /Uppdatera igen/ }))
    first.resolve(costSnapshot({ payments: [saldo('p1', 9_990_000)] }))
    second.resolve(costSnapshot())
    expect(await screen.findByTestId('current-mortgage-rate')).toBeTruthy()
    expect(screen.queryByText(/9\s?990\s?000/)).toBeNull()

    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(null)
    await user.click(screen.getByRole('button', { name: /Uppdatera/ }))
    expect(await screen.findByText(/inte tillgängligt just nu/)).toBeTruthy()
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(costSnapshot())
    await user.click(screen.getByRole('button', { name: /Försök igen/ }))
    expect(await screen.findByTestId('current-mortgage-rate')).toBeTruthy()
  })
})

describe('Bostadskalkyl — Hämta från Bolånekoll (plan 118)', () => {
  it('bound scenario: pull → Använd updates and PERSISTS the active scenario, creating none', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(snapshotWithBalance())
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')

    await screen.findByRole('button', { name: /Hämta från Bolånekoll/ })
    await user.click(screen.getByRole('button', { name: /Hämta från Bolånekoll/ }))
    // Preview appears with an explicit apply step — never auto-applied.
    const apply = await screen.findByRole('button', { name: /Använd/ })
    expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(1_000_000) // still unchanged pre-apply

    await user.click(apply)
    await waitFor(() => expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(PULLED))
    // Persisted through the existing setField path, no new scenario.
    flushScenarioSave() // don't wait for the pause (plan 206)
    expect(storage.saveScenarios).toHaveBeenCalled()
    const lastSaved = vi.mocked(storage.saveScenarios).mock.calls.at(-1)![0]
    expect(lastSaved).toHaveLength(1)
    expect(lastSaved[0].inputs.currentMortgage).toBe(PULLED)
    expect(useStore.getState().scenarios).toHaveLength(1)
  })

  it('/new draft: pull → Använd updates the scratch draft without creating a scenario', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(snapshotWithBalance())
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/new')

    await user.click(await screen.findByRole('button', { name: /Hämta från Bolånekoll/ }))
    await user.click(await screen.findByRole('button', { name: /Använd/ }))

    await waitFor(() => expect(useStore.getState().draftInputs?.currentMortgage).toBe(PULLED))
    expect(useStore.getState().inputs.currentMortgage).toBe(PULLED)
    expect(useStore.getState().scenarios).toHaveLength(0)
    expect(storage.saveDraft).toHaveBeenCalled()
    expect(storage.saveScenarios).not.toHaveBeenCalled()
  })

  it('unavailable source (snapshot null): shows a retryable error and leaves a manual value UNCHANGED', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(null)
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')

    await user.click(await screen.findByRole('button', { name: /Hämta från Bolånekoll/ }))
    await screen.findByText(/Kunde inte hämta/)
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(1_000_000) // untouched
  })

  it('empty Bolånekoll (no active agreement): shows the empty note and leaves a manual value UNCHANGED', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(emptySnapshot())
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')

    await user.click(await screen.findByRole('button', { name: /Hämta från Bolånekoll/ }))
    await screen.findByText(/saknar aktuellt saldo/)
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(1_000_000) // never overwritten with 0
  })
})
