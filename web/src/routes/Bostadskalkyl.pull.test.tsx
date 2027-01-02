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
import { RouterProvider } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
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
import { choose } from '../test/bolanekoll'
import { openFigures, purchaseRouter } from '../test/homePurchase'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

// The persistence adapter is a stand-in, so hydrate and auto-save run against stubs.
vi.mock('../lib/storage', () => import('../test/purchaseStorage'))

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

const renderRoute = (path: string) => render(<RouterProvider router={purchaseRouter(path)} />)
/** Text without the difference between kinds of spaces. */
const plain = (element: HTMLElement) => (element.textContent ?? '').replace(/\s/g, ' ')

const scenario = (over: Partial<Scenario> = {}): Scenario => ({
  id: 'sc1', name: 'Nuvarande bostad', savedAt: '2026-07-01T00:00:00.000Z',
  inputs: { ...DEFAULT_INPUTS, currentMortgage: 1_000_000 },
  constants: DEFAULT_CONSTANTS, ...over,
})

let removeDialog = () => {}
afterEach(() => removeDialog())
beforeEach(() => {
  removeDialog = installNativeDialog()
  vi.clearAllMocks()
  resetStore()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
  vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
})

const shared = () => screen.findByTestId('shared-costs')
const today = () => screen.findByTestId('leg-now')

describe('what the household shares today, from Hushållsbudget', () => {
  it('says that it is being fetched rather than showing a made-up total', async () => {
    const request = deferred<Awaited<ReturnType<typeof BudgetStore.loadBudget>>>()
    vi.mocked(BudgetStore.loadBudget).mockReturnValueOnce(request.promise)
    renderRoute('/bostadskalkyl/new')

    expect(await shared()).toHaveTextContent('Hämtar gemensamma kostnader från Hushållsbudget…')
    expect(await shared()).not.toHaveTextContent(/\d/)
    request.resolve(null)
  })

  it('shows only the joint costs, and writes nothing', async () => {
    const budget = defaultState()
    budget.costs = [
      { id: 'joint-a', label: 'Boende', amount: 30_000, owner: 'joint' },
      { id: 'joint-b', label: 'Mat', amount: 10_000, owner: 'joint' },
      { id: 'individual', label: 'Eget', amount: 999, owner: 'a' },
    ]
    vi.mocked(BudgetStore.loadBudget).mockResolvedValue(budget)
    renderRoute('/bostadskalkyl/new')

    const box = await shared()
    await waitFor(() => expect(plain(box)).toContain('40 000 kr'))
    expect(box).toHaveTextContent('Allt ni delar på i dag')
    expect(BudgetStore.saveBudget).not.toHaveBeenCalled()
    expect(storage.saveScenarios).not.toHaveBeenCalled()
    expect(storage.saveDraft).not.toHaveBeenCalled()
  })

  it('tells no saved budget from one that cannot be read, and can ask again', async () => {
    vi.mocked(BudgetStore.loadBudget).mockResolvedValueOnce(null)
    const first = renderRoute('/bostadskalkyl/new')
    await waitFor(async () => expect(await shared()).toHaveTextContent('Det finns ingen sparad hushållsbudget.'))
    expect(await shared()).not.toHaveTextContent(/\d/)
    first.unmount()

    resetStore()
    vi.mocked(BudgetStore.loadBudget).mockRejectedValueOnce(new Error('budget unavailable'))
    renderRoute('/bostadskalkyl/new')
    await waitFor(async () => expect(await shared()).toHaveTextContent('Hushållsbudget går inte att nå just nu. Ingen kostnad för i dag visas.'))
    expect(await shared()).not.toHaveTextContent(/\d/)
    expect(BudgetStore.saveBudget).not.toHaveBeenCalled()

    vi.mocked(BudgetStore.loadBudget).mockResolvedValueOnce({ ...defaultState(), costs: [{ id: 'j', label: 'Mat', amount: 8_000, owner: 'joint' }] })
    await userEvent.click(within(await shared()).getByRole('button', { name: 'Försök igen' }))
    await waitFor(async () => expect(plain(await shared())).toContain('8 000 kr'))
  })
})

describe('the loan today beside the new one (plan 125)', () => {
  it('compares the three without saving, or replacing the debt written in the home', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(costSnapshot())
    renderRoute('/bostadskalkyl/sc1')

    await waitFor(async () => expect(plain(await today())).toContain('3,25 %'))
    expect(plain(await today())).toMatch(/6 33[78] kr/)
    // Today 6 337,50 kr a month before the deduction, Bank A 26 812,50 and Bank B 28 762,50.
    const all = plain(screen.getByTestId('mortgage-comparison'))
    expect(all).toContain('Bank A kostar 20 475 kr mer varje månad än i dag.')
    expect(all).toContain('Bank B kostar 22 425 kr mer varje månad än i dag.')
    expect(all).toContain('Bank A är 1 950 kr billigare än Bank B.')
    // Where today's figures come from, and how the repayment was found.
    expect(all).toContain('Från Bolånekoll, hämtat nyss. Ingen planerad amortering är angiven i Bolånekoll, så den räknas som 0 kr.')

    await userEvent.click(within(screen.getByTestId('mortgage-comparison')).getByRole('button', { name: 'Alla siffror' }))
    const rows = Object.fromEntries(screen.getAllByRole('row').map((row) => [...row.children].map((cell) => plain(cell as HTMLElement))).map(([name, ...cells]) => [name, cells]))
    expect(rows['Ränta'][0]).toBe('3,25 %')
    expect(rows['Lån'][0]).toBe('2 340 000')
    // What belongs to the new home is not known for today, so it isn't shown as 0.
    for (const name of ['Fastighetsavgift', 'Drift', 'Hela boendet', 'Hela boendet efter avdraget']) {
      expect(rows[name][0]).toBe('–')
      expect(rows[name][1]).toMatch(/\d/)
    }

    expect(useStore.getState().inputs.currentMortgage).toBe(1_000_000)
    expect(storage.saveScenarios).not.toHaveBeenCalled()
    expect(storage.saveDraft).not.toHaveBeenCalled()
  })

  it.each([
    ['no active loan', () => ({ mortgages: [], parts: [], periods: [], payments: [] }), 'Det finns inget pågående bolån med skuld i Bolånekoll.'],
    ['a loan without a rate', () => costSnapshot({ periods: [] }), 'Lånet i Bolånekoll saknar ränta.'],
    ['Bolånekoll out of reach', () => null, 'Bolånekoll går inte att nå just nu. Ingen kostnad för i dag visas.'],
  ])('shows no believable 0 kr for %s', async (_, answer, text) => {
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(answer())
    renderRoute('/bostadskalkyl/new')
    await waitFor(async () => expect(await today()).toHaveTextContent(text))
    expect(await today()).not.toHaveTextContent(/\d/)
    expect(screen.queryByText(/varje månad än i dag/)).toBeNull()
    // The two banks can still be compared.
    expect(plain(screen.getByTestId('mortgage-comparison'))).toContain('Bank A är 1 950 kr billigare än Bank B.')
  })

  it('asks again after a failure, and drops an answer that has been overtaken', async () => {
    const first = deferred<ActiveMortgageCostSnapshot | null>()
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(null)
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/new')
    const retry = await within(await today()).findByRole('button', { name: 'Försök igen' })

    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValueOnce(costSnapshot())
    await user.click(retry)
    const again = await screen.findByRole('button', { name: 'Hämta igen' })

    // Pressed twice at once: the first question is answered last.
    vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(costSnapshot())
    act(() => { again.click(); again.click() })
    await waitFor(async () => expect(plain(await today())).toMatch(/6 33[78] kr/))
    await act(async () => first.resolve(costSnapshot({ payments: [saldo('p1', 9_990_000)] })))
    expect(plain(await today())).toMatch(/6 33[78] kr/)
  })
})

describe('Bostadskalkyl — Hämta från Bolånekoll (plan 118)', () => {
  it('bound scenario: pull → Använd updates and PERSISTS the active scenario, creating none', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(snapshotWithBalance())
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')
    await openFigures('sale')

    await screen.findByRole('button', { name: 'Hämta skulden från Bolånekoll' })
    await user.click(screen.getByRole('button', { name: 'Hämta skulden från Bolånekoll' }))
    // Preview appears with an explicit apply step — never auto-applied.
    const apply = await screen.findByRole('button', { name: 'Använd skulden' })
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
    await openFigures('sale')

    await user.click(await screen.findByRole('button', { name: 'Hämta skulden från Bolånekoll' }))
    await user.click(await screen.findByRole('button', { name: 'Använd skulden' }))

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
    await openFigures('sale')

    await user.click(await screen.findByRole('button', { name: 'Hämta skulden från Bolånekoll' }))
    await screen.findByText(/Kunde inte hämta/)
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(1_000_000) // untouched
  })

  it('empty Bolånekoll (no active agreement): shows the empty note and leaves a manual value UNCHANGED', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(emptySnapshot())
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')
    await openFigures('sale')

    await user.click(await screen.findByRole('button', { name: 'Hämta skulden från Bolånekoll' }))
    await screen.findByText('Bolånekoll har ingen skuld just nu')
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(useStore.getState().scenarios[0].inputs.currentMortgage).toBe(1_000_000) // never overwritten with 0
  })
})

// Plan 208 — the same two steps for what the home was bought for.
describe('Bostadskalkyl — fetch the purchase price from Bolånekoll (plan 208)', () => {
  const valuation = (over: Partial<Valuation> = {}): Valuation => ({ id: 'v1', created_at: '', date: '2020-01-01', value: 4_000_000, note: '', is_purchase: true, ...over })
  const fetchButton = () => screen.findByRole('button', { name: 'Hämta köpesumman från Bolånekoll' })
  const field = () => screen.getByRole('textbox', { name: 'Det ni betalade för bostaden' })
  const useButton = () => screen.findByRole('button', { name: 'Använd köpesumman' })
  const stored = () => useStore.getState().scenarios[0].inputs.purchasePrice

  beforeEach(() => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([scenario()])
  })

  async function open() {
    const user = userEvent.setup()
    renderRoute('/bostadskalkyl/sc1')
    await openFigures('sale')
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
    await user.click(await screen.findByRole('button', { name: 'Avbryt hämtningen av köpesumman' }))

    expect(stored()).toBe(0)
    expect(field()).toHaveValue('')
    expect(await fetchButton()).toBeTruthy()
    expect(storage.saveScenarios).not.toHaveBeenCalled()
  })

  it.each([
    ['answers null', () => Promise.resolve(null)],
    ['rejects', () => Promise.reject(new Error('offline'))],
  ])('a failed read (%s) shows a retryable error and leaves the field untouched', async (_, read) => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockImplementationOnce(read)
    const user = await open()
    expect((await screen.findByText('Kunde inte hämta')).closest('[role="alert"]')).not.toBeNull()
    expect(stored()).toBe(0)

    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValueOnce([valuation()])
    await user.click(screen.getByRole('button', { name: 'Försök hämta köpesumman igen' }))
    expect(await useButton()).toBeTruthy()
    expect(stored()).toBe(0)
  })

  it.each([
    ['no valuations', []],
    ['no purchase among them', [valuation({ is_purchase: false })]],
  ])('nothing to fetch (%s) says so and leaves the field untouched', async (_, rows) => {
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockResolvedValue(rows)
    await open()
    expect(await screen.findByText('Bolånekoll har ingen köpesumma')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Använd/ })).toBeNull()
    expect(stored()).toBe(0)
  })

  it('the two fetches do not disturb each other', async () => {
    const purchase = deferred<Valuation[] | null>()
    vi.mocked(MortgageStore.loadPurchasePriceSnapshot).mockReturnValueOnce(purchase.promise)
    vi.mocked(MortgageStore.loadMortgageBalanceSnapshot).mockResolvedValue(snapshotWithBalance())
    const user = await open()

    await user.click(screen.getByRole('button', { name: 'Hämta skulden från Bolånekoll' }))
    const applyMortgage = await screen.findByRole('button', { name: 'Använd skulden' })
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
    const router = purchaseRouter(path)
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

    await choose('Mer', 'Beräkningsinställningar')
    const lagfart = within(await screen.findByRole('dialog')).getByRole('textbox', { name: /Lagfart/ })
    await user.type(lagfart, '{Backspace}9')

    expect(undoButton()).toBeNull()
    expect(stored('A').constants?.lagfartPct).toBe(2.9)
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
