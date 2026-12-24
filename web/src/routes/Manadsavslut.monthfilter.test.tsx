// @vitest-environment jsdom
// Month filter in the import triage: only the visible month is summarised and
// written; hidden bank rows are neither imported nor dismissed.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import * as Bank from '../lib/bank-feed-store'
import Manadsavslut from './Manadsavslut'

vi.mock('../lib/manadsavslut-store')
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(),
    markInbox: vi.fn(), listDismissedInbox: vi.fn(async () => []), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
const ME = 'user-me'
const cloudResult = (rows: Item[] = []): Store.MonthEndItemReadResult => ({
  rows, source: 'cloud', degraded: false, rejectedRowCount: 0, diagnostics: [], allCloudRowsRejected: false,
})
const account: Bank.BankAccount = {
  id: 'acc1', user_id: ME, household_id: 'h', display_name: 'Kort 1', masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a',
  synced_through: null, last_sync_at: null, last_sync_error: null, aspsp_name: null, aspsp_country: null, consent_valid_until: null,
}
const inboxRow = (id: string, description: string, charge: number, date: string): Bank.InboxRow =>
  ({ id, account_id: 'acc1', date_purchased: date, description, charge, frontedBy: 'a', accountName: 'Kort' })

function renderRoute() {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut'] })
  return render(<RouterProvider router={router} />)
}
const triageTable = () => document.querySelector('table.triage-table') as HTMLTableElement | null
const descriptions = () =>
  Array.from(triageTable()!.querySelectorAll('tbody td.col-desc')).map(td => td.firstChild?.textContent ?? '')
const checkedLabel = (row: HTMLElement) => row.querySelector('[aria-checked="true"]')?.textContent

beforeEach(() => {
  vi.clearAllMocks()
  // "Today" is 3 December 2026 (Stockholm); only Date is faked so timers keep running.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-03T10:00:00+01:00'))
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult())
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x, i) => ({ ...x, id: 'i' + i, created_at: '' }) as Item))
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([account])
  vi.mocked(Bank.syncBanks).mockResolvedValue([{ id: 'acc1', inserted: 3, pending: 0, skipped: 0 }])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('o1', 'Oktober Hyra', 100, '2026-10-20'),
    inboxRow('n1', 'ICA Maxi', 249, '2026-11-28'),
    inboxRow('n2', 'Coop', 80, '2026-11-02'),
  ])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

const newUser = () => userEvent.setup()

async function fetchNew() {
  await newUser().click(await screen.findByRole('button', { name: 'Hämta nya transaktioner' }))
  await waitFor(() => expect(triageTable()).not.toBeNull())
}

describe('bank triage month filter', () => {
  it('defaults to the previous month, hides other months with a note, and leaves hidden rows untouched on confirm', async () => {
    renderRoute()
    await fetchNew()
    const select = screen.getByLabelText('Månad') as HTMLSelectElement
    expect(select.value).toBe('2026-11')
    expect(Array.from(select.options).map(o => o.textContent)).toEqual(['Alla månader', 'november 2026', 'oktober 2026'])
    expect(descriptions()).toEqual(['ICA Maxi', 'Coop'])
    expect(screen.getByText('1 transaktion i andra månader visas inte — den ligger kvar till nästa gång')).toBeInTheDocument()
    expect(screen.getByText(/^2 poster att lägga till/)).toBeInTheDocument()

    await newUser().click(screen.getByRole('button', { name: 'Lägg till 2 poster' }))
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['n1', 'n2'], 'imported'))
    expect(vi.mocked(Store.addItems).mock.calls[0][0].map(d => d.source)).toEqual(['bank:n1', 'bank:n2'])
    // The October row is neither imported nor dismissed.
    expect(vi.mocked(Bank.markInbox).mock.calls.flatMap(c => c[0])).not.toContain('o1')
  })

  it('shows every row under "Alla månader" and keeps chosen classifications across switches', async () => {
    renderRoute()
    await fetchNew()
    const user = newUser()
    await user.click(within(within(triageTable()!).getAllByRole('row')[1]).getByRole('radio', { name: 'Hoppa över' }))
    await user.selectOptions(screen.getByLabelText('Månad'), 'all')
    expect(descriptions()).toEqual(['Oktober Hyra', 'ICA Maxi', 'Coop'])
    expect(screen.queryByText(/i andra månader visas inte/)).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Månad'), '2026-10')
    expect(descriptions()).toEqual(['Oktober Hyra'])
    await user.selectOptions(screen.getByLabelText('Månad'), '2026-11')
    expect(checkedLabel(within(triageTable()!).getAllByRole('row')[1])).toBe('Hoppa över')
  })

  it('"Default treatment" only changes visible rows', async () => {
    renderRoute()
    await fetchNew()
    const user = newUser()
    await user.click(screen.getByRole('radio', { name: 'Uteslut' }))
    await user.selectOptions(screen.getByLabelText('Månad'), 'all')
    const rows = within(triageTable()!).getAllByRole('row').slice(1)
    expect(checkedLabel(rows[0])).toBe('Dela')
    expect(checkedLabel(rows[1])).toBe('Hoppa över')
  })

  it('defaults to all months when nothing falls in the previous month', async () => {
    vi.setSystemTime(new Date('2027-03-10T10:00:00+01:00'))
    renderRoute()
    await fetchNew()
    expect((screen.getByLabelText('Månad') as HTMLSelectElement).value).toBe('all')
    expect(descriptions()).toHaveLength(3)
  })
})

describe('CSV triage month filter', () => {
  it('does not import rows from hidden months', async () => {
    const csv = 'Datum;Beskrivning;Belopp\n2026-10-20;Oktoberbutik;-100,00\n2026-11-05;Novemberbutik;-200,00\n2026-11-06;Novemberbutik 2;-50,00\n'
    const bytes = new TextEncoder().encode(csv)
    const ab = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(ab).set(bytes)
    const file = new File([ab], 'kontoutdrag.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(ab) })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(csv) })
    const { container } = renderRoute()
    await screen.findByRole('heading', { name: /Importera kontoutdrag/ })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    await waitFor(() => expect(triageTable()).not.toBeNull())
    expect((screen.getByLabelText('Månad') as HTMLSelectElement).value).toBe('2026-11')
    expect(descriptions()).toEqual(['Novemberbutik', 'Novemberbutik 2'])
    expect(screen.getByText('1 rad i andra månader importeras inte')).toBeInTheDocument()
    await newUser().click(screen.getByRole('button', { name: 'Lägg till 2 poster' }))
    await waitFor(() => expect(Store.addItems).toHaveBeenCalledTimes(1))
    expect(vi.mocked(Store.addItems).mock.calls[0][0].map(d => d.description)).toEqual(['Novemberbutik', 'Novemberbutik 2'])
  })
})
