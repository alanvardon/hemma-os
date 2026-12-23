// @vitest-environment jsdom
// Treatment suggestions in the import triage: rows start on the card owner's
// last decision for the same merchant and carry a "Förslag" tag while kept.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import * as Bank from '../lib/bank-feed-store'
import Manadsavslut from './Manadsavslut'

vi.mock('../lib/manadsavslut-store')
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), listDismissedInbox: vi.fn(),
    markInbox: vi.fn(), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
const ME = 'user-me'
const saved = (over: Partial<Item>): Item => ({ ...makeItem(over), id: 's-' + over.description, created_at: '2026-10-06T00:00:00Z' })
// History: Spotify on Person A's card was "owes all" in October.
const history: Item[] = [saved({ description: 'SPOTIFY P0Q9', date_purchased: '2026-10-05', enter_amount: 119, split: false, fronted_by: 'a', owed_by: 'b' })]
const cloudResult = (rows: Item[]): Store.MonthEndItemReadResult => ({
  rows, source: 'cloud', degraded: false, rejectedRowCount: 0, diagnostics: [], allCloudRowsRejected: false,
})
const account: Bank.BankAccount = {
  id: 'acc1', user_id: ME, household_id: 'h', display_name: 'Kort 1', masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a',
  synced_through: null, last_sync_at: null, last_sync_error: null, aspsp_name: null, aspsp_country: null, consent_valid_until: null,
}
const inboxRow = (id: string, description: string, charge: number): Bank.InboxRow =>
  ({ id, account_id: 'acc1', date_purchased: '2026-11-20', description, charge, frontedBy: 'a', accountName: 'Kort' })

function renderRoute() {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut'] })
  return render(<RouterProvider router={router} />)
}
const triageRows = () => Array.from(document.querySelectorAll('table.triage-table tbody tr')) as HTMLElement[]
const rowFor = (desc: string) => triageRows().find(r => r.querySelector('td.col-desc')?.firstChild?.textContent === desc)!
const checkedLabel = (row: HTMLElement) => row.querySelector('[aria-checked="true"]')?.textContent
const hasTag = (row: HTMLElement) => within(row).queryByText('Förslag') !== null

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-03T10:00:00+01:00'))
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: history, payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult(history))
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x, i) => ({ ...x, id: 'i' + i, created_at: '' }) as Item))
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([account])
  vi.mocked(Bank.syncBanks).mockResolvedValue([{ id: 'acc1', inserted: 3, pending: 0, skipped: 0 }])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('n1', 'Spotify X7Y8', 119),
    inboxRow('n2', 'STEAM PURCHASE 55', 200),
    inboxRow('n3', 'Coop', 80),
  ])
  // Person A skipped a Steam purchase from the feed before.
  vi.mocked(Bank.listDismissedInbox).mockResolvedValue([
    { date_purchased: '2026-10-10', description: 'Steam Purchase', charge: 150, frontedBy: 'a', decided_at: '2026-11-01T09:00:00Z' },
  ])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

async function fetchNew() {
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Hämta nya transaktioner' }))
  await waitFor(() => expect(triageRows().length).toBe(3))
}

describe('bank triage suggestions', () => {
  it('pre-selects the last decision per merchant, tags it, and imports what is shown', async () => {
    renderRoute()
    await fetchNew()
    expect(checkedLabel(rowFor('Spotify X7Y8'))).toBe('Allt')
    expect(checkedLabel(rowFor('STEAM PURCHASE 55'))).toBe('Hoppa över')
    expect(checkedLabel(rowFor('Coop'))).toBe('Dela')
    expect([hasTag(rowFor('Spotify X7Y8')), hasTag(rowFor('STEAM PURCHASE 55')), hasTag(rowFor('Coop'))]).toEqual([true, true, false])

    await userEvent.setup().click(screen.getByRole('button', { name: 'Lägg till 2 poster' }))
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['n2'], 'dismissed'))
    const drafts = vi.mocked(Store.addItems).mock.calls[0][0]
    expect(drafts.map(d => [d.description, d.split, d.fronted_by, d.owed_by])).toEqual([
      ['Spotify X7Y8', false, 'a', 'b'],
      ['Coop', true, 'a', 'b'],
    ])
    expect(Bank.markInbox).toHaveBeenCalledWith(['n1', 'n3'], 'imported')
  })

  it('drops the tag once the owner picks something else', async () => {
    renderRoute()
    await fetchNew()
    const spotify = rowFor('Spotify X7Y8')
    await userEvent.setup().click(within(spotify).getByRole('radio', { name: 'Dela' }))
    expect(checkedLabel(rowFor('Spotify X7Y8'))).toBe('Dela')
    expect(hasTag(rowFor('Spotify X7Y8'))).toBe(false)
  })

  it('still suggests from saved items when the skipped-rows read fails', async () => {
    vi.mocked(Bank.listDismissedInbox).mockRejectedValue(new Error('offline'))
    renderRoute()
    await fetchNew()
    expect(checkedLabel(rowFor('Spotify X7Y8'))).toBe('Allt')
    expect(checkedLabel(rowFor('STEAM PURCHASE 55'))).toBe('Dela')
    expect(hasTag(rowFor('STEAM PURCHASE 55'))).toBe(false)
  })
})

describe('file triage suggestions', () => {
  it("follows the chosen card: Person B's card has no Spotify history, Person A's does", async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([])
    // History on Person B's card only.
    const bHistory = [saved({ description: 'Spotify', date_purchased: '2026-10-05', enter_amount: 119, split: false, fronted_by: 'b', owed_by: 'a' })]
    vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: bHistory, payments: [], settings })
    vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult(bHistory))
    const { container } = renderRoute()
    await screen.findByRole('heading', { name: /Importera kontoutdrag/ })
    await waitFor(() => expect(Store.listItemsDetailed).toHaveBeenCalled())
    const csv = new File(['Datum;Text;Belopp\n2026-11-05;Spotify ABC1;119\n2026-11-06;Coop;80\n'], 'kort.csv', { type: 'text/csv' })
    fireEvent.change(container.querySelector('input[type="file"][accept^=".csv"]')!, { target: { files: [csv] } })
    await waitFor(() => expect(triageRows().length).toBe(2))
    // The import starts on Person A's card: no suggestion yet.
    expect(checkedLabel(rowFor('Spotify ABC1'))).toBe('Dela')
    expect(hasTag(rowFor('Spotify ABC1'))).toBe(false)

    const cardField = screen.getByText('Vems kort är det?').closest('.config-field') as HTMLElement
    await userEvent.setup().click(within(cardField).getByRole('radio', { name: settings.person_b_name }))
    await waitFor(() => expect(checkedLabel(rowFor('Spotify ABC1'))).toBe('Allt'))
    expect(hasTag(rowFor('Spotify ABC1'))).toBe(true)
    expect(checkedLabel(rowFor('Coop'))).toBe('Dela')
  })
})
