// @vitest-environment jsdom
// Plan 169: the bank feed path through Månadsavslut — fetch → triage → commit,
// and every failure the user must be told about (AGENTS.md "writes, failures").
// Both stores are mocked at the module boundary; the real triage UI runs.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import * as Bank from '../lib/bank-feed-store'
import Manadsavslut from './Manadsavslut'
import { redirectTo } from './manadsavslut/redirect'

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
const account = (id: string, name: string, fronted_by: 'a' | 'b', extra: Partial<Bank.BankAccount> = {}): Bank.BankAccount => ({
  id, user_id: ME, household_id: 'h', display_name: name, masked_identifier: '•••• 1234', currency: 'SEK', fronted_by,
  synced_through: null, last_sync_at: null, last_sync_error: null,
  aspsp_name: null, aspsp_country: null, consent_valid_until: null, ...extra,
})
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString()
const inboxRow = (id: string, accountId: string, frontedBy: 'a' | 'b', description: string, charge: number, date = '2026-11-28'): Bank.InboxRow =>
  ({ id, account_id: accountId, date_purchased: date, description, charge, frontedBy, accountName: 'Kort' })

function renderRoute() {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut'] })
  return render(<RouterProvider router={router} />)
}

async function fetchNew() {
  const button = await screen.findByRole('button', { name: 'Hämta nya transaktioner' })
  await userEvent.click(button)
}
const triageTable = () => document.querySelector('table.triage-table') as HTMLTableElement | null

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult())
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x, i) => ({ ...x, id: 'i' + i, created_at: '' }) as Item))
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([account('acc1', 'Kort 1', 'a'), account('acc2', 'Kort 2', 'b')])
  vi.mocked(Bank.syncBanks).mockResolvedValue([
    { id: 'acc1', inserted: 2, pending: 0, skipped: 0 }, { id: 'acc2', inserted: 0, pending: 0, skipped: 0 },
  ])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('r1', 'acc1', 'a', 'ICA Maxi', 249),
    inboxRow('r2', 'acc2', 'b', 'Retur Webhallen', -50),
  ])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})

describe('Månadsavslut bank feed', () => {
  it('hides the fetch button when the user has no accounts of their own', async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([account('acc1', 'Partnerns kort', 'a', { user_id: 'someone-else' })])
    renderRoute()
    await screen.findByRole('heading', { name: /Importera kontoutdrag/ })
    await waitFor(() => expect(Bank.listBankAccounts).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Hämta nya transaktioner' })).not.toBeInTheDocument()
  })

  it('opens a bank triage with a person per row and no column mapper or card picker', async () => {
    renderRoute()
    await fetchNew()
    await waitFor(() => expect(triageTable()).not.toBeNull())
    const rows = within(triageTable()!).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('ICA Maxi')
    expect(rows[0].querySelector('.ma-person-pill')).toHaveTextContent('Person A')
    expect(rows[1].querySelector('.ma-person-pill')).toHaveTextContent('Person B')
    expect(rows[1]).toHaveTextContent('återbetalning')
    expect(screen.queryByText('Datumkolumn')).not.toBeInTheDocument()
    expect(screen.queryByText('Vems kort är det?')).not.toBeInTheDocument()
  })

  it('commits items with bank sources and per-row persons, then marks the inbox', async () => {
    renderRoute()
    await fetchNew()
    await userEvent.click(await screen.findByRole('button', { name: 'Lägg till 2 poster' }))
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1', 'r2'], 'imported'))
    const drafts = vi.mocked(Store.addItems).mock.calls[0][0]
    expect(drafts.map(d => [d.source, d.fronted_by, d.owed_by, d.enter_amount])).toEqual([
      ['bank:r1', 'a', 'b', 249], ['bank:r2', 'b', 'a', -50],
    ])
    expect(Bank.markInbox).toHaveBeenCalledWith([], 'dismissed')
    await waitFor(() => expect(triageTable()).toBeNull())
  })

  it('keeps the triage open, shows the save error and leaves the inbox alone when addItems fails', async () => {
    vi.mocked(Store.addItems).mockRejectedValue(new TypeError('Failed to fetch'))
    renderRoute()
    await fetchNew()
    await userEvent.click(await screen.findByRole('button', { name: 'Lägg till 2 poster' }))
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
    expect(triageTable()).not.toBeNull()
    expect(Bank.markInbox).not.toHaveBeenCalled()
  })

  it('reports "Sparat, men banklistan kunde inte uppdateras" when the inbox update fails after a successful save', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    renderRoute()
    await fetchNew()
    await userEvent.click(await screen.findByRole('button', { name: 'Lägg till 2 poster' }))
    expect(await screen.findByText('Sparat, men banklistan kunde inte uppdateras')).toBeInTheDocument()
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(triageTable()).toBeNull())
  })

  it('shows a renewal notice for an expired account while the other account’s rows still open', async () => {
    vi.mocked(Bank.syncBanks).mockResolvedValue([
      { id: 'acc1', inserted: 1, pending: 0, skipped: 0 },
      { id: 'acc2', inserted: 0, pending: 0, skipped: 0, error: 'consent_expired' },
    ])
    vi.mocked(Bank.listNewInbox).mockResolvedValue([inboxRow('r1', 'acc1', 'a', 'ICA Maxi', 249)])
    renderRoute()
    await fetchNew()
    expect(await screen.findByText('Kopplingen till Kort 2 har gått ut')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Förnya' })).toBeInTheDocument()
    await waitFor(() => expect(triageTable()).not.toBeNull())
    expect(triageTable()).toHaveTextContent('ICA Maxi')
  })

  it('defaults a bank row that duplicates an existing item to excluded', async () => {
    const existing = { ...makeItem({ date_purchased: '2026-11-28', description: 'ICA Maxi', enter_amount: 249, fronted_by: 'a' }), id: 'x1', created_at: '' } as Item
    vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([existing]))
    vi.mocked(Bank.listNewInbox).mockResolvedValue([inboxRow('r1', 'acc1', 'a', 'ICA Maxi', 249), inboxRow('r3', 'acc1', 'a', 'Coop', 80)])
    renderRoute()
    await screen.findByText('ICA Maxi', { selector: 'td' })
    await fetchNew()
    await waitFor(() => expect(triageTable()).not.toBeNull())
    const rows = within(triageTable()!).getAllByRole('row').slice(1)
    expect(rows[0]).toHaveClass('is-dup')
    expect(screen.getByText(/1 utesluten/)).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent('möjlig dubblett')
    expect(rows[1]).not.toHaveClass('is-dup')
    expect(await screen.findByRole('button', { name: 'Lägg till 1 post' })).toBeInTheDocument()
  })

  it('says "Inga nya transaktioner" (with the previous sync date) for an empty inbox and opens no triage', async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([account('acc1', 'Kort 1', 'a', { last_sync_at: '2026-12-01T08:00:00Z' })])
    vi.mocked(Bank.syncBanks).mockResolvedValue([{ id: 'acc1', inserted: 0, pending: 0, skipped: 0 }])
    vi.mocked(Bank.listNewInbox).mockResolvedValue([])
    renderRoute()
    await fetchNew()
    expect(await screen.findByText('Inga nya transaktioner sedan 2026-12-01')).toBeInTheDocument()
    expect(triageTable()).toBeNull()
  })

  it('tells the user when the sync call itself fails', async () => {
    vi.mocked(Bank.syncBanks).mockRejectedValue(new Bank.BankFeedClientError('bank_unavailable'))
    renderRoute()
    await fetchNew()
    expect(await screen.findByText(/Banken svarar inte just nu/)).toBeInTheDocument()
    expect(triageTable()).toBeNull()
  })

  it('Förnya on a consent_expired sync notice goes straight to the account’s bank', async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([
      account('acc1', 'Kort 1', 'a'),
      account('acc2', 'Kort 2', 'b', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE' }),
    ])
    vi.mocked(Bank.syncBanks).mockResolvedValue([
      { id: 'acc1', inserted: 0, pending: 0, skipped: 0 },
      { id: 'acc2', inserted: 0, pending: 0, skipped: 0, error: 'consent_expired' },
    ])
    vi.mocked(Bank.listNewInbox).mockResolvedValue([])
    vi.mocked(Bank.startLink).mockResolvedValue('https://bank.example/auth')
    renderRoute()
    await fetchNew()
    await screen.findByText('Kopplingen till Kort 2 har gått ut')
    await userEvent.click(screen.getByRole('button', { name: 'Förnya' }))
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
    expect(Bank.startLink).toHaveBeenCalledWith({ aspsp_name: 'Fiktiv Bank', country: 'SE', fronted_by: 'b' })
  })

  it('shows the user that a new link was refused for too many attempts, with the dialog still open', async () => {
    vi.mocked(Bank.listBanks).mockResolvedValue([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }])
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([account('acc1', 'Kort 1', 'a', { consent_valid_until: inDays(2) })])
    vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('rate_limited'))
    renderRoute()
    await userEvent.click(await screen.findByRole('button', { name: 'Förnya kopplingen till Kort 1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Fiktiv Bank' }))
    await userEvent.click(screen.getByRole('button', { name: 'Fortsätt till BankID' }))
    expect(await screen.findByText('För många försök. Vänta en kvart och försök igen.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fortsätt till BankID' })).toBeEnabled()
  })

  describe('consent expiry notice', () => {
    it('shows a notice for the user’s account expiring in 10 days', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([
        account('acc1', 'Kort 1', 'a', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) }),
      ])
      renderRoute()
      expect(await screen.findByText(/^Bankkopplingen till Kort 1 går ut \d{1,2} [a-zé]+ \d{4}$/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Förnya kopplingen till Kort 1' })).toBeInTheDocument()
    })

    it('shows nothing at 20 days or for the partner’s expiring account', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([
        account('acc1', 'Kort 1', 'a', { consent_valid_until: inDays(20) }),
        account('acc2', 'Partnerns kort', 'b', { user_id: 'someone-else', consent_valid_until: inDays(3) }),
      ])
      renderRoute()
      await screen.findByRole('button', { name: 'Hämta nya transaktioner' })
      expect(screen.queryByText(/Bankkopplingen till/)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Förnya/ })).not.toBeInTheDocument()
    })

    it('Förnya calls startLink with the account’s bank, country and person', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([
        account('acc1', 'Kort 1', 'b', { aspsp_name: 'Fiktiv Bank Norge', aspsp_country: 'NO', consent_valid_until: inDays(10) }),
      ])
      vi.mocked(Bank.startLink).mockResolvedValue('https://bank.example/auth')
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Förnya kopplingen till Kort 1' }))
      await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
      expect(Bank.startLink).toHaveBeenCalledWith({ aspsp_name: 'Fiktiv Bank Norge', country: 'NO', fronted_by: 'b' })
    })

    it('toasts when startLink fails and keeps the notice', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([
        account('acc1', 'Kort 1', 'a', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) }),
      ])
      vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('network'))
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Förnya kopplingen till Kort 1' }))
      expect(await screen.findByText('Ingen anslutning. Försök igen.')).toBeInTheDocument()
      expect(redirectTo).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Förnya kopplingen till Kort 1' })).toBeEnabled()
    })

    it('shows the user that Förnya was refused for too many attempts', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([
        account('acc1', 'Kort 1', 'a', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) }),
      ])
      vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('rate_limited'))
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Förnya kopplingen till Kort 1' }))
      expect(await screen.findByText('För många försök. Vänta en kvart och försök igen.')).toBeInTheDocument()
      expect(redirectTo).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Förnya kopplingen till Kort 1' })).toBeEnabled()
    })

    it('opens the bank picker for the person when the bank is unknown', async () => {
      vi.mocked(Bank.listBankAccounts).mockResolvedValue([account('acc1', 'Kort 1', 'b', { consent_valid_until: inDays(2) })])
      vi.mocked(Bank.listBanks).mockResolvedValue([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }])
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Förnya kopplingen till Kort 1' }))
      expect(await screen.findByRole('button', { name: 'Fiktiv Bank' })).toBeInTheDocument()
      expect(Bank.startLink).not.toHaveBeenCalled()
    })
  })
})
