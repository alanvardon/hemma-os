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
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

const unbound: PersonIdentityView = {
  status: 'ready', identity: null, configured: false, people: [], myPerson: null,
  personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
}

function renderRoute(lang: 'sv' | 'en', view = '') {
  const router = createMemoryRouter([
    { path: '/hushallsbudget', element: <Hushallsbudget /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/hushallsbudget' + view] })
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
  it('has its views, its streams and its explanations in English', async () => {
    renderRoute('en')
    expect(await screen.findByRole('heading', { name: 'Left each month, after everything' })).toBeInTheDocument()
    expect(document.title).toBe('Household budget — Hemma·OS')
    const tabs = within(screen.getAllByRole('navigation')[0])
    for (const name of ['Overview', 'Income', 'Costs', 'Savings']) expect(tabs.getByText(name)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Housing: 16.600.kr\. Show and change$/ })).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: 'Left to spend' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Översikt|Kvar|Sparande|Boende/)
  })

  it('shows how far the salaries have come, and links to them', async () => {
    renderRoute('en', '?view=income')
    const row = (await screen.findByText(/^Salaries for /)).closest('a')!
    expect(row).toHaveAttribute('href', '/loner')
    expect(within(row).getByText('Not submitted')).toBeInTheDocument()
    expect(within(row).getByText('Open Salaries')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Öppna Löner|Ej inskickad/)
  })

  it('shows system default categories and rows translated, user values verbatim', async () => {
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({
      ...defaultState(), people: ['Alex', 'Sam'],
      categories: [...defaultState().categories, { id: 'c-x', name: 'Boende (hyra)' }],
    })
    renderRoute('en', '?view=costs')
    expect(await screen.findByRole('button', { name: /^Housing / })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Boende \(hyra\) / })).toBeInTheDocument()
    expect(screen.getByDisplayValue('Electricity')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('El / Electricity')).not.toBeInTheDocument()
  })

  it('does not persist a translated default when its name is committed unchanged', async () => {
    const user = userEvent.setup()
    renderRoute('en', '?view=costs')
    await user.click(await screen.findByRole('button', { name: 'More for Housing' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    expect(await screen.findByRole('textbox', { name: 'The group’s name' })).toHaveValue('Housing')
    await user.keyboard('{Enter}')
    // The same for a line: written over with what it already said.
    const line = screen.getByDisplayValue('Electricity')
    await user.type(line, '!{Backspace}')
    await user.tab()
    await new Promise((r) => setTimeout(r, 400))
    for (const [saved] of vi.mocked(budgetStore.saveBudget).mock.calls) {
      expect(saved.categories[0].name).toBe('Boende')
      expect(saved.costs.find((row) => row.id === 'r4')!.label).toBe('El / Electricity')
    }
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
    renderRoute('sv', '?view=income')
    expect(await screen.findByRole('heading', { name: 'Tillsammans, varje månad' })).toBeInTheDocument()
    expect(document.title).toBe('Hushållsbudget — Hemma·OS')
    expect(screen.getAllByDisplayValue('Lön')).toHaveLength(2)
    expect(screen.queryByDisplayValue('Lön / Salary')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Overview|Income|Costs|Savings/)
  })
})
