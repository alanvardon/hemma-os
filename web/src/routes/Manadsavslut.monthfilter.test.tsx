// @vitest-environment jsdom
// Which month is shown while sorting: the others are not touched, and are said to be there.
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { bankAccount, cloudResult, fresh, importFile, inboxRow, ME, openSorting, press, renderMonthEnd, renderSorting, review, reviewed, sortAs } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(),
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
  it('start on the previous month, say how many are in others, and show them on request', async () => {
    renderMonthEnd('sort')
    const select = await screen.findByLabelText<HTMLSelectElement>('Månad')
    expect(select.value).toBe('2026-11')
    expect([...select.options].map((option) => option.textContent)).toEqual(['Alla månader', 'November 2026 (2)', 'Oktober 2026 (1)'])
    expect(screen.getByRole('button', { name: /^2 ?nya köp att gå igenom/ })).toBeInTheDocument()
    expect(screen.getByText(/^1 köp i andra månader\./)).toBeInTheDocument()
    // The number on the tab is of all of them.
    expect(screen.getByRole('link', { name: /Att sortera/ })).toHaveAccessibleName(/3 köp att sortera/)

    await press('Visa alla')
    expect(screen.getByRole('button', { name: /^3 ?nya köp att gå igenom/ })).toBeInTheDocument()
    await userEvent.setup().selectOptions(select, '2026-10')
    await openSorting()
    await waitFor(() => expect(fresh()).toEqual(['Oktober Hyra']))
  })

  it('a month that is gone through is said to be done, with the others offered', async () => {
    await renderSorting()
    expect(fresh()).toEqual(['ICA Maxi', 'Coop'])
    await sortAs('ICA Maxi', 'Dela')
    await sortAs('Coop', 'Dela')
    // Not "nothing left": October is.
    expect(await screen.findByRole('heading', { name: 'November 2026 är klar' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Inget kvar att sortera' })).toBeNull()
    await press('Fortsätt med 1 från andra månader')
    await waitFor(() => expect(fresh()).toEqual(['Oktober Hyra']))
    await sortAs('Oktober Hyra', 'Dela')
    expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
  })

  it('all show when none is from the previous month', async () => {
    vi.setSystemTime(new Date('2027-03-10T10:00:00+01:00'))
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a')])
    renderMonthEnd('sort')
    expect((await screen.findByLabelText<HTMLSelectElement>('Månad')).value).toBe('all')
    await openSorting()
    await waitFor(() => expect(fresh()).toHaveLength(3))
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
