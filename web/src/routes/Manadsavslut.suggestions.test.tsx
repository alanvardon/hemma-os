// @vitest-environment jsdom
// What was chosen last time for the same merchant and card: marked among the
// choices for a purchase from the bank, and already chosen for a row in a file.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import * as Bank from '../lib/bank-feed-store'
import { bankAccount, cloudResult, fresh, importFile, inboxRow, known, lastTime, ME, press, renderMonthEnd, renderSorting, reviewRows, takeBack, unknown } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    partnerLeft: vi.fn(async () => ({})), listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(), listDecidedInbox: vi.fn(),
    markInbox: vi.fn(), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
const saved = (over: Partial<Item>): Item => ({ ...makeItem(over), id: 's-' + over.description, created_at: '2026-10-06T00:00:00Z' })
// History: Spotify on Person A's card was "owes all" in October.
const history: Item[] = [saved({ description: 'SPOTIFY P0Q9', date_purchased: '2026-10-05', enter_amount: 119, split: false, fronted_by: 'a', owed_by: 'b' })]
const rowFor = (desc: string) => reviewRows().find(r => r.querySelector('td.col-desc')?.firstChild?.textContent === desc)!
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
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a')])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('n1', 'Spotify X7Y8', 119),
    inboxRow('n2', 'STEAM PURCHASE 55', 200),
    inboxRow('n3', 'Coop', 80),
  ])
  // Person A skipped a Steam purchase from the feed before.
  vi.mocked(Bank.listDecidedInbox).mockResolvedValue([
    { ...inboxRow('old', 'Steam Purchase', 150, { date_purchased: '2026-10-10' }), decided_at: '2026-11-01T09:00:00Z' },
  ])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

describe('purchases from the bank', () => {
  it('are all in one list with last time’s choice marked, not saved, and one press takes it for all of them', async () => {
    await renderSorting()
    await waitFor(() => expect(known()).toEqual(expect.arrayContaining(['Spotify X7Y8', 'STEAM PURCHASE 55'])))
    expect(fresh()).toHaveLength(3)
    expect(await lastTime('Spotify X7Y8')).toBe('Person B betalar allt')
    expect(await lastTime('STEAM PURCHASE 55')).toBe('Delas inte')
    // Marked, not chosen.
    expect(document.querySelector('.ma-queue [aria-pressed="true"]')).toBeNull()
    expect(unknown()).toEqual(['Coop'])
    expect(Store.addItems).not.toHaveBeenCalled()

    await press('Som förra gången för alla 2 kända butiker')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['n2'], 'dismissed'))
    expect(Bank.markInbox).toHaveBeenCalledWith(['n1'], 'imported')
    expect(vi.mocked(Store.addItems).mock.calls.map(([drafts]) => drafts.map((d) => [d.description, d.split, d.fronted_by, d.owed_by]))).toEqual([
      [['Spotify X7Y8', false, 'a', 'b']],
    ])
    // The one without a last time is still to be decided.
    expect(unknown()).toEqual(['Coop'])
    // One press, one undo.
    vi.mocked(Bank.restoreInbox).mockResolvedValue(undefined)
    vi.mocked(Store.removeItems).mockResolvedValue(1)
    await takeBack()
    await waitFor(() => expect(fresh()).toHaveLength(3))
    expect(vi.mocked(Bank.restoreInbox).mock.calls.flatMap(([ids]) => ids).sort()).toEqual(['n1', 'n2'])
  })

  it('still suggest from saved items when the skipped ones can’t be read', async () => {
    vi.mocked(Bank.listDecidedInbox).mockRejectedValue(new Error('offline'))
    await renderSorting()
    await waitFor(() => expect(known()).toEqual(['Spotify X7Y8']))
    expect(unknown()).toContain('STEAM PURCHASE 55')
  })
})

describe('file triage suggestions', () => {
  it("follows the chosen card: Person B's card has no Spotify history, Person A's does", async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([])
    // History on Person B's card only.
    const bHistory = [saved({ description: 'Spotify', date_purchased: '2026-10-05', enter_amount: 119, split: false, fronted_by: 'b', owed_by: 'a' })]
    vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: bHistory, payments: [], settings })
    vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult(bHistory))
    renderMonthEnd()
    await waitFor(() => expect(Store.listItemsDetailed).toHaveBeenCalled())
    const csv = new File(['Datum;Text;Belopp\n2026-11-05;Spotify ABC1;119\n2026-11-06;Coop;80\n'], 'kort.csv', { type: 'text/csv' })
    await importFile(csv)
    await waitFor(() => expect(reviewRows().length).toBe(2))
    // The import starts on Person A's card: no suggestion yet.
    expect(checkedLabel(rowFor('Spotify ABC1'))).toBe('Dela')
    expect(hasTag(rowFor('Spotify ABC1'))).toBe(false)

    const cardField = screen.getByText('Vems kort är det?').closest('.config-field') as HTMLElement
    await userEvent.setup().click(within(cardField).getByRole('radio', { name: settings.person_b_name }))
    await waitFor(() => expect(checkedLabel(rowFor('Spotify ABC1'))).toBe('Allt'))
    expect(hasTag(rowFor('Spotify ABC1'))).toBe(true)
    // The tag goes with the first choice of one's own.
    await userEvent.setup().click(within(rowFor('Spotify ABC1')).getByRole('radio', { name: 'Dela' }))
    expect(hasTag(rowFor('Spotify ABC1'))).toBe(false)
    expect(checkedLabel(rowFor('Coop'))).toBe('Dela')
  })
})
