// @vitest-environment jsdom
// The homes side by side: the words in both languages, the order, and the rules each
// home is worked out with.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, derive, type Constants } from '../lib/calc'
import * as storage from '../lib/storage'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import type { Scenario } from '../lib/storage'
import type { Lang } from '../lib/i18n/lang'
import { choose } from '../test/bolanekoll'
import { purchaseRouter } from '../test/homePurchase'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

vi.mock('../lib/storage', () => import('../test/purchaseStorage'))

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
    driftItems: [],
    savingsItems: [],
    driftYearly: false,
  })
}

const renderPage = (lang: Lang) =>
  render(<LanguageProvider initial={lang}><RouterProvider router={purchaseRouter('/bostadskalkyl')} /></LanguageProvider>)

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

const saved = (name: string, over: Partial<Scenario> = {}): Scenario => ({
  id: name, name, savedAt: '2026-07-01T00:00:00.000Z',
  inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS, ...over,
})

const THREE = () => useStore.setState({ hydrated: true, scenarios: [saved('A'), saved('B'), saved('C')] })

const names = () => [...document.querySelectorAll('.bo-open')].map((button) => button.textContent)

describe('the words', () => {
  it.each([
    ['en', 'Add the first home', 'Add a home', 'Home purchase calculator — Hemma·OS'],
    ['sv', 'Lägg till den första bostaden', 'Lägg till en bostad', 'Bostadskalkyl — Hemma·OS'],
  ] as const)('with nothing saved (%s)', async (lang, title, action, page) => {
    useStore.setState({ hydrated: true })
    renderPage(lang)
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
    expect(screen.getByRole('button', { name: action })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe(page))
  })

  it.each([
    ['en', 'Search homes', 'Last changed', /^1 Jul 2026$/, 'No home is called “zzz”.'],
    ['sv', 'Sök bostad', 'Senast ändrad', /^1 juli 2026$/, 'Ingen bostad heter ”zzz”.'],
  ] as const)('search, order and dates (%s)', async (lang, search, recent, date, none) => {
    THREE()
    renderPage(lang)
    const field = await screen.findByRole('searchbox', { name: search })
    expect(screen.getByRole('option', { name: recent })).toBeTruthy()
    expect(screen.getAllByText(date)).toHaveLength(3)
    await userEvent.type(field, 'zzz')
    expect(screen.getByText(none)).toBeTruthy()
  })
})

describe('the order', () => {
  const homes = () => [
    saved('Dyr', { inputs: { ...DEFAULT_INPUTS, newPrice: 9_000_000, deposit: 2_000_000 } }),
    saved('Billig', { inputs: { ...DEFAULT_INPUTS, newPrice: 3_000_000, deposit: 1_000_000 } }),
    saved('Mellan', { inputs: { ...DEFAULT_INPUTS, newPrice: 5_000_000, deposit: 1_000_000 } }),
  ]

  it('has the cheapest month first, and says how much less it is than the next', async () => {
    useStore.setState({ hydrated: true, scenarios: homes() })
    renderPage('sv')
    await screen.findByRole('heading', { name: 'Lägst varje månad' })
    expect(names()).toEqual(['Billig', 'Mellan', 'Dyr'])
    const [low, next] = homes().filter((one) => one.name !== 'Dyr').map((one) => derive(one.inputs).effectiveMonthly)
    const amount = (kr: number) => Math.round(kr).toLocaleString('sv-SE').replace(/\s/g, ' ') + ' kr'
    const plain = document.querySelector('main')!.textContent!.replace(/\s/g, ' ')
    expect(plain).toContain(`Billig, efter ränteavdraget · ${amount(next - low)} mindre än Mellan`)
    expect(plain).toContain(amount(low))
  })

  it('can be changed, and one home be found', async () => {
    useStore.setState({ hydrated: true, scenarios: homes() })
    renderPage('sv')
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Ordning' }), 'Dyrast först')
    expect(names()).toEqual(['Dyr', 'Mellan', 'Billig'])
    await userEvent.type(screen.getByRole('searchbox'), 'mell')
    await waitFor(() => expect(names()).toEqual(['Mellan']))
  })
})

describe('a copy', () => {
  it.each([
    ['sv', 'Lägenheten', 'Mer om Lägenheten', 'Gör en kopia', 'Lägenheten (kopia)'],
    ['en', 'Flat', 'More about Flat', 'Make a copy', 'Flat (copy)'],
    ['sv', '', 'Mer om Namnlöst', 'Gör en kopia', 'Namnlöst (kopia)'],
    ['en', '', 'More about Untitled', 'Make a copy', 'Untitled (copy)'],
  ] as const)('is named in %s from “%s”', async (lang, name, menu, item, expected) => {
    useStore.setState({ hydrated: true, scenarios: [saved(name)] })
    renderPage(lang)
    await choose(menu, item)
    expect(useStore.getState().scenarios.map((s) => s.name)).toContain(expected)
  })
})

// Plan 201 — the cards follow the scenario's own limits, and settings saved
// before 1 April 2026 are flagged but never changed without the user asking.
describe('the rules of 1 April 2026', () => {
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
    amort: { ...DEFAULT_CONSTANTS.amort, incomeSurchargePct: 1 },
  }
  // 5 000 000 − 600 000 = 4 400 000 → LTV 88 %.
  const LTV88 = { ...DEFAULT_INPUTS, newPrice: 5_000_000, deposit: 600_000 }

  const card = async (name: string) => (await screen.findByRole('button', { name })).closest<HTMLElement>('.bo-card')!
  const ltvOf = (el: HTMLElement) => el.querySelector<HTMLElement>('.bo-facts [title]')!

  it.each([
    ['sv', 'Lån på 70–90 %: amortera 2 % om året', 'Över bolånetaket på 85 %', 'Lån 88 % av priset, över taket på 85 %'],
    ['en', 'A loan of 70–90 %: pay off 2 % a year', 'Over the mortgage cap (bolånetak) of 85 %', 'Loan 88 % of the price, over the 85 % cap'],
  ] as const)('judges a loan of 88 %% by the home’s own cap (%s)', async (lang, newTitle, oldTitle, oldText) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Ny', { inputs: LTV88 }), saved('Gammal', { inputs: LTV88, constants: OLD })] })
    renderPage(lang)
    const plain = (value: string | null) => value?.replace(/\s/g, ' ')
    const current = ltvOf(await card('Ny'))
    expect(plain(current.textContent)).toMatch(/88 %/)
    expect(current).toHaveAttribute('data-tone', 'warn')
    expect(plain(current.title)).toBe(newTitle)
    const old = ltvOf(await card('Gammal'))
    expect(old).toHaveAttribute('data-tone', 'bad')
    expect(plain(old.title)).toBe(oldTitle)
    // Said in words too, not only with a colour.
    expect(plain(old.textContent)).toBe(oldText)
  })

  // Exactly at a limit belongs to the lower band.
  it.each([
    [500_000, 'warn'], // 90 % = the cap
    [499_999, 'bad'],
    [1_500_000, 'good'], // 70 %
  ])('a deposit of %i kr on 5 000 000 kr is %s', async (deposit, tone) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Gräns', { inputs: { ...LTV88, deposit } })] })
    renderPage('sv')
    expect(ltvOf(await card('Gräns'))).toHaveAttribute('data-tone', tone)
  })

  it('states the good band as at most 1 %', async () => {
    useStore.setState({ hydrated: true, scenarios: [saved('Låg', { inputs: { ...LTV88, deposit: 2_000_000 } })] })
    renderPage('sv')
    expect(ltvOf(await card('Låg')).title.replace(/\s/g, ' ')).toBe('Högst 70 % lån: amortera högst 1 % om året')
  })

  it.each([['sv', 'Äldre regler'], ['en', 'Older rules']] as const)('marks only old-rules cards with a text chip (%s)', async (lang, chip) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Ny'), saved('Gammal', { constants: OLD })] })
    renderPage(lang)
    expect(within(await card('Gammal')).getByText(chip)).toBeInTheDocument()
    expect(within(await card('Ny')).queryByText(chip)).toBeNull()
  })

  it('flags a scenario without its own settings when the global ones are old', async () => {
    useStore.setState({ hydrated: true, globalConstants: OLD, scenarios: [saved('Följer', { inputs: LTV88, constants: undefined })] })
    renderPage('sv')
    const row = await card('Följer')
    expect(within(row).getByText('Äldre regler')).toBeInTheDocument()
    expect(ltvOf(row)).toHaveAttribute('data-tone', 'bad')
  })

  it.each([
    ['with its own old settings', { draftConstants: OLD, globalConstants: DEFAULT_CONSTANTS }, true],
    ['following old global settings', { draftConstants: null, globalConstants: OLD }, true],
    ['with current settings', { draftConstants: DEFAULT_CONSTANTS, globalConstants: OLD }, false],
  ] as const)('applies the same rules to a draft %s', async (_label, state, old) => {
    useStore.setState({ hydrated: true, draftInputs: LTV88, ...state })
    renderPage('sv')
    const row = await card('Ny bostad')
    expect(within(row).queryByText('Äldre regler') !== null).toBe(old)
    expect(ltvOf(row).dataset.tone === 'bad').toBe(old)
  })

  it('updates the global settings from the settings dialog, after which the notice is gone', async () => {
    const custom = { ...OLD, lagfartPct: 2.5 }
    useStore.setState({ hydrated: true, globalConstants: custom, scenarios: [saved('Ny')] })
    renderPage('sv')
    const user = userEvent.setup()
    await choose('Mer', 'Beräkningsinställningar')
    const dialog = await screen.findByRole('dialog')
    await user.click(within(within(dialog).getByRole('note')).getByRole('button', { name: 'Uppdatera till dagens regler' }))

    const expected = { ...DEFAULT_CONSTANTS, lagfartPct: 2.5 }
    expect(useStore.getState().globalConstants).toEqual(expected)
    expect(storage.saveGlobalConstants).toHaveBeenCalledWith(expected)
    expect(within(dialog).queryByRole('note')).toBeNull()
    expect(useStore.getState().scenarios[0].constants).toEqual(DEFAULT_CONSTANTS)
  })
})
