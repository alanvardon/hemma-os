// @vitest-environment jsdom
// The month page: one month and one sum, what is to be done first, and how far the other
// person has come. The app must not say more about them than it knows.
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, makeItem, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { amount, bankAccount, cloudResult, inboxRow, ME, press, renderMonthEnd, renderSorting, sortAs, status, step, takeBack, toTalkAbout } from '../test/monthEnd'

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
const item = (id: string, date_purchased: string, enter_amount: number, fronted_by: 'a' | 'b'): Item => ({ ...makeItem({ description: 'Fiktiv ' + id, date_purchased, enter_amount, fronted_by }), id, created_at: '' }) as Item
const label = () => document.querySelector('.balance-label')
/** What the page says about the sum. */
const state = () => document.querySelector('.ma-sum-state')?.textContent ?? null
const people = () => [...document.querySelectorAll('.ma-people li')].map((one) => one.querySelector('small')!.textContent)
/** The other person's card, asked for its purchases then. */
const theirs = (last_sync_at: string | null) => bankAccount('acc2', 'Partnerns kort', 'b', { user_id: 'someone-else', last_sync_at })
const mine = (extra = {}) => bankAccount('acc1', 'Kort 1', 'a', { last_sync_at: '2026-12-28T08:00:00Z', ...extra })
const DECEMBER = '2026-12-27T19:00:00Z'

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
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([mine(), theirs(DECEMBER)])
  vi.mocked(Bank.partnerLeft).mockResolvedValue({})
  vi.mocked(Bank.listNewInbox).mockResolvedValue([])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

it('opens on last month, and says which month the sum is for', async () => {
  renderMonthEnd()
  await waitFor(() => expect(amount()).toHaveTextContent(/^274 kr/))
  expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
  expect(label()).toHaveTextContent('Person B är skyldig Person A för november')
})

it('both are done: the sum is final, and the page goes straight to settling', async () => {
  renderMonthEnd()
  await waitFor(() => expect(state()).toBe('Slutlig summa'))
  expect(people()).toEqual(['Allt sorterat', 'Allt sorterat'])
  expect(status()).toBe('Ni har båda sorterat allt. Dags att göra upp.')
  expect(step()).toBe(3)
  await press('Gör upp november')
  await waitFor(() => expect(Store.settle).toHaveBeenCalledWith(expect.objectContaining({ amount: 274, item_ids: ['mat', 'buss'], period_label: 'November 2026' })))
})

it('the other one has some left: how many is said, the sum is not final, and it can be settled anyway', async () => {
  vi.mocked(Bank.partnerLeft).mockResolvedValue({ '2026-11': 3 })
  renderMonthEnd()
  await waitFor(() => expect(status()).toBe('Du är klar. Den andra har 3 kvar.'))
  expect(state()).toBe('Inte slutlig än')
  expect(people()).toEqual(['Allt sorterat', '3 kvar att sortera'])
  expect(step()).toBe(2)
  expect(screen.getByText('Den andra har 3 köp kvar att sortera.')).toBeInTheDocument()
  await press('Gör upp utan att vänta')
  expect(screen.getByText('3 köp är inte klara och väntar till nästa gång.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Gör upp november' })).toBeEnabled()
})

it('the page opens on a month with something of one’s own, not on one that waits for the other', async () => {
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([item('hyra', '2026-10-01', 500, 'a')]))
  vi.mocked(Bank.partnerLeft).mockResolvedValue({ '2026-11': 2 })
  renderMonthEnd()
  await waitFor(() => expect(amount()).toHaveTextContent(/^250 kr/))
  expect(screen.getByRole('heading', { level: 1, name: 'Oktober' })).toBeInTheDocument()
  await press(/^November 2026: Den andra har 2 kvar/)
  expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
})

it.each([
  ['their bank was not asked since the month ended', [mine(), theirs('2026-11-20T10:00:00Z')], {}, 'Banken kollad 20 nov', 'Inte slutlig än'],
  ['their bank was never asked', [mine(), theirs(null)], {}, 'Banken inte kollad än', 'Inte slutlig än'],
  ['they have no bank', [mine()], {}, 'Ingen bank kopplad', null],
  ['the app is not told', [mine(), theirs(DECEMBER)], null, 'Syns inte just nu', null],
] as const)('nothing left does not mean done when %s', async (_why, accounts, counts, said, sum) => {
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([...accounts])
  vi.mocked(Bank.partnerLeft).mockResolvedValue(counts)
  renderMonthEnd()
  await waitFor(() => expect(people()).toEqual(['Allt sorterat', said]))
  expect(state()).toBe(sum)
  expect(status()).toBe('Dina köp är sorterade.')
  // The user is to look at the sum first.
  expect(step()).toBe(2)
  await press('Summan stämmer')
  expect(screen.getByRole('button', { name: 'Gör upp november' })).toBeEnabled()
})

it('a count that can’t be read is said to be unknown, never "done"', async () => {
  vi.mocked(Bank.partnerLeft).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
  renderMonthEnd()
  await waitFor(() => expect(people()).toEqual(['Allt sorterat', 'Syns inte just nu']))
  expect(screen.getByText('Appen ser inte just nu om den andra har sorterat allt.')).toBeInTheDocument()
  expect(state()).toBeNull()
})

it('what is not sorted in the month comes first, is sorted there, and goes to the sum beside it', async () => {
  vi.mocked(Bank.listNewInbox).mockResolvedValue([
    inboxRow('r1', 'Fiktiv bio', 100, { date_purchased: '2026-11-15' }), inboxRow('r2', 'Fiktiv sko', 500, { date_purchased: '2026-12-15' }),
  ])
  await renderSorting()
  expect(status()).toBe('Du har 1 köp att sortera.')
  expect(state()).toBe('Inte slutlig än')
  expect(people()).toEqual(['1 kvar att sortera', 'Allt sorterat'])
  expect(step()).toBe(1)
  await sortAs('Fiktiv bio', 'Dela')
  // 274 + 50, and not with December's.
  await waitFor(() => expect(amount()).toHaveTextContent(/^324 kr/))
  await waitFor(() => expect(step()).toBe(3))
  expect(state()).toBe('Slutlig summa')
  expect(screen.getByRole('heading', { level: 1, name: 'November' })).toBeInTheDocument()
  await takeBack()
  await waitFor(() => expect(step()).toBe(1))
})

it('this month is only so far, also when all that has come is sorted', async () => {
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([mine(), theirs('2026-12-28T07:00:00Z')])
  renderMonthEnd()
  await press(/^December 2026: Pågår/)
  await waitFor(() => expect(state()).toBe('Hittills'))
  expect(screen.getByText(/^Månaden är inte slut än\./)).toBeInTheDocument()
})

it('what is to be talked about keeps the sum open, and is decided in the second step', async () => {
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([item('mat', '2026-11-29', 812, 'a'), { ...item('lampa', '2026-11-20', 400, 'a'), pending: true }]))
  renderMonthEnd()
  await waitFor(() => expect(status()).toBe('Dina köp är sorterade. Ni har 1 att prata om.'))
  expect(state()).toBe('Inte slutlig än')
  expect(step()).toBe(2)
  expect(toTalkAbout()).toEqual(['Fiktiv lampa'])
  expect(amount()).toHaveTextContent(/^406 kr/)
})

it('asks again when the page is looked at again: the count first, then the purchases', async () => {
  vi.mocked(Bank.partnerLeft).mockResolvedValue({ '2026-11': 1 })
  renderMonthEnd()
  await waitFor(() => expect(people()[1]).toBe('1 kvar att sortera'))
  // They sort their last one, 100 kr that is split, on their own phone.
  const now = [item('mat', '2026-11-29', 812, 'a'), item('buss', '2026-11-30', 264, 'b'), item('fika', '2026-11-30', 100, 'b')]
  vi.mocked(Bank.partnerLeft).mockResolvedValue({})
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult(now))
  const reads = vi.mocked(Store.listItemsDetailed).mock.calls.length

  // Not at once after it was opened.
  act(() => { window.dispatchEvent(new Event('focus')) })
  expect(Bank.partnerLeft).toHaveBeenCalledTimes(1)
  vi.setSystemTime(new Date('2026-12-28T10:01:00+01:00'))
  act(() => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(people()[1]).toBe('Allt sorterat'))
  await waitFor(() => expect(amount()).toHaveTextContent(/^224 kr/))
  expect(vi.mocked(Bank.partnerLeft).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(Store.listItemsDetailed).mock.invocationCallOrder[reads])
})

const title = () => document.querySelector('.ma-month-title h1')?.textContent
const choose = (name: string) => userEvent.click(screen.getByRole('radio', { name }))

it('"everything open" remembers the month it was chosen from, also after a look at another view', async () => {
  renderMonthEnd()
  await press(/^December 2026/)
  await press('Summan stämmer')
  await choose('Allt som är öppet')
  await waitFor(() => expect(amount()).toHaveTextContent(/^726 kr/))
  await userEvent.click(screen.getByRole('link', { name: /^Köp/ }))
  await userEvent.click(screen.getByRole('link', { name: /^Månaden/ }))
  if (!screen.queryByRole('radio', { name: 'Allt som är öppet' })) await press('Visa Gör upp')
  await choose('Bara december')
  await waitFor(() => expect(title()).toBe('December'))
  expect(screen.getByRole('button', { name: 'Gör upp december' })).toBeInTheDocument()
})

describe('going on after a month is settled', () => {
  let items: Item[], payments: Payment[]
  const matchMedia = window.matchMedia
  afterEach(() => { window.matchMedia = matchMedia })
  beforeEach(() => {
    // Without the movement, which takes a second and a half for every month.
    window.matchMedia = (query) => ({ ...matchMedia(query), matches: query.includes('reduced-motion: reduce') })
    items = [item('sep', '2026-09-10', 200, 'a'), item('okt', '2026-10-10', 300, 'a'), item('nov', '2026-11-10', 400, 'a')]
    payments = []
    vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult([...items]))
    vi.mocked(Store.listPayments).mockImplementation(async () => [...payments])
    vi.mocked(Store.settle).mockImplementation(async (draft) => {
      const payment = { ...draft, id: 'p' + payments.length, created_at: '2026-12-28T09:00:00Z' } as Payment
      payments = [payment, ...payments]
      items = items.map((row) => (draft.item_ids.includes(row.id) ? { ...row, paid: true, payment_id: payment.id } : row))
      return payment
    })
  })
  const settle = async (month: string) => {
    if (!screen.queryByRole('button', { name: `Gör upp ${month}` })) await press(/^(Gör upp utan att vänta|Summan stämmer)$/)
    await press(`Gör upp ${month}`)
    await screen.findByRole('heading', { name: new RegExp(`^${month} är uppgjord$`, 'i') }, { timeout: 4000 })
  }

  it('moves forward, and never back to a settled month where the other one has purchases left', async () => {
    vi.mocked(Bank.partnerLeft).mockResolvedValue({ '2026-09': 2, '2026-10': 1 })
    renderMonthEnd()
    await press(/^September 2026/)
    await settle('september')
    await press('Fortsätt med oktober')
    await settle('oktober')
    await press('Fortsätt med november')
    await settle('november')
    // September and October still have some of theirs, but are settled.
    expect(screen.queryByRole('button', { name: /^Fortsätt med/ })).not.toBeInTheDocument()
  })

  it('the same when what is left there is only to talk about', async () => {
    items = [...items, { ...item('lampa', '2026-09-20', 100, 'a'), pending: true }]
    renderMonthEnd()
    await press(/^September 2026/)
    await settle('september')
    await press('Fortsätt med oktober')
    await settle('oktober')
    expect(screen.getByRole('button', { name: /^Fortsätt med/ })).toHaveTextContent('november')
  })

  it('goes back to an earlier month that is not settled when there is no later one', async () => {
    renderMonthEnd()
    await waitFor(() => expect(title()).toBe('November'))
    await settle('november')
    expect(screen.getByRole('button', { name: /^Fortsätt med/ })).toHaveTextContent('september')
  })

  it('the next visit opens on a month that is not settled', async () => {
    items = [{ ...items[2], paid: true, payment_id: 'p9' }, { ...item('lampa', '2026-11-20', 100, 'a'), pending: true }, items[1]]
    renderMonthEnd()
    await waitFor(() => expect(title()).toBe('Oktober'))
  })
})
