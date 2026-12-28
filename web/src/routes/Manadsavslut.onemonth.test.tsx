// @vitest-environment jsdom
// The same month and the same sum on the page, in the panel and while sorting, what is
// to be done first, and that the app doesn't say more than it knows about the other one.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { bankAccount, cloudResult, fresh, inboxRow, ME, press, renderMonthEnd, sortAs, sorting } from '../test/monthEnd'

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
const item = (id: string, date_purchased: string, enter_amount: number, fronted_by: 'a' | 'b'): Item => ({ ...makeItem({ description: 'Fiktiv ' + id, date_purchased, enter_amount, fronted_by }), id, created_at: '' }) as Item
const amount = () => document.querySelector('.balance-amount')
const label = () => document.querySelector('.balance-label')
const month = () => screen.getByLabelText<HTMLSelectElement>('Månad')
const panel = () => document.querySelector<HTMLElement>('dialog.ma-dialog[open]')!
const settleButton = () => document.querySelector<HTMLButtonElement>('.balance-settle')!

const finish = async () => userEvent.click(within(sorting()).getAllByRole('button', { name: 'Klar' })[0])

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T10:00:00+01:00'))
  // November: B owes A 406 and A owes B 132. December: A owes B 1000. All: A owes B 726.
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([item('mat', '2026-11-29', 812, 'a'), item('buss', '2026-11-30', 264, 'b'), item('el', '2026-12-01', 2000, 'b')]))
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x) => ({ ...x, id: 'new-' + x.description, created_at: '' }) as Item))
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.requireBankAccess).mockResolvedValue(undefined)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a')])
  vi.mocked(Bank.listNewInbox).mockResolvedValue([])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

it('begins with last month, and says which month the sum is for', async () => {
  renderMonthEnd()
  await waitFor(() => expect(amount()).toHaveTextContent(/^274 kr/))
  expect(month().value).toBe('2026-11')
  expect(label()).toHaveTextContent('Person B är skyldig Person A för november')
  expect(settleButton()).toHaveTextContent('Gör upp november')
})

it('the panel settles what the page shows, for all months too', async () => {
  renderMonthEnd()
  await waitFor(() => expect(month().value).toBe('2026-11'))
  await userEvent.selectOptions(month(), 'all')
  await waitFor(() => expect(amount()).toHaveTextContent(/^726 kr/))
  expect(label()).toHaveTextContent('för alla månader')
  await press('Gör upp alla månader')
  expect(panel().querySelector('.settle-amount')).toHaveTextContent('726 kr')
  // Another month chosen in the panel is the month of the page as well.
  await userEvent.selectOptions(within(panel()).getByLabelText('Vad vill ni göra upp?'), '2026-12')
  expect(panel().querySelector('.settle-amount')).toHaveTextContent(/1.000 kr/)
  await waitFor(() => expect(amount()).toHaveTextContent(/^1.000 kr/))
  await userEvent.click(within(panel()).getByRole('button', { name: 'Bekräfta uppgörelsen' }))
  await waitFor(() => expect(Store.settle).toHaveBeenCalledWith(expect.objectContaining({ amount: 1000, item_ids: ['el'], period_label: 'December 2026' })))
})

it('what is not sorted in the month comes first, and is sorted in that month', async () => {
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('r1', 'Fiktiv bio', 100, { date_purchased: '2026-11-15' }), inboxRow('r2', 'Fiktiv sko', 500, { date_purchased: '2026-12-15' }),
  ])
  renderMonthEnd()
  const todo = await screen.findByRole('button', { name: /^1 ?köp är inte sorterat än/ })
  expect(todo.compareDocumentPosition(settleButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(settleButton()).toHaveClass('btn-quiet')
  // December: one saved, one new.
  expect(screen.getByText(/^2 köp i andra månader\./)).toBeInTheDocument()

  await userEvent.click(todo)
  await userEvent.click(within(sorting()).getByRole('radio', { name: 'Lista' }))
  await waitFor(() => expect(fresh()).toEqual(['Fiktiv bio']))
  await sortAs('Fiktiv bio', 'Dela')
  // 274 + 50, and not with December's.
  expect(await screen.findByText('Nu är Person B skyldig Person A för november')).toBeInTheDocument()
  expect(document.querySelector('.ma-end-figure')).toHaveTextContent('324 kr')
  await finish()
  await waitFor(() => expect(amount()).toHaveTextContent(/^324 kr/))
  expect(settleButton()).toHaveClass('btn-go')
})

it('going on with other months while sorting does not change what is settled', async () => {
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('r1', 'Fiktiv bio', 100, { date_purchased: '2026-11-15' }), inboxRow('r2', 'Fiktiv sko', 500, { date_purchased: '2026-12-15' }),
  ])
  renderMonthEnd()
  await press(/^1 ?köp är inte sorterat än/)
  await userEvent.click(within(sorting()).getByRole('radio', { name: 'Lista' }))
  await sortAs('Fiktiv bio', 'Dela')
  await press('Fortsätt med 1 från andra månader')
  await sortAs('Fiktiv sko', 'Dela')
  expect(await screen.findByText(/för alla månader$/)).toBeInTheDocument()
  await finish()
  await waitFor(() => expect(month().value).toBe('2026-11'))
  await waitFor(() => expect(amount()).toHaveTextContent(/^324 kr/))
})

it('says only that your own purchases are sorted, on the page and in the panel', async () => {
  renderMonthEnd()
  expect(await screen.findByText('Dina köp är sorterade för november')).toBeInTheDocument()
  expect(screen.getByText(/Appen ser inte om den andra har sorterat allt/)).toBeInTheDocument()
  await press('Gör upp november')
  expect(within(panel()).getByText(/^Bara sorterade köp är med\./)).toBeInTheDocument()
})

it('what is only to be talked about does not hold the month up', async () => {
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([item('mat', '2026-11-29', 812, 'a'), { ...item('lampa', '2026-11-20', 400, 'a'), pending: true }]))
  renderMonthEnd()
  expect(await screen.findByRole('button', { name: /^1 ?köp är inte sorterat än/ })).toHaveTextContent('1 att prata om')
  expect(settleButton()).toHaveClass('btn-go')
  expect(document.querySelector('.ma-todo-go')).not.toHaveClass('btn-go')
  await waitFor(() => expect(amount()).toHaveTextContent(/^406 kr/))
})
