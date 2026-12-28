// @vitest-environment jsdom
// Which month the page is about: the others are not touched, and are said to be there.
import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { bankAccount, cloudResult, fresh, importFile, inboxRow, ME, press, renderMonthEnd, renderSorting, review, reviewed, sortAs, status, step } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    partnerLeft: vi.fn(async () => ({})), listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(),
    markInbox: vi.fn(), listDecidedInbox: vi.fn(async () => []), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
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
  vi.mocked(Bank.requireBankAccess).mockResolvedValue(undefined)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a')])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('o1', 'Oktober Hyra', 100, { date_purchased: '2026-10-20' }),
    inboxRow('n1', 'ICA Maxi', 249, { date_purchased: '2026-11-28' }),
    inboxRow('n2', 'Coop', 80, { date_purchased: '2026-11-02' }),
  ])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

describe('purchases from the bank', () => {
  it('start on the previous month; the others are tabs that say how many they have', async () => {
    await renderSorting()
    expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'November 2026: 2 att sortera' })).toHaveAttribute('aria-current', 'true')
    expect(status()).toBe('Du har 2 köp att sortera.')
    // The number on the tab is of all of them.
    expect(screen.getByRole('link', { name: /^Månaden/ })).toHaveAccessibleName(/3 köp att sortera/)

    await press('Oktober 2026: 1 att sortera')
    expect(screen.getByRole('heading', { level: 1, name: 'Oktober' })).toBeInTheDocument()
    await waitFor(() => expect(fresh()).toEqual(['Oktober Hyra']))
  })

  it('a month that is gone through stays, with its next step, and the other one is still to do', async () => {
    await renderSorting()
    expect(fresh()).toEqual(['ICA Maxi', 'Coop'])
    await sortAs('ICA Maxi', 'Delas inte')
    await sortAs('Coop', 'Delas inte')
    await waitFor(() => expect(step()).toBe(2))
    // Nothing at all is left in it, and still it is the one that is shown.
    expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'November 2026: Inget kvar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Oktober 2026: 1 att sortera' })).toBeInTheDocument()
  })

  it('the newest shows when none is from the previous month', async () => {
    vi.setSystemTime(new Date('2027-03-10T10:00:00+01:00'))
    await renderSorting()
    expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
    expect(fresh()).toHaveLength(2)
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
    renderMonthEnd()
    await importFile(file)
    await waitFor(() => expect(review()).not.toBeNull())
    expect((screen.getByLabelText('Månad') as HTMLSelectElement).value).toBe('2026-11')
    expect(reviewed()).toEqual(['Novemberbutik', 'Novemberbutik 2'])
    expect(screen.getByText('1 rad i andra månader importeras inte')).toBeInTheDocument()
    await press('Lägg till 2 poster')
    await waitFor(() => expect(Store.addItems).toHaveBeenCalledTimes(1))
    expect(vi.mocked(Store.addItems).mock.calls[0][0].map(d => d.description)).toEqual(['Novemberbutik', 'Novemberbutik 2'])
  })
})
