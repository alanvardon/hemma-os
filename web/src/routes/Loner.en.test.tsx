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
import * as transferStore from '../lib/salary-transfer-store'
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
// Keep the real typed error (the route matches it with instanceof); mock the I/O.
vi.mock('../lib/salary-transfer-store', async (importActual) => {
  const actual = await importActual<typeof import('../lib/salary-transfer-store')>()
  return { ...actual, list: vi.fn(), confirm: vi.fn(), undo: vi.fn(), resendEmail: vi.fn() }
})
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
  vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({ settings: { enabled: true, send_day: 25, notify_partner: true, email_results: true, request_transfer_confirm: true }, unknown: false })
  vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(new Map())
  vi.mocked(transferStore.list).mockResolvedValue(new Map())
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

describe('Löner transfer confirmation language (plan 172)', () => {
  const requested = {
    submission_id: 'sub-1', requested_at: '2026-11-25T08:00:00Z', confirmed_at: null,
    confirmed_from: null, confirmed_amount: null, confirmed_via: null,
  }

  it('reads as English with no Swedish left (awaiting, marker, count, toggle)', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(new Map([['sub-1', requested]]))
    renderRoute('en')
    expect(await screen.findByText('Waiting for the transfer')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark as transferred' })).toBeInTheDocument()
    expect(screen.getByText('waiting')).toBeInTheDocument()
    expect(screen.getByText('1 month is waiting for a confirmed transfer')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Ask for a confirmed transfer' })).toBeInTheDocument()
    const text = document.body.textContent ?? ''
    for (const swedish of ['överför', 'Överför', 'väntar', 'Väntar', 'Bekräfta', 'bekräfta']) {
      expect(text).not.toContain(swedish)
    }
  })

  it('confirmed reads "Transferred · confirmed"', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(new Map([['sub-1', {
      ...requested, confirmed_at: '2026-11-27T09:00:00.000Z', confirmed_from: 'a' as const, confirmed_amount: 4250, confirmed_via: 'email' as const,
    }]]))
    renderRoute('en')
    expect(await screen.findByText('✓ Transferred · confirmed 27 Nov')).toBeInTheDocument()
  })
})
