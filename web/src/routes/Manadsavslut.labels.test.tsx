// @vitest-environment jsdom
// The label of a purchase, pressed to change it afterwards: what is saved and in
// which order, undo, and that a failure is told and changes nothing. And what the
// purchases were for, on the first view.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { bankAccount, cloudResult, inboxRow, ME, press, renderMonthEnd } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    partnerLeft: vi.fn(async () => ({})), listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(),
    markInbox: vi.fn(), redecideInbox: vi.fn(), listDecidedInbox: vi.fn(), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
const item = (id: string, over: Partial<Item>): Item => ({ ...makeItem({ date_purchased: '2026-11-20', fronted_by: 'a', ...over }), id, created_at: '2026-11-20T00:00:00Z' }) as Item
let cloud: Item[]
/** The user's own bank rows, and what each became. */
let rows: (Bank.DecidedRow & { state: 'new' | 'imported' | 'dismissed' })[]
let order: string[]

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  order = []
  cloud = [
    item('i1', { description: 'Hemköp', enter_amount: 240 }),
    item('i2', { description: 'Kontant loppis', enter_amount: 100 }),
    item('i3', { description: 'Vattenfall', enter_amount: 800, date_purchased: '2026-10-20', paid: true, payment_id: 'p1' }),
  ]
  const row = (id: string, name: string, charge: number, state: 'new' | 'imported' | 'dismissed') => ({ ...inboxRow(id, name, charge, { date_purchased: '2026-11-20' }), decided_at: '2026-11-21T08:00:00Z', state })
  rows = [row('r1', 'Hemköp', 240, 'imported'), row('r2', 'Gåva till Kim', 560, 'dismissed'), row('r3', 'Coop', 80, 'new')]
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  // The cloud doesn't keep `source`.
  vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult(cloud.map((one) => ({ ...one, source: 'manual' }))))
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  const add = (draft: object) => { const saved = { ...draft, id: 'n' + (cloud.length + 1), created_at: '' } as Item; cloud = [saved, ...cloud]; order.push('add'); return saved }
  vi.mocked(Store.addItem).mockImplementation(async (draft) => add(draft))
  vi.mocked(Store.addItems).mockImplementation(async (drafts) => drafts.map(add))
  vi.mocked(Store.removeItem).mockImplementation(async (id) => { cloud = cloud.filter((one) => one.id !== id); order.push('remove'); return cloud.length })
  vi.mocked(Store.removeItems).mockImplementation(async (ids) => { cloud = cloud.filter((one) => !ids.includes(one.id)); order.push('remove'); return ids.length })
  vi.mocked(Store.updateItem).mockImplementation(async (id, patch) => { cloud = cloud.map((one) => (one.id === id ? { ...one, ...patch } : one)); return cloud.find((one) => one.id === id)! })
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.requireBankAccess).mockResolvedValue(undefined)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a')])
  vi.mocked(Bank.listNewInbox).mockImplementation(async () => rows.filter((one) => one.state === 'new'))
  vi.mocked(Bank.listDecidedInbox).mockImplementation(async (state) => rows.filter((one) => one.state === state))
  vi.mocked(Bank.redecideInbox).mockImplementation(async (id, state) => { rows = rows.map((one) => (one.id === id ? { ...one, state } : one)); order.push(state) })
})

const labels = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>('.ma-labelled li:not([inert]) [data-row]')]
  .map((row) => [row.querySelector('b')!.textContent, row.querySelector('.ma-label')!.textContent]))
const all = { Coop: 'Att välja', Hemköp: 'Dela', 'Kontant loppis': 'Dela', 'Gåva till Kim': 'Delas inte', Vattenfall: 'Uppgjort' }
const open = async () => { renderMonthEnd('purchases'); await waitFor(() => expect(labels()).toEqual(all)) }
const relabel = async (name: string, from: string, to: string) => {
  await press(`${name}: ${from}. Ändra`)
  await userEvent.click(within(await screen.findByRole('group', { name: `Vem betalar för ${name}?` })).getByRole('button', { name: to }))
}
const stateOf = (id: string) => rows.find((row) => row.id === id)!.state

describe('the labels', () => {
  it('say what every purchase is, and one kind can be shown alone', async () => {
    await open()
    await press(/^Delas inte\s?1$/)
    await waitFor(() => expect(labels()).toEqual({ 'Gåva till Kim': 'Delas inte' }))
    expect(screen.getByText(/^Bara du ser dem\./)).toBeInTheDocument()
    await press(/^Delas\s?2$/)
    await waitFor(() => expect(labels()).toEqual({ Hemköp: 'Dela', 'Kontant loppis': 'Dela' }))
    // One that is settled can't be changed here.
    expect(screen.queryByRole('button', { name: /^Vattenfall: / })).not.toBeInTheDocument()
  })

  it('one month can be shown alone, together with a kind, and the counts follow', async () => {
    await open()
    const month = screen.getByLabelText<HTMLSelectElement>('Månad')
    const options = () => [...month.options].map((option) => option.textContent)
    expect(options()).toEqual(['Alla månader', 'November 2026 (4)', 'Oktober 2026 (1)'])
    await userEvent.selectOptions(month, '2026-10')
    await waitFor(() => expect(labels()).toEqual({ Vattenfall: 'Uppgjort' }))
    expect(screen.getByRole('button', { name: /^Alla\s?1$/ })).toBeInTheDocument()
    // Nothing of that kind that month, so it isn't offered.
    expect(screen.queryByRole('button', { name: /^Delas inte/ })).not.toBeInTheDocument()

    await userEvent.selectOptions(month, '2026-11')
    await press(/^Delas\s?2$/)
    await waitFor(() => expect(labels()).toEqual({ Hemköp: 'Dela', 'Kontant loppis': 'Dela' }))
    expect(options()).toEqual(['Alla månader', 'November 2026 (2)'])
    await userEvent.selectOptions(screen.getByLabelText('Vem som betalade'), 'b')
    expect(screen.getByText('Inget här.')).toBeInTheDocument()
    // Still said which month it is.
    expect(month).toHaveDisplayValue('November 2026 (0)')
    // Kept when another view has been looked at.
    await userEvent.click(screen.getByRole('link', { name: /^Utgifter/ }))
    await userEvent.click(screen.getByRole('link', { name: /^Köp/ }))
    expect(await screen.findByLabelText('Månad')).toHaveDisplayValue('November 2026 (0)')
  })

  it('an undecided one leads to where it is decided', async () => {
    await open()
    await press('Välj för Coop')
    expect(within(await screen.findByRole('group', { name: 'Köp att sortera' })).getByRole('group', { name: /Coop/ })).toBeInTheDocument()
  })

  it('change who pays, with undo', async () => {
    await open()
    await relabel('Hemköp', 'Dela', 'Person B betalar allt')
    expect(Store.updateItem).toHaveBeenCalledWith('i1', { split: false, amount: 240, pending: false })
    await waitFor(() => expect(labels().Hemköp).toBe('Person B betalar allt'))
    await press('Ångra')
    await waitFor(() => expect(labels()).toEqual(all))
  })

  it('"Delas inte" takes a purchase from the bank away from the partner and keeps it for the user; undo shares it again', async () => {
    await open()
    await relabel('Hemköp', 'Dela', 'Delas inte')
    await waitFor(() => expect(labels().Hemköp).toBe('Delas inte'))
    expect(order).toEqual(['dismissed', 'remove'])
    expect(cloud.map((one) => one.id)).not.toContain('i1')
    await press('Ångra')
    await waitFor(() => expect(labels()).toEqual(all))
    expect(stateOf('r1')).toBe('imported')
    expect(cloud.filter((one) => one.description === 'Hemköp')).toHaveLength(1)
  })

  it('one that never came from this user’s bank is deleted instead', async () => {
    await open()
    await relabel('Kontant loppis', 'Dela', 'Ta bort')
    await waitFor(() => expect(labels()).not.toHaveProperty('Kontant loppis'))
    expect(Store.removeItem).toHaveBeenCalledWith('i2')
    expect(Bank.redecideInbox).not.toHaveBeenCalled()
  })

  it('one that was not shared can be shared after all; undo takes it back', async () => {
    await open()
    await relabel('Gåva till Kim', 'Delas inte', 'Dela')
    await waitFor(() => expect(labels()['Gåva till Kim']).toBe('Dela'))
    expect(order).toEqual(['add', 'imported'])
    expect(cloud[0]).toMatchObject({ enter_amount: 560, amount: 280, owed_by: 'b' })
    await press('Ångra')
    await waitFor(() => expect(labels()).toEqual(all))
    expect(stateOf('r2')).toBe('dismissed')
    expect(cloud).toHaveLength(3)
  })
})

describe('a label that could not be changed', () => {
  it('to "Delas inte": says so, and the purchase is still shared', async () => {
    vi.mocked(Bank.redecideInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    await open()
    await relabel('Hemköp', 'Dela', 'Delas inte')
    expect(await screen.findByText('Köpet kunde inte lämnas utanför. Försök igen.')).toBeInTheDocument()
    expect(Store.removeItem).not.toHaveBeenCalled()
    expect(labels()).toEqual(all)
  })

  it('when the item can’t be removed, its bank row is put back', async () => {
    vi.mocked(Store.removeItem).mockRejectedValue(new TypeError('Failed to fetch'))
    await open()
    await relabel('Hemköp', 'Dela', 'Delas inte')
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
    await waitFor(() => expect(stateOf('r1')).toBe('imported'))
    await waitFor(() => expect(labels()).toEqual(all))
  })

  it('to shared: says so, and it stays the user’s own', async () => {
    vi.mocked(Store.addItems).mockRejectedValue(new TypeError('Failed to fetch'))
    await open()
    await relabel('Gåva till Kim', 'Delas inte', 'Dela')
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
    expect(Bank.redecideInbox).not.toHaveBeenCalled()
    expect(labels()).toEqual(all)
  })

  it('is told when the user’s own purchases can’t be read, and they can be asked for again', async () => {
    const read = vi.mocked(Bank.listDecidedInbox).getMockImplementation()!
    vi.mocked(Bank.listDecidedInbox).mockRejectedValue(new Bank.BankFeedClientError('network'))
    renderMonthEnd('purchases')
    expect(await screen.findByText(/^Köp som du inte delar kan inte visas just nu\./)).toBeInTheDocument()
    vi.mocked(Bank.listDecidedInbox).mockImplementation(read)
    await press('Försök igen')
    await waitFor(() => expect(labels()).toEqual(all))
    expect(screen.queryByText(/^Köp som du inte delar kan inte visas/)).not.toBeInTheDocument()
  })
})

describe('what it was for', () => {
  it('says the kinds and their amounts, and shows and opens the purchases of one', async () => {
    renderMonthEnd()
    await press('Visa Kolla')
    const groceries = await screen.findByRole('button', { name: /^Matvaror/ })
    expect(groceries).toHaveTextContent('Hemköp')
    expect(groceries).toHaveTextContent('120 kr')
    // Settled ones are not in it.
    expect(screen.queryByText('Vattenfall')).not.toBeInTheDocument()
    await userEvent.click(groceries)
    expect(groceries).toHaveAttribute('aria-expanded', 'true')
    await press(/^Hemköp 20 nov/)
    expect(within(document.querySelector<HTMLElement>('dialog.ma-dialog[open]')!).getByLabelText('Beskrivning')).toHaveValue('Hemköp')
  })
})

describe('spending', () => {
  it('"I år" sums the calendar year', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00+01:00') })
    try {
      cloud = [...cloud, item('i9', { description: 'Fiktiv soffa', enter_amount: 5000, date_purchased: '2025-12-31' }), item('i8', { description: 'Hemköp', enter_amount: 60, date_purchased: '2026-01-01' })]
      renderMonthEnd('spending')
      const total = () => screen.getByRole('heading', { name: 'Gemensamma utgifter' }).parentElement!.textContent!.replace(/\s/g, '')
      await waitFor(() => expect(total()).toContain('6200kr'))
      await userEvent.click(screen.getByRole('radio', { name: 'I år' }))
      await waitFor(() => expect(total()).toContain('1200kr'))
      await userEvent.click(screen.getByRole('radio', { name: 'Denna månad' }))
      expect(await screen.findByText('Inga utgifter i den här perioden.')).toBeInTheDocument()
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })
})
