// @vitest-environment jsdom
// Settling, and adding, changing and deleting a purchase: what is saved, how it is
// taken back, and that a failure is told where the user is looking.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, makeItem, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { PersistenceError } from '../lib/persistence-error'
import { cloudResult, group, press, renderMonthEnd, sortAs } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

const OFFLINE = 'Ingen anslutning. Ändringen sparades inte i molnet.'
const settings = defaultSettings()
let items: Item[]
let payments: Payment[]
const item = (id: string, over: Partial<Item>): Item => ({ ...makeItem({ date_purchased: '2026-11-20', ...over }), id, created_at: '2026-11-20T00:00:00Z' }) as Item

afterEach(() => { vi.useRealTimers() })
beforeEach(() => {
  vi.clearAllMocks()
  // The page begins with the month before today.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-03T10:00:00+01:00'))
  // A paid 240, B paid 100, both split: B owes 120 and A owes 50, so B owes 70.
  items = [item('i1', { description: 'Fiktiv mat', enter_amount: 240, fronted_by: 'a' }), item('i2', { description: 'Fiktiv buss', enter_amount: 100, fronted_by: 'b' })]
  payments = []
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult([...items]))
  vi.mocked(Store.listPayments).mockImplementation(async () => [...payments])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItem).mockImplementation(async (draft) => { const row = { ...draft, id: 'new' + items.length, created_at: '' } as Item; items = [row, ...items]; return row })
  vi.mocked(Store.removeItem).mockImplementation(async (id) => { items = items.filter((row) => row.id !== id); return items.length })
  vi.mocked(Store.updateItem).mockImplementation(async (id, patch) => { items = items.map((row) => (row.id === id ? { ...row, ...patch } : row)); return items.find((row) => row.id === id)! })
  vi.mocked(Store.settle).mockImplementation(async (draft) => {
    const payment = { ...draft, id: 'p1', created_at: '2026-12-01T00:00:00Z' } as Payment
    payments = [payment]
    items = items.map((row) => (draft.item_ids.includes(row.id) ? { ...row, paid: true, payment_id: 'p1' } : row))
    return payment
  })
  vi.mocked(Store.removePayment).mockImplementation(async () => { payments = []; items = items.map((row) => ({ ...row, paid: false, payment_id: null })); return 0 })
})

const panel = () => document.querySelector<HTMLElement>('dialog.ma-dialog[open]')
const inPanel = () => { const open = panel(); if (!open) throw new Error('No panel is open'); return within(open) }
const settleButton = () => screen.findByRole('button', { name: 'Gör upp november' })

describe('settling', () => {
  it('closes the month: the transfer is saved, all is even, and it is among the settled months', async () => {
    renderMonthEnd()
    await userEvent.click(await settleButton())
    expect(panel()!.querySelector('.settle-amount')).toHaveTextContent('70 kr')
    await userEvent.click(inPanel().getByRole('button', { name: 'Bekräfta uppgörelsen' }))
    await waitFor(() => expect(panel()).toBeNull())
    expect(Store.settle).toHaveBeenCalledWith(expect.objectContaining({ amount: 70, from_person: 'b', to_person: 'a', item_ids: ['i1', 'i2'] }))
    expect(await screen.findByRole('heading', { name: 'Helt jämnt' }, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /november 2026.*70 kr.*Person B betalade Person A/i })).toBeInTheDocument()
  })

  it('one month alone: the sum, the reasons and the panel are of it, and the other month is left to settle', async () => {
    // October: A paid 600, split, so B owes 300 more.
    items = [...items, item('i4', { description: 'Fiktiv soffa', enter_amount: 600, fronted_by: 'a', date_purchased: '2026-10-05' })]
    vi.mocked(Store.settle).mockImplementation(async (draft) => {
      const payment = { ...draft, id: 'p1', created_at: '2026-12-01T00:00:00Z' } as Payment
      payments = [payment]
      items = items.map((row) => (draft.item_ids.includes(row.id) ? { ...row, paid: true, payment_id: 'p1' } : row))
      return payment
    })
    renderMonthEnd()
    const amount = () => document.querySelector('.balance-amount')
    await waitFor(() => expect(amount()).toHaveTextContent(/^70 kr/))
    const month = screen.getByLabelText<HTMLSelectElement>('Månad')
    await userEvent.selectOptions(month, 'all')
    await waitFor(() => expect(amount()).toHaveTextContent('370 kr'))
    expect([...month.options].map((option) => option.textContent)).toEqual(['Alla månader', 'November 2026', 'Oktober 2026'])

    await userEvent.selectOptions(month, '2026-10')
    await waitFor(() => expect(amount()).toHaveTextContent('300 kr'))
    expect(screen.getByText(/^2 köp i andra månader\./)).toBeInTheDocument()
    expect(screen.queryByText(/Fiktiv mat/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Gör upp oktober' }))
    expect(panel()!.querySelector('.settle-amount')).toHaveTextContent('300 kr')
    await userEvent.click(inPanel().getByRole('button', { name: 'Bekräfta uppgörelsen' }))
    await waitFor(() => expect(Store.settle).toHaveBeenCalledWith(expect.objectContaining({ amount: 300, item_ids: ['i4'], period_label: 'Oktober 2026' })))
    // November is still open, and shown again.
    await waitFor(() => expect(amount()).toHaveTextContent(/^70 kr/), { timeout: 4000 })
    expect(await settleButton()).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Helt jämnt' })).not.toBeInTheDocument()
  })

  it('undo opens the month again', async () => {
    renderMonthEnd()
    await userEvent.click(await settleButton())
    await userEvent.click(inPanel().getByRole('button', { name: 'Bekräfta uppgörelsen' }))
    await press('Ångra')
    await waitFor(() => expect(Store.removePayment).toHaveBeenCalledWith('p1'))
    expect(await settleButton()).toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('.balance-amount')).toHaveTextContent('70 kr'))
  })

  it('a failure is told in the panel, which stays open, and nothing looks settled', async () => {
    vi.mocked(Store.settle).mockRejectedValue(new TypeError('Failed to fetch'))
    renderMonthEnd()
    await userEvent.click(await settleButton())
    await userEvent.click(inPanel().getByRole('button', { name: 'Bekräfta uppgörelsen' }))
    expect(await inPanel().findByText(OFFLINE)).toBeInTheDocument()
    expect(inPanel().getByRole('button', { name: 'Bekräfta uppgörelsen' })).toBeEnabled()
    expect(document.querySelector('.balance-amount')).toHaveTextContent('70 kr')
    expect(screen.queryByRole('heading', { name: 'Helt jämnt' })).not.toBeInTheDocument()
  })
})

describe('a purchase', () => {
  const openItem = async (name: RegExp) => { renderMonthEnd('purchases'); await userEvent.click(await screen.findByRole('button', { name })) }

  it('a change that could not be saved is told in the panel, which keeps what was typed', async () => {
    vi.mocked(Store.updateItem).mockRejectedValue(new TypeError('Failed to fetch'))
    await openItem(/^Fiktiv mat(?!:)/)
    const name = inPanel().getByLabelText('Beskrivning')
    await userEvent.clear(name)
    await userEvent.type(name, 'Annan butik')
    await userEvent.click(inPanel().getByRole('button', { name: 'Spara' }))
    expect(await inPanel().findByText(OFFLINE)).toBeInTheDocument()
    expect(inPanel().getByLabelText('Beskrivning')).toHaveValue('Annan butik')
  })

  it('a new one that waits on this device closes the panel, so that it is not saved twice', async () => {
    vi.mocked(Store.addItem).mockRejectedValue(new PersistenceError('offline', { queued: true }))
    renderMonthEnd('purchases')
    await press('Lägg till')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Köp' }))
    await userEvent.type(inPanel().getByLabelText('Debiterat belopp — minus för en återbetalning'), '50')
    await userEvent.click(inPanel().getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(panel()).toBeNull())
    expect(screen.getByText(OFFLINE)).toBeInTheDocument()
    expect(Store.addItem).toHaveBeenCalledTimes(1)
  })

  it('is deleted at once and can be brought back', async () => {
    await openItem(/^Fiktiv mat(?!:)/)
    await userEvent.click(inPanel().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(panel()).toBeNull())
    expect(Store.removeItem).toHaveBeenCalledWith('i1')
    await press('Ångra')
    expect(await screen.findByRole('button', { name: /^Fiktiv mat(?!:)/ })).toBeInTheDocument()
    expect(Store.addItem).toHaveBeenCalledWith(expect.objectContaining({ description: 'Fiktiv mat', enter_amount: 240, amount: 120, fronted_by: 'a', owed_by: 'b' }))
  })

  it('a deletion that fails is told in the panel', async () => {
    vi.mocked(Store.removeItem).mockRejectedValue(new TypeError('Failed to fetch'))
    await openItem(/^Fiktiv mat(?!:)/)
    await userEvent.click(inPanel().getByRole('button', { name: 'Ta bort' }))
    expect(await inPanel().findByText(OFFLINE)).toBeInTheDocument()
  })

  it('"ask later" is not in the balance until it is decided, and undo makes it undecided again', async () => {
    items = [...items, item('i3', { description: 'Fiktiv lampa', enter_amount: 400, fronted_by: 'a', pending: true })]
    renderMonthEnd('sort')
    await waitFor(() => expect(group('Att prata om')).toEqual(['Fiktiv lampa']))
    // Gone at once from the list of those to talk about.
    await sortAs('Fiktiv lampa', 'Dela')
    await waitFor(() => expect(Store.updateItem).toHaveBeenCalledWith('i3', { split: true, amount: 200, pending: false }))
    await waitFor(() => expect(group('Att prata om')).toEqual([]))
    expect(await screen.findByText('Fiktiv lampa: Dela')).toBeInTheDocument()
    await press('Ångra')
    await waitFor(() => expect(Store.updateItem).toHaveBeenLastCalledWith('i3', { split: true, amount: 200, pending: true }))
    await waitFor(() => expect(group('Att prata om')).toEqual(['Fiktiv lampa']))
  })
})
