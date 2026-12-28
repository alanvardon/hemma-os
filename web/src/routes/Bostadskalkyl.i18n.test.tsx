// @vitest-environment jsdom
// Plan 158 — one home, and the draft, in both languages.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { useStore } from '../store/useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS } from '../lib/calc'
import * as MortgageStore from '../lib/mortgage-store'
import * as BudgetStore from '../lib/hushallsbudget-store'
import * as storage from '../lib/storage'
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
    savePending: false,
    driftItems: [],
    savingsItems: [],
    driftYearly: false,
  })
}

const renderRoute = (path: string, lang: Lang) =>
  render(<LanguageProvider initial={lang}><RouterProvider router={purchaseRouter(path)} /></LanguageProvider>)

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

const main = () => document.querySelector('main')!

describe('the draft and a home', () => {
  it.each([
    ['sv', { draft: 'Ny bostad', unsaved: 'Inte sparad än. Finns bara på den här enheten.', month: 'Att betala varje månad, efter ränteavdraget', cash: /Kvar när ni har flyttat|Så mycket saknas/, tab: 'Vid köpet', title: 'Bostadskalkyl — Hemma·OS' }],
    ['en', { draft: 'New home', unsaved: 'Not saved yet. Only on this device.', month: 'To pay each month, after the interest deduction', cash: /Left over when you have moved|You are short of/, tab: 'Up front', title: 'Home purchase calculator — Hemma·OS' }],
  ] as const)('the draft in %s', async (lang, t) => {
    renderRoute('/bostadskalkyl/new', lang)
    expect(await screen.findByRole('heading', { name: t.draft })).toBeTruthy()
    expect(screen.getByText(t.unsaved)).toBeTruthy()
    expect(screen.getByRole('heading', { name: t.month })).toBeTruthy()
    await userEvent.click(screen.getByRole('link', { name: t.tab }))
    expect(await screen.findByRole('heading', { name: t.cash })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe(t.title))
  })

  it.each([
    ['sv', 'Bostadens namn', 'Sparat', 'Mer', 'Gör en kopia'],
    ['en', 'Name of the home', 'Saved', 'More', 'Make a copy'],
  ] as const)('a saved home in %s', async (lang, name, saved_, more, copy) => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([saved('Villa')])
    renderRoute('/bostadskalkyl/Villa', lang)
    expect(await screen.findByLabelText(name)).toHaveValue('Villa')
    expect(within(main()).getByText(saved_)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: more }))
    expect(await screen.findByRole('menuitem', { name: copy })).toBeTruthy()
  })

  it('says whose settings are open', async () => {
    renderRoute('/bostadskalkyl/new', 'sv')
    await choose('Mer', 'Beräkningsinställningar')
    expect(within(await screen.findByRole('dialog', { name: 'Beräkningsinställningar' })).getByText('Gäller utkastet')).toBeTruthy()
  })
})

describe('the names of homes', () => {
  it.each([
    ['sv', 'Mer', 'Gör en kopia', 'Villa (kopia)'],
    ['en', 'More', 'Make a copy', 'Villa (copy)'],
  ] as const)('a copy is named in %s, has its own settings, and is opened', async (lang, more, copy, expected) => {
    const constants = { ...DEFAULT_CONSTANTS, lagfartPct: 3 }
    vi.mocked(storage.loadScenarios).mockResolvedValue([saved('Villa', { constants })])
    renderRoute('/bostadskalkyl/Villa', lang)
    await screen.findByDisplayValue('Villa')
    await choose(more, copy)
    expect(await screen.findByDisplayValue(expected)).toBeTruthy()
    expect(useStore.getState().scenarios.map((s) => s.name)).toEqual(['Villa', expected])
    expect(useStore.getState().activeScenarioId).not.toBe('Villa')
    expect(useStore.getState().constants.lagfartPct).toBe(3)
  })

  it.each([['sv', 'Namnlöst'], ['en', 'Untitled']] as const)('saving without a name uses the %s wording', async (lang, expected) => {
    vi.mocked(storage.loadScenarios).mockResolvedValue([])
    renderRoute('/bostadskalkyl/new', lang)
    await userEvent.click(await screen.findByRole('button', { name: lang === 'sv' ? 'Spara bostaden' : 'Save the home' }))
    await userEvent.type(await screen.findByRole('textbox', { name: lang === 'sv' ? 'Namn' : 'Name' }), '  {Enter}')
    await waitFor(() => expect(useStore.getState().scenarios.map((s) => s.name)).toEqual([expected]))
  })
})
