// @vitest-environment jsdom
// Plan 127 §4 — rate periods that have not started yet, listed under their part
// in Loan & rates.
// Dates are built relative to `today` (via addDaysISO/todayISO), never
// hard-coded, so the suite doesn't rot as the wall clock moves — the same
// discipline Stage 3's Bolanekoll.rateperiod.test.tsx uses, and it matters
// even more here since the whole feature is date-relative.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import Bolanekoll from './Bolanekoll'
import { ConfirmProvider } from '../components/useConfirm'
import * as Store from '../lib/mortgage-store'
import { defaultSettings, addDaysISO, todayISO } from '../lib/mortgage'
import { openView } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('@number-flow/react', () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))
vi.mock('../components/usePersonIdentity', () => ({ usePersonIdentity: vi.fn() }))
import { usePersonIdentity, type PersonIdentityView } from '../components/usePersonIdentity'

function identityView(): PersonIdentityView {
  return {
    status: 'ready', identity: null, configured: false, people: [],
    myPerson: null, personFor: () => null, isMe: () => false,
    myToolSlot: () => null,
    refresh: async () => {},
  }
}

function renderBolanekoll() {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }], {
    initialEntries: ['/'],
  })
  return render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
}

function setupCommon() {
  vi.clearAllMocks()
  vi.mocked(usePersonIdentity).mockReturnValue(identityView())
  vi.stubGlobal('ResizeObserver', class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.listValuations).mockResolvedValue([])
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(Store.listBanks).mockResolvedValue([])
  vi.mocked(Store.listMortgages).mockResolvedValue([])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
}

const today = todayISO()
function d(n: number): string {
  const iso = addDaysISO(today, n)
  if (iso == null) throw new Error('addDaysISO failed in test fixture')
  return iso
}

const part1 = {
  id: 'p1', created_at: '2026-01-01', label: 'Lånedel 1', loan_number: '',
  start_balance: 1_000_000, start_date: '2020-01-01', archived: false,
}
const part2 = {
  id: 'p2', created_at: '2026-01-01', label: 'Lånedel 2', loan_number: '',
  start_balance: 500_000, start_date: '2020-01-01', archived: false,
}

// p1: a current period, then TWO future periods on two different start
// dates — deliberately on the SAME part, so groups.length (2) and
// uniquePartCount (1) diverge, proving the chip shows the unique-part count
// and not the row/group count.
const p1Current = {
  id: 'rp1-current', created_at: '2026-01-01', loan_part_id: 'p1',
  start_date: d(-60), end_date: d(9), rate: 3.93, rate_type: 'rörlig' as const,
}
const p1Next1 = {
  id: 'rp1-next1', created_at: '2026-01-01', loan_part_id: 'p1',
  start_date: d(10), end_date: d(39), rate: 4.29, rate_type: 'rörlig' as const,
}
const p1Next2 = {
  id: 'rp1-next2', created_at: '2026-01-01', loan_part_id: 'p1',
  start_date: d(40), end_date: null, rate: 4.61, rate_type: 'bunden' as const,
}
// p2: only a current, open-ended period — nothing upcoming on this part.
const p2Current = {
  id: 'rp2-current', created_at: '2026-01-01', loan_part_id: 'p2',
  start_date: d(-90), end_date: null, rate: 3.5, rate_type: 'rörlig' as const,
}

const upcomingFixtureParts = [part1, part2]
const upcomingFixturePeriods = [p1Current, p1Next1, p1Next2, p2Current]

function mockSnapshot(parts: typeof upcomingFixtureParts, periods: typeof upcomingFixturePeriods) {
  vi.mocked(Store.cachedSnapshot).mockReturnValue({
    version: 1, banks: [], mortgages: [],
    loan_parts: parts, payments: [], valuations: [], rate_periods: periods, contributions: [],
    settings: defaultSettings(),
  })
  vi.mocked(Store.listLoanParts).mockResolvedValue(parts)
  vi.mocked(Store.listRatePeriods).mockResolvedValue(periods)
}

describe('Bolanekoll — coming rate periods (plan 127 §4)', () => {
  beforeEach(() => {
    setupCommon()
    mockSnapshot(upcomingFixtureParts, upcomingFixturePeriods)
    return installNativeDialog()
  })
  const upcoming = () => [...document.querySelectorAll<HTMLElement>('.lt-upcoming')]

  it('are listed under the part they belong to, the earliest first with its countdown', async () => {
    renderBolanekoll()
    await openView('loan')
    // Earliest upcoming start is d(10) → "om 10 dagar".
    expect(upcoming()[0]).toHaveTextContent('om 10 dagar')
    expect(upcoming()[0]).toHaveTextContent('4,29 %')
    expect(upcoming()[1]).toHaveTextContent('4,61 %')
    // Both belong to part1 alone.
    expect(upcoming().map((row) => row.closest<HTMLElement>('.lt')!.dataset.part)).toEqual(['p1', 'p1'])
    expect(upcoming()[0].closest('.lt')).toHaveTextContent('Lånedel 1')
  })

  it('carry no balance or share values', async () => {
    renderBolanekoll()
    await openView('loan')
    expect(upcoming()).toHaveLength(2)
    for (const row of upcoming()) {
      expect(row).not.toHaveTextContent(/kr\b/)
      expect(row).not.toHaveTextContent(/Balance/i)
      expect(row).not.toHaveTextContent(/Share/i)
    }
  })

  it('open the standalone PeriodDialog in edit mode with that period', async () => {
    const user = userEvent.setup()
    renderBolanekoll()
    await openView('loan')
    await user.click(screen.getByRole('button', { name: /4,61 %/ }))

    const dialog = (await screen.findByRole('heading', { name: 'Redigera ränteperiod', level: 3 })).closest('dialog')!
    expect(dialog.open).toBe(true)
    expect(within(dialog).getByLabelText('Räntesats %')).toHaveValue('4.61')
    // Exactly one dialog is open — never stacked.
    expect(document.querySelectorAll('dialog[open]').length).toBe(1)
  })
})

describe('Bolanekoll — no coming rate period (plan 127 §4)', () => {
  beforeEach(() => installNativeDialog())
  it('lists nothing at all when nothing is upcoming', async () => {
    setupCommon()
    mockSnapshot([part1], [p1Current])
    renderBolanekoll()
    await openView('loan')
    await screen.findByRole('region', { name: /Bolåneavtal/ })
    expect(document.querySelector('.lt')).toBeInTheDocument()
    expect(document.querySelector('.lt-upcoming')).toBeNull()
  })
})
