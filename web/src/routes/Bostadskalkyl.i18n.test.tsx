// @vitest-environment jsdom
// Plan 158 — Bostadskalkyl renders in both languages. English is the route's original
// copy; Swedish reuses the shared components' financial wording.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Bostadskalkyl from './Bostadskalkyl'
import { LanguageProvider } from '../components/LanguageProvider'
import { useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS } from '../lib/calc'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import * as storage from '../lib/storage'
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
    savePending: false,
    driftItems: [],
    savingsItems: [],
    driftYearly: false,
  })
}

function renderRoute(path: string, lang: Lang) {
  const router = createMemoryRouter(
    [{ path: '/bostadskalkyl/:id', element: <Bostadskalkyl /> }, { path: '/bostadskalkyl/new', element: <Bostadskalkyl /> }, { path: '/bostadskalkyl', element: <div /> }],
    { initialEntries: [path] },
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

describe('Bostadskalkyl route copy', () => {
  it('renders the draft header, mobile bar and title in English', async () => {
    renderRoute('/bostadskalkyl/new', 'en')
    expect(await screen.findByRole('heading', { name: 'New scenario' })).toBeTruthy()
    expect(screen.getByText('Unsaved draft — save it to keep it')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Calculation settings' })).toBeTruthy()
    expect(screen.getByText('Surplus / shortfall')).toBeTruthy()
    expect(screen.getByText('Monthly')).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Home purchase calculator — Hemma·OS'))
  })

  it('renders the draft header, mobile bar and title in Swedish', async () => {
    renderRoute('/bostadskalkyl/new', 'sv')
    expect(await screen.findByRole('heading', { name: 'Nytt scenario' })).toBeTruthy()
    expect(screen.getByText('Osparat utkast — spara det för att behålla det')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Beräkningsinställningar' })).toBeTruthy()
    // Same wording as SummaryColumn's cash figure.
    expect(screen.getAllByText('Kontantöverskott / underskott').length).toBeGreaterThan(0)
    expect(screen.queryByText('Surplus / shortfall')).toBeNull()
    expect(screen.getByRole('button', { name: 'Växla mörkt läge' })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Bostadskalkyl — Hemma·OS'))
  })

  it('renders a bound scenario header in Swedish and English', async () => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([saved('Villa')])
    const sv = renderRoute('/bostadskalkyl/Villa', 'sv')
    expect(await screen.findByLabelText('Scenarionamn')).toBeTruthy()
    expect(screen.getByText('✓ Alla ändringar sparade')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Duplicera' })).toBeTruthy()
    sv.unmount()
    renderRoute('/bostadskalkyl/Villa', 'en')
    expect(await screen.findByLabelText('Scenario name')).toBeTruthy()
    expect(screen.getByText('✓ All changes saved')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeTruthy()
  })

  it('opens the settings dialog with a Swedish title and subtitle', async () => {
    renderRoute('/bostadskalkyl/new', 'sv')
    await userEvent.click(await screen.findByRole('button', { name: 'Beräkningsinställningar' }))
    expect(await screen.findByText('Gäller detta utkast')).toBeTruthy()
  })
})

describe('Bostadskalkyl scenario names', () => {
  it.each([
    ['sv', 'Duplicera', 'Villa (kopia)'],
    ['en', 'Duplicate', 'Villa (copy)'],
  ] as const)('the header button opens a copy named in %s, with its own settings', async (lang, button, expected) => {
    const constants = { ...DEFAULT_CONSTANTS, lagfartPct: 3 }
    vi.mocked(storage.loadScenarios).mockResolvedValue([saved('Villa', { constants })])
    renderRoute('/bostadskalkyl/Villa', lang)
    await userEvent.click(await screen.findByRole('button', { name: button }))
    expect(await screen.findByDisplayValue(expected)).toBeTruthy()
    expect(useStore.getState().scenarios.map((s) => s.name)).toEqual(['Villa', expected])
    expect(useStore.getState().activeScenarioId).not.toBe('Villa')
    expect(useStore.getState().constants.lagfartPct).toBe(3)
  })

  it.each([['sv', 'Namnlöst'], ['en', 'Untitled']] as const)('saving without a name uses the %s wording', async (lang, expected) => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([])
    renderRoute('/bostadskalkyl/new', lang)
    await userEvent.click(await screen.findByRole('button', { name: lang === 'sv' ? /^Spara/ : /^Save/ }))
    await userEvent.type(await screen.findByRole('textbox', { name: lang === 'sv' ? 'Scenarionamn' : 'Scenario name' }), '  {Enter}')
    await waitFor(() => expect(useStore.getState().scenarios.map((s) => s.name)).toEqual([expected]))
  })
})
