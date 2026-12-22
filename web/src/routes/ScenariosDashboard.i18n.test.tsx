// @vitest-environment jsdom
// Plan 158 — ScenariosDashboard renders in both languages. English is the route's original
// copy; Swedish reuses the shared components' financial wording.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import ScenariosDashboard from './ScenariosDashboard'
import { LanguageProvider } from '../components/LanguageProvider'
import { useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS } from '../lib/calc'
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
