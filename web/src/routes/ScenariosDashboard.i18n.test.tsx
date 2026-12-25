// @vitest-environment jsdom
// Plan 158 — ScenariosDashboard renders in both languages. English is the route's original
// copy; Swedish reuses the shared components' financial wording.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import ScenariosDashboard from './ScenariosDashboard'
import { LanguageProvider } from '../components/LanguageProvider'
import { useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, type Constants } from '../lib/calc'
import * as storage from '../lib/storage'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import type { Scenario } from '../lib/storage'
import type { Lang } from '../lib/i18n/lang'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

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

function renderPage(lang: Lang) {
  const router = createMemoryRouter(
    [{ path: '/bostadskalkyl', element: <ScenariosDashboard /> }, { path: '/', element: <div /> }, { path: '/bostadskalkyl/new', element: <div /> }, { path: '/bostadskalkyl/:id', element: <div /> }],
    { initialEntries: ['/bostadskalkyl'] },
  )
  return render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
}

beforeEach(() => {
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

describe('ScenariosDashboard copy', () => {
  it('renders the empty state in English and Swedish', async () => {
    useStore.setState({ hydrated: true })
    const en = renderPage('en')
    expect(await screen.findByText('Model your first home purchase')).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Home purchase calculator — Hemma·OS'))
    en.unmount()
    renderPage('sv')
    expect(await screen.findByText('Modellera ditt första bostadsköp')).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ Nytt scenario' })).toBeTruthy()
    expect(screen.queryByText('Model your first home purchase')).toBeNull()
  })

  it('renders toolbar, sort options and count in English', async () => {
    THREE()
    renderPage('en')
    expect(await screen.findByRole('searchbox', { name: 'Search scenarios by name' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Recently saved' })).toBeTruthy()
    expect(screen.getByText('3 scenarios')).toBeTruthy()
  })

  it('renders toolbar, sort options, count and no-match hint in Swedish', async () => {
    THREE()
    renderPage('sv')
    const search = await screen.findByRole('searchbox', { name: 'Sök scenarier efter namn' })
    expect(screen.getByRole('option', { name: 'Senast sparad' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Månadskostnad' })).toBeTruthy()
    expect(screen.getByText('3 scenarier')).toBeTruthy()
    expect(screen.getAllByText(/Sparat 1 jul/).length).toBe(3)
    await userEvent.type(search, 'zzz')
    expect(screen.getByText('Inga träffar')).toBeTruthy()
    expect(screen.getByText('Inga scenarier matchar “zzz”.')).toBeTruthy()
  })

  it('shows the saved date with English month names in English', async () => {
    THREE()
    renderPage('en')
    expect((await screen.findAllByText(/Saved 1 Jul/)).length).toBe(3)
  })
})

describe('ScenariosDashboard duplicate', () => {
  async function duplicate(lang: Lang, name: string) {
    useStore.setState({ hydrated: true, scenarios: [saved(name)] })
    renderPage(lang)
    const [actions, item] = lang === 'sv' ? ['Scenarioåtgärder', 'Duplicera'] : ['Scenario actions', 'Duplicate']
    await userEvent.click(await screen.findByRole('button', { name: actions }))
    await userEvent.click(await screen.findByRole('menuitem', { name: item }))
    return useStore.getState().scenarios.map((s) => s.name)
  }

  it.each([
    ['sv', 'Lägenheten', 'Lägenheten (kopia)'],
    ['en', 'Flat', 'Flat (copy)'],
    ['sv', '', 'Namnlöst (kopia)'],
    ['en', '', 'Untitled (copy)'],
  ] as const)('names a copy in %s from “%s”', async (lang, name, expected) => {
    expect(await duplicate(lang, name)).toContain(expected)
  })
})

// Plan 201 — the cards follow the scenario's own limits, and settings saved
// before 1 April 2026 are flagged but never changed without the user asking.
describe('ScenariosDashboard and the rules of 1 April 2026', () => {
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

  const card = async (name: string) => screen.findByRole('button', { name })
  const ltvOf = (el: HTMLElement) => el.querySelector('.row-stat-ltv .row-stat-val') as HTMLElement

  it.each([
    ['sv', 'Öppna Ny', 'LTV 70–90% — 2% amorteringskrav', 'Öppna Gammal', 'LTV > 85% — över bolånetaket på 85%'],
    ['en', 'Open Ny', 'LTV 70–90% — 2% amortisation requirement (amorteringskrav)', 'Open Gammal', 'LTV > 85% — over the 85% mortgage cap (bolånetak)'],
  ] as const)('colours 88 %% LTV by the scenario’s own cap (%s)', async (lang, newName, newTitle, oldName, oldTitle) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Ny', { inputs: LTV88 }), saved('Gammal', { inputs: LTV88, constants: OLD })] })
    renderPage(lang)
    const current = ltvOf(await card(newName))
    expect(current).toHaveTextContent('88%')
    expect(current).not.toHaveClass('tone-bad')
    expect(current).toHaveAttribute('title', newTitle)
    const old = ltvOf(await card(oldName))
    expect(old).toHaveClass('tone-bad')
    expect(old).toHaveAttribute('title', oldTitle)
  })

  // Exactly at a limit belongs to the lower band.
  it.each([
    [500_000, 'tone-warn'], // 90 % = the cap
    [499_999, 'tone-bad'],
    [1_500_000, 'tone-good'], // 70 %
  ])('a deposit of %i kr on 5 000 000 kr is %s', async (deposit, tone) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Gräns', { inputs: { ...LTV88, deposit } })] })
    renderPage('sv')
    expect(ltvOf(await card('Öppna Gräns'))).toHaveClass(tone)
  })

  it('states the good band as at most 1 %', async () => {
    useStore.setState({ hydrated: true, scenarios: [saved('Låg', { inputs: { ...LTV88, deposit: 2_000_000 } })] })
    renderPage('sv')
    expect(ltvOf(await card('Öppna Låg'))).toHaveAttribute('title', 'LTV ≤ 70% — högst 1% amorteringskrav')
  })

  it.each([['sv', 'Äldre regler'], ['en', 'Older rules']] as const)('marks only old-rules cards with a text chip (%s)', async (lang, chip) => {
    useStore.setState({ hydrated: true, scenarios: [saved('Ny'), saved('Gammal', { constants: OLD })] })
    renderPage(lang)
    const [newName, oldName] = lang === 'sv' ? ['Öppna Ny', 'Öppna Gammal'] : ['Open Ny', 'Open Gammal']
    expect(within(await card(oldName)).getByText(chip)).toBeInTheDocument()
    expect(within(await card(newName)).queryByText(chip)).toBeNull()
  })

  it('flags a scenario without its own settings when the global ones are old', async () => {
    useStore.setState({ hydrated: true, globalConstants: OLD, scenarios: [saved('Följer', { inputs: LTV88, constants: undefined })] })
    renderPage('sv')
    const row = await card('Öppna Följer')
    expect(within(row).getByText('Äldre regler')).toBeInTheDocument()
    expect(ltvOf(row)).toHaveClass('tone-bad')
  })

  it.each([
    ['with its own old settings', { draftConstants: OLD, globalConstants: DEFAULT_CONSTANTS }, true],
    ['following old global settings', { draftConstants: null, globalConstants: OLD }, true],
    ['with current settings', { draftConstants: DEFAULT_CONSTANTS, globalConstants: OLD }, false],
  ] as const)('applies the same rules to a draft %s', async (_label, state, old) => {
    useStore.setState({ hydrated: true, draftInputs: LTV88, ...state })
    renderPage('sv')
    const row = await card('Fortsätt på osparat utkast')
    expect(within(row).queryByText('Äldre regler') !== null).toBe(old)
    expect(ltvOf(row).classList.contains('tone-bad')).toBe(old)
  })

  it('updates the global settings from the settings dialog, after which the notice is gone', async () => {
    const custom = { ...OLD, lagfartPct: 2.5 }
    useStore.setState({ hydrated: true, globalConstants: custom, scenarios: [saved('Ny')] })
    renderPage('sv')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Standardinställningar för beräkning' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(within(dialog).getByRole('note')).getByRole('button', { name: 'Uppdatera till dagens regler' }))

    const expected = { ...DEFAULT_CONSTANTS, lagfartPct: 2.5 }
    expect(useStore.getState().globalConstants).toEqual(expected)
    expect(storage.saveGlobalConstants).toHaveBeenCalledWith(expected)
    expect(within(dialog).queryByRole('note')).toBeNull()
    // The dialog covers the page, so no undo is offered here.
    expect(screen.queryByText('Reglerna är uppdaterade')).toBeNull()
    expect(useStore.getState().scenarios[0].constants).toEqual(DEFAULT_CONSTANTS)
  })
})
