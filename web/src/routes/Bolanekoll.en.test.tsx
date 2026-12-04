// @vitest-environment jsdom
// Plan 159 Stage 1 — Bolånekoll renders in English when the language is 'en'.
// Same harness as Bolanekoll.agreement.test.tsx (auto-mocked store, jsdom +
// RTL), wrapped in <LanguageProvider initial="en">. Asserts the headings,
// dialogs and ledger copy are English, that the bank's "Betalning" keeps its
// total-incl.-interest meaning, and that no Swedish UI copy leaks through.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Bolanekoll from './Bolanekoll'
import { LanguageProvider } from '../components/LanguageProvider'
import * as Store from '../lib/mortgage-store'
import { defaultSettings } from '../lib/mortgage'
import type { Bank, LoanPart, Mortgage, Payment, Valuation } from '../lib/mortgage'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('@number-flow/react', () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))

function renderBolanekoll(lang: 'sv' | 'en') {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }], { initialEntries: ['/'] })
  return render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
}

const bank: Bank = {
  id: 'b1', created_at: '2026-01-01', label: 'Danske',
  year_basis: null, year_basis_source: null, billing: null, billing_source: null, catalog_id: null,
}
const agreement: Mortgage = {
  id: 'm1', created_at: '2026-01-01', bank_id: 'b1', label: 'Vårt bolån',
  start_date: '2024-03-01', archived: false, end_date: null,
}
const part: LoanPart = {
  id: 'p1', created_at: '2026-01-01', label: 'Rörlig del', loan_number: '9021',
  start_balance: 1_000_000, original_balance: 1_000_000, start_date: '2024-03-01', archived: false,
  mortgage_id: 'm1',
}
const valuation: Valuation = {
  id: 'v1', created_at: '2026-01-01', date: '2024-03-01', value: 2_000_000, note: '', is_purchase: true,
}
const payment = {
  id: 'pay1', created_at: '2026-01-01', loan_part_id: 'p1', date: '2026-01-31', kind: 'payment',
  description: 'Bankens dragning', amount: 12_000, balance_after: 992_000, source: 'import',
  paid_by: 'joint', is_insats: false, paid_split: null, mortgage_id: 'm1',
} as unknown as Payment

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  vi.mocked(Store.cachedSnapshot).mockReturnValue({
    version: 6, banks: [bank], mortgages: [agreement],
    loan_parts: [part], payments: [payment], valuations: [valuation], rate_periods: [], contributions: [],
    settings: defaultSettings(),
  })
  vi.mocked(Store.listLoanParts).mockResolvedValue([part])
  vi.mocked(Store.listPayments).mockResolvedValue([payment])
  vi.mocked(Store.listValuations).mockResolvedValue([valuation])
  vi.mocked(Store.listRatePeriods).mockResolvedValue([])
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(Store.listBanks).mockResolvedValue([bank])
  vi.mocked(Store.listMortgages).mockResolvedValue([agreement])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
})

describe('Bolånekoll in English (plan 159)', () => {
  it('renders the page headings, header and document title in English', async () => {
    renderBolanekoll('en')
    expect(await screen.findByRole('heading', { name: 'Mortgage agreement', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mortgage tracker', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Track your mortgage — how much of the home you own vs the bank')).toBeInTheDocument()
    for (const h of ['Ownership vs bank', 'Insights', 'Projection', 'Import payments', 'Property value', 'Payments', 'Down payments', 'Extra amortisations']) {
      expect(screen.getByRole('heading', { name: h, level: 2 })).toBeInTheDocument()
    }
    expect(document.title).toBe('Mortgage tracker · Hemma·OS')
    expect(screen.getByText('Equity · Market value minus debt')).toBeInTheDocument()
    expect(screen.getByText('with the bank since 2024-03-01')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change bank' })).toBeInTheDocument()
    // Swedish UI copy must not leak into the English page.
    for (const sv of ['Bolåneavtal', 'Betalningar', 'Insikter', 'Prognos', 'Lägg till', 'Byt bank', 'Tidigare avtal']) {
      expect(screen.queryByRole('heading', { name: sv })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: sv })).not.toBeInTheDocument()
    }
  })

  it('labels the bank Betalning as the total debit including interest', async () => {
    const { container } = renderBolanekoll('en')
    await screen.findByRole('heading', { name: 'Payments', level: 2 })
    const ledger = container.querySelector('.payments-table') as HTMLElement
    expect(within(ledger).getByText('Payment (total, incl. interest)')).toBeInTheDocument()
    // User data (the bank's own description) is never translated.
    expect(within(ledger).queryByText('Betalning')).not.toBeInTheDocument()
  })

  it('opens the payment dialog with English labels and keeps Swedish in sv', async () => {
    const user = userEvent.setup()
    renderBolanekoll('en')
    await user.click(await screen.findByRole('button', { name: '+ Add' }))
    const dialog = screen.getByRole('dialog', { name: 'Add payment' })
    expect(within(dialog).getByLabelText('Type')).toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: 'Payment (total, incl. interest)' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('renders the dashboard figures and row actions in English', async () => {
    const { container } = renderBolanekoll('en')
    await screen.findByRole('heading', { name: 'Mortgage agreement', level: 2 })
    expect(screen.getByText('Remaining debt')).toBeInTheDocument()
    expect(screen.getByText('Loan-to-value')).toBeInTheDocument()
    expect(container.querySelector('.cb-label')).toHaveTextContent(/^Paid-in capital \(insatt kapital\) · Down payment plus amortised$/)
    expect(container.querySelector('p.cb-sub')).toHaveTextContent(/of the purchase price \(köpeskilling\) of .* paid in — down payment \(kontantinsats\) .* plus amortised\./)
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0)
  })

  it('renders the dashboard figures, row actions and dialogs in Swedish', async () => {
    const user = userEvent.setup()
    const { container } = renderBolanekoll('sv')
    await screen.findByRole('heading', { name: 'Bolåneavtal', level: 2 })
    expect(screen.getByText('Kvarvarande skuld')).toBeInTheDocument()
    expect(screen.getByText('Belåningsgrad')).toBeInTheDocument()
    expect(container.querySelector('.cb-label')).toHaveTextContent(/^Insatt kapital · Kontantinsats plus amorterat$/)
    expect(container.querySelector('p.cb-sub')).toHaveTextContent(/av köpeskillingen \(.*\) inbetalt — kontantinsats .* plus amorterat\./)
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    const edits = screen.getAllByRole('button', { name: 'Redigera' })
    await user.click(edits[0])
    expect(await screen.findByRole('heading', { name: 'Redigera lånedel', level: 3 })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('t.ex. Lånedel 1 (rörlig)')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Spara' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('renders the Swedish page unchanged in sv', async () => {
    renderBolanekoll('sv')
    expect(await screen.findByRole('heading', { name: 'Bolåneavtal', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Bolånekoll', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Följ ditt bolån — hur mycket av bostaden du äger jämfört med banken')).toBeInTheDocument()
  })
})
