// @vitest-environment jsdom
// Plan 159 Stage 2 — Hushållsbudget in English and Swedish (language switch),
// default-label display, and that committing a translated default never
// rewrites the persisted value.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultState } from '../lib/hushallsbudget'
import * as budgetStore from '../lib/hushallsbudget-store'
import * as salaryStore from '../lib/salary-store'
import * as draftsStore from '../lib/salary-drafts-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import { LanguageProvider } from '../components/LanguageProvider'
import { SalaryItemColumn } from './hushallsbudget-salary'
import Hushallsbudget from './Hushallsbudget'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/mortgage-store', () => ({ loadMortgageSyncSnapshot: () => Promise.resolve(null) }))
vi.mock('../lib/salary-store')
vi.mock('../lib/salary-drafts-store')
vi.mock('../components/usePersonIdentity')
vi.mock('../components/charts/BudgetDonutChart', () => ({ default: () => null }))

const unbound: PersonIdentityView = {
  status: 'ready', identity: null, configured: false, people: [], myPerson: null,
  personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
}

function renderRoute(lang: 'sv' | 'en') {
  const router = createMemoryRouter([
    { path: '/hushallsbudget', element: <Hushallsbudget /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/hushallsbudget'] })
  return render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(usePersonIdentity).mockReturnValue(unbound)
  vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...defaultState(), people: ['Alex', 'Sam'] })
  vi.mocked(budgetStore.saveBudget).mockResolvedValue(undefined)
  vi.mocked(salaryStore.list).mockResolvedValue([])
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
})

describe('Hushållsbudget — English', () => {
  it('renders headings, sections, summary and the salary row in English', async () => {
    renderRoute('en')
    expect(await screen.findByRole('heading', { name: 'Household budget' })).toBeInTheDocument()
    expect(document.title).toBe('Household budget — Hemma·OS')
    expect(screen.getByText('The pot — pool & split')).toBeInTheDocument()
    expect(screen.getByText('Summary')).toBeInTheDocument()
    expect(screen.getByText('Savings & pension')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '+ Add category' })).toHaveLength(1)
    const row = (await screen.findByText(/^Salaries for /)).closest('.salary-link-row') as HTMLElement
    expect(within(row).getByText('Not submitted')).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: 'Open Salaries' })).toHaveAttribute('href', '/loner')
    // no Swedish UI copy leaks
    expect(screen.queryByText('Sammanfattning')).not.toBeInTheDocument()
    expect(screen.queryByText(/Öppna Löner|Ej inskickad/)).not.toBeInTheDocument()
  })

  it('shows system default categories and rows translated, user values verbatim', async () => {
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({
      ...defaultState(), people: ['Alex', 'Sam'],
      categories: [...defaultState().categories, { id: 'c-x', name: 'Boende (hyra)' }],
    })
    renderRoute('en')
    expect(await screen.findByText('Housing')).toBeInTheDocument()
    expect(screen.getByText('Boende (hyra)')).toBeInTheDocument()
    expect(screen.getAllByText('Salary').length).toBeGreaterThan(0)
    expect(screen.queryByText('Lön / Salary')).not.toBeInTheDocument()
  })

  it('does not persist a translated default when its name is committed unchanged', async () => {
    const user = userEvent.setup()
    renderRoute('en')
    await screen.findByText('Housing')
    vi.mocked(budgetStore.saveBudget).mockClear()
    const pen = screen.getByRole('button', { name: 'Rename Housing' })
    await user.click(pen)
    await user.keyboard('{Enter}')
    await new Promise((r) => setTimeout(r, 400))
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('translates the shared salary column when no copy is passed', () => {
    const props = { name: 'Alex', total: 0, items: [], onItemChange: vi.fn(), onRemoveItem: vi.fn(), onAddItem: vi.fn() }
    const { unmount } = render(<LanguageProvider initial="en"><SalaryItemColumn {...props} emailTag /></LanguageProvider>)
    expect(screen.getByText('Submitted via email')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Add income' })).toBeInTheDocument()
    unmount()
    render(<LanguageProvider initial="sv"><SalaryItemColumn {...props} emailTag /></LanguageProvider>)
    expect(screen.getByText('Inskickad via e-post')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Lägg till inkomst' })).toBeInTheDocument()
  })
})

describe('Hushållsbudget — Swedish', () => {
  it('renders the authored Swedish copy with no English leftovers and Swedish default labels', async () => {
    renderRoute('sv')
    expect(await screen.findByText('Potten — samla och dela')).toBeInTheDocument()
    expect(document.title).toBe('Hushållsbudget — Hemma·OS')
    expect(screen.getByText('Sammanfattning')).toBeInTheDocument()
    expect(screen.getByText('Sparande & pension')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Återställ' })).toBeInTheDocument()
    expect(screen.getAllByText('Lön').length).toBeGreaterThan(0)
    expect(screen.queryByText('Lön / Salary')).not.toBeInTheDocument()
    expect(screen.queryByText('Summary')).not.toBeInTheDocument()
    expect(screen.queryByText('Costs')).not.toBeInTheDocument()
  })
})
