// @vitest-environment jsdom
// Plan 159 Stage 3 — Löner renders single-language in English and Swedish.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSubmission, defaultState } from '../lib/hushallsbudget'
import type { SalarySubmission } from '../lib/hushallsbudget'
import * as budgetStore from '../lib/hushallsbudget-store'
import * as salaryStore from '../lib/salary-store'
import * as draftsStore from '../lib/salary-drafts-store'
import * as emailStore from '../lib/salary-email-store'
import * as settingsStore from '../lib/salary-reminder-settings-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import Loner from './Loner'
import { currentMonth } from './loner-labels'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/salary-store')
vi.mock('../lib/salary-drafts-store', async (importActual) => {
  const actual = await importActual<typeof import('../lib/salary-drafts-store')>()
  return { ...actual, listDrafts: vi.fn(), saveHalf: vi.fn(), discardDrafts: vi.fn() }
})
vi.mock('../lib/salary-reminder-settings-store')
vi.mock('../lib/salary-email-store')
vi.mock('../components/usePersonIdentity')

const THIS_MONTH = currentMonth()
const PA = { id: 'p-a', slot: 'a' as const, display_name: 'Alex', assigned_email: 'alex@example.com' }
const PB = { id: 'p-b', slot: 'b' as const, display_name: 'Sam', assigned_email: 'sam@example.com' }
const identity: PersonIdentityView = {
  status: 'ready',
  identity: { householdId: 'h1', myPersonId: PA.id, myProfileName: null, people: [PA, PB] },
  configured: true, people: [PA, PB], myPerson: PA,
  personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
}

function baseRow(): SalarySubmission {
  return {
    ...buildSubmission({
      month: THIS_MONTH,
      incomesA: [{ label: 'Lön', amount: 38450 }, { label: 'Barnbidrag', amount: 1250 }],
      incomesB: [{ label: 'Lön', amount: 31200 }],
      personAName: 'Alex', personBName: 'Sam',
    }),
    id: 'sub-1', created_at: '2026-09-01T10:00:00.000Z', updated_at: '2026-09-01T10:00:00.000Z',
  }
}

function renderRoute(lang: Lang) {
  const router = createMemoryRouter([
    { path: '/loner', element: <Loner /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/loner'] })
  return render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...defaultState(), people: ['Alex', 'Sam'] })
  vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
  vi.mocked(usePersonIdentity).mockReturnValue(identity)
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
  vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({ settings: { enabled: true, send_day: 25, notify_partner: true, email_results: true }, unknown: false })
  vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(new Map())
})

describe('Löner language', () => {
  it('reads as English: payer first in the transfer, no Swedish left on the page', async () => {
    renderRoute('en')
    expect(await screen.findByText(/Alex pays Sam 4.250 kr/, { selector: '.pot-transfer-text' })).toBeInTheDocument()
    expect(screen.getAllByText('Complete', { selector: '.ln-chip' }).length).toBeGreaterThan(0)
    expect(screen.getByText('Monthly salary reminder')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import…' })).toBeInTheDocument()
    expect(screen.getByLabelText('Import JSON file', { selector: 'input' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Reminder' })).toBeInTheDocument()
    expect(document.title).toBe('Salaries — Hemma·OS')
    const text = document.body.textContent ?? ''
    for (const swedish of ['betalar', 'Inskickad', 'Redigera', 'Månad', 'Klar', 'hittills', 'påminnelse']) {
      expect(text).not.toContain(swedish)
    }
  })

  it('opens the editor in English with the possessive and the even/pays preview', async () => {
    renderRoute('en')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Edit Sam’s salary' }))
    const dialog = within(document.querySelector('dialog.hb-modal') as HTMLElement)
    expect(await dialog.findByText('Edit Sam’s salary', { selector: '.modal-title' })).toBeInTheDocument()
    expect(dialog.getByLabelText('Month')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Close' })).toBeInTheDocument()
    expect(dialog.getByText(/^With this, /, { selector: '.salary-preview' })).toHaveTextContent(/With this, Alex Sam .* · each gets/)
  })

  it('keeps Swedish byte-identical in sv', async () => {
    renderRoute('sv')
    expect(await screen.findByText(/Alex betalar Sam 4.250 kr/, { selector: '.pot-transfer-text' })).toBeInTheDocument()
    expect(screen.getByText('Månatlig lönepåminnelse')).toBeInTheDocument()
    expect(document.title).toBe('Löner — Hemma·OS')
  })
})
