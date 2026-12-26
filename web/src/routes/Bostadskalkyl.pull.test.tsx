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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import Bostadskalkyl from './Bostadskalkyl'
import { flushScenarioSave, useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, type Constants } from '../lib/calc'
import PersistenceNotice from '../components/PersistenceNotice'
import { errorMessages } from '../lib/i18n/errors'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import * as storage from '../lib/storage'
import type { Scenario } from '../lib/storage'
import type { LoanPart, Payment, Mortgage, RatePeriod, Valuation } from '../lib/mortgage'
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

// Plan 208 — the same two steps for what the home was bought for.
describe('Bostadskalkyl — fetch the purchase price from Bolånekoll (plan 208)', () => {
  const valuation = (over: Partial<Valuation> = {}): Valuation => ({ id: 'v1', created_at: '', date: '2020-01-01', value: 4_000_000, note: '', is_purchase: true, ...over })
  const fetchButton = () => screen.findByRole('button', { name: /Hämta inköpspris från Bolånekoll/ })
  const field = () => screen.getByRole('textbox', { name: /Inköpspris/ })
  const useButton = () => screen.findByRole('button', { name: 'Använd inköpspriset' })
  const stored = () => useStore.getState().scenarios[0].inputs.purchasePrice

  beforeEach(() => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
  })

  async function open() {
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')
    await user.click(await fetchButton())
    return user
  }

  it('shows the purchase price first, then Använd updates and PERSISTS the active scenario', async () => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValue([
      valuation({ id: 'later', value: 5_000_000, is_purchase: false }), valuation(),
    ])
    const user = await open()
    const apply = await useButton()
    expect(screen.getByText(/Bolånekoll: 4\s?000\s?000 kr/)).toBeTruthy()
    expect(stored()).toBe(0)
    expect(storage.saveScenarios).not.toHaveBeenCalled()

    await user.click(apply)

    expect(stored()).toBe(4_000_000)
    flushScenarioSave()
    expect(vi.mocked(storage.saveScenarios).mock.calls.at(-1)![0][0].inputs.purchasePrice).toBe(4_000_000)
    expect(useStore.getState().scenarios).toHaveLength(1)
  })

  it('Avbryt leaves the field alone', async () => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValue([valuation()])
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Avbryt hämtningen av inköpspriset' }))

    expect(stored()).toBe(0)
    expect(field()).toHaveValue('0')
    expect(await fetchButton()).toBeTruthy()
    expect(storage.saveScenarios).not.toHaveBeenCalled()
  })

  it.each([
    ['answers null', () => Promise.resolve(null)],
    ['rejects', () => Promise.reject(new Error('offline'))],
  ])('a failed read (%s) shows a retryable error and leaves the field untouched', async (_, read) => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockImplementationOnce(read)
    const user = await open()
    expect((await screen.findByText('Kunde inte hämta – försök igen')).closest('[role="alert"]')).not.toBeNull()
    expect(stored()).toBe(0)

    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValueOnce([valuation()])
    await user.click(screen.getByRole('button', { name: 'Försök igen med inköpspriset' }))
    expect(await useButton()).toBeTruthy()
    expect(stored()).toBe(0)
  })

  it.each([
    ['no valuations', []],
    ['no purchase among them', [valuation({ is_purchase: false })]],
  ])('nothing to fetch (%s) says so and leaves the field untouched', async (_, rows) => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValue(rows)
    await open()
    expect(await screen.findByText('Bolånekoll saknar köpeskilling')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(stored()).toBe(0)
  })

  it('the two fetches do not disturb each other', async () => {
    const purchase = deferred<Valuation[] | null>()
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockReturnValueOnce(purchase.promise)
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(snapshotWithBalance())
    const user = await open()

    await user.click(screen.getByRole('button', { name: /Hämta från Bolånekoll/ }))
    const applyMortgage = await screen.findByRole('button', { name: /^Använd ›/ })
    await act(async () => purchase.resolve([valuation()]))
    await user.click(applyMortgage)

    // The other preview is still waiting for its own answer.
    expect(stored()).toBe(0)
    await user.click(await useButton())
    expect(useStore.getState().scenarios[0].inputs).toMatchObject({ currentMortgage: PULLED, purchasePrice: 4_000_000 })
  })
})

// Plan 201 — "update to today's rules" writes settings, so it gets the
// writes/failures gate: cloud write, visible failure, and an undo that can only
// ever write back to the scenario or draft it came from.
describe('Bostadskalkyl — update to today’s rules', () => {
  // Settings without their own cap carry 2026's, which a later year flags with a
  // second notice (plan 207), so these tests run in 2026.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  })
  afterEach(() => { vi.useRealTimers() })

  const OLD: Constants = {
    ...DEFAULT_CONSTANTS,
    minDownPaymentPct: 15,
    lagfartPct: 2.5,
    amort: { ...DEFAULT_CONSTANTS.amort, incomeSurchargePct: 1 },
  }
  const UPDATED: Constants = { ...DEFAULT_CONSTANTS, lagfartPct: 2.5 }
  const old = (id: string) => scenario({ id, name: id, constants: structuredClone(OLD), inputs: { ...DEFAULT_INPUTS, amortRate: 3 } })

  function renderCalculator(path: string) {
    const router = createMemoryRouter(
      [{ path: '/bostadskalkyl/new', element: <Bostadskalkyl /> }, { path: '/bostadskalkyl/:id', element: <Bostadskalkyl /> }],
      { initialEntries: [path] },
    )
    const view = render(<><RouterProvider router={router} /><PersistenceNotice /></>)
    return { ...view, router }
  }

  const stored = (id: string) => useStore.getState().scenarios.find((s) => s.id === id)!
  const update = () => screen.findByRole('button', { name: 'Uppdatera till dagens regler' })
  // A closed toast is inert and hidden from assistive technology, so has no role.
  const undoButton = () => screen.queryByRole('button', { name: 'Ångra' })

  it('writes the new values to the store and the cloud, leaving every input alone', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A')])
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/A')
    const button = await update()
    const inputs = useStore.getState().inputs
    expect(undoButton()).toBeNull()

    await user.click(button)

    expect(useStore.getState().constants).toEqual(UPDATED)
    expect(stored('A').constants).toEqual(UPDATED)
    act(flushScenarioSave)
    expect(vi.mocked(storage.saveScenarios).mock.calls.at(-1)![0][0].constants).toEqual(UPDATED)
    expect(useStore.getState().inputs).toBe(inputs)
    expect(stored('A').inputs.amortRate).toBe(3)
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByText('Reglerna är uppdaterade')).toBeInTheDocument()
  })

  it('undo restores exactly the previous settings and keeps later input edits', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A')])
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/A')
    const button = await update()
    const previous = useStore.getState().constants

    await user.click(button)
    act(() => useStore.getState().setField('amortRate', 4))
    await user.click(undoButton()!)

    expect(useStore.getState().constants).toBe(previous)
    expect(stored('A').constants).toEqual(OLD)
    act(flushScenarioSave)
    expect(vi.mocked(storage.saveScenarios).mock.calls.at(-1)![0][0].constants).toEqual(OLD)
    expect(stored('A').inputs.amortRate).toBe(4)
    expect(undoButton()).toBeNull()
    expect(await update()).toBeInTheDocument()
  })

  it('updates and undoes the scratch draft without creating a scenario', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([])
    vi.mocked(storage.loadDraftConstants).mockResolvedValueOnce(structuredClone(OLD))
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/new')

    await user.click(await update())
    expect(useStore.getState().draftConstants).toEqual(UPDATED)
    expect(storage.saveDraftConstants).toHaveBeenLastCalledWith(UPDATED)

    await user.click(undoButton()!)
    expect(useStore.getState().draftConstants).toEqual(OLD)
    expect(storage.saveDraftConstants).toHaveBeenLastCalledWith(OLD)
    expect(useStore.getState().scenarios).toHaveLength(0)
    expect(storage.saveScenarios).not.toHaveBeenCalled()
  })

  it('offers no undo after another scenario is opened, and leaves that one untouched', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A'), old('B')])
    const user = userEvent.setup()
    const { router } = renderCalculator('/bostadskalkyl/A')
    await user.click(await update())
    expect(undoButton()).not.toBeNull()

    await act(() => router.navigate('/bostadskalkyl/B'))
    await waitFor(() => expect(useStore.getState().activeScenarioId).toBe('B'))

    expect(undoButton()).toBeNull()
    expect(useStore.getState().constants).toEqual(OLD)
    expect(stored('B').constants).toEqual(OLD)
    expect(stored('A').constants).toEqual(UPDATED)

    // Going back does not revive it.
    await act(() => router.navigate('/bostadskalkyl/A'))
    await waitFor(() => expect(useStore.getState().activeScenarioId).toBe('A'))
    expect(undoButton()).toBeNull()
  })

  it('forgets the undo when the draft becomes a saved scenario', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([])
    vi.mocked(storage.loadDraftConstants).mockResolvedValueOnce(structuredClone(OLD))
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/new')
    await user.click(await update())

    // The store keeps the same settings object here; only the target changes.
    act(() => { useStore.getState().saveDraftAsScenario('Sparad') })

    expect(undoButton()).toBeNull()
    expect(useStore.getState().scenarios[0].constants).toEqual(UPDATED)
  })

  it('forgets the undo once the settings are edited another way', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A')])
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/A')
    await user.click(await update())

    await user.click(screen.getByRole('button', { name: 'Beräkningsinställningar' }))
    const lagfart = within(await screen.findByRole('dialog')).getByRole('spinbutton', { name: /Lagfart/ })
    await user.type(lagfart, '{Backspace}9')

    expect(screen.queryByRole('button', { name: 'Ångra', hidden: true })?.closest('.undo-toast')).not.toHaveClass('open')
    expect(stored('A').constants?.minDownPaymentPct).toBe(10)
  })

  it('closes the undo after six seconds', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A')])
    renderCalculator('/bostadskalkyl/A')
    const button = await update()
    vi.useFakeTimers()
    try {
      act(() => button.click())
      act(() => { vi.advanceTimersByTime(5_999) })
      expect(undoButton()).not.toBeNull()
      act(() => { vi.advanceTimersByTime(1) })
      expect(undoButton()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells the user when the cloud write fails', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([old('A')])
    vi.mocked(storage.saveScenarios).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    renderCalculator('/bostadskalkyl/A')

    await user.click(await update())
    act(flushScenarioSave)

    expect(await screen.findByText(errorMessages.sv.persistence.offline)).toHaveAttribute('role', 'alert')
  })
})
