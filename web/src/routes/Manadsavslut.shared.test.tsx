// @vitest-environment jsdom
// The month page's three steps, opened and closed at any time, and the shared step: what
// the other one has paid on a panel of its own, then what the user has paid, and that the
// two make the sum.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonIdentity, type PersonIdentityView } from '../components/usePersonIdentity'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, makeItem, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { amount, bankAccount, cloudResult, inboxRow, ME, openStep, openSteps, paidBy, pairs, press, renderMonthEnd, renderSorting, sortAs, status, step, toTalkAbout } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('../components/usePersonIdentity')
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    partnerLeft: vi.fn(), listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(),
    markInbox: vi.fn(), listDecidedInbox: vi.fn(async () => []), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const people = { a: { id: 'p-a', slot: 'a' as const, display_name: 'Alex', assigned_email: null }, b: { id: 'p-b', slot: 'b' as const, display_name: 'Sam', assigned_email: null } }
const signedIn = (self: 'a' | 'b' | null) => vi.mocked(usePersonIdentity).mockReturnValue({
  status: 'loaded', people: [people.a, people.b], myToolSlot: () => self, personFor: (_tool: string, slot: 'a' | 'b') => people[slot],
} as unknown as PersonIdentityView)

const settings = defaultSettings()
const SAM = [['Present', '449 kr'], ['Buss', '132 kr']]
const item = (id: string, day: string, enter_amount: number, fronted_by: 'a' | 'b', over: Partial<Item> = {}): Item =>
  ({ ...makeItem({ description: id, date_purchased: day, enter_amount, fronted_by, ...over }), id, created_at: day + 'T12:00:00Z', ...(over.paid ? { paid: true, payment_id: over.payment_id } : {}) }) as Item
let items: Item[], payments: Payment[]
/** Everything both have was asked for today. */
const checked = (id: string, by: 'a' | 'b', user_id: string) => bankAccount(id, 'Kort', by, { user_id, last_sync_at: '2026-12-28T08:00:00Z' })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T10:00:00+01:00'))
  signedIn('a')
  // A paid: 812 split 406, 300 of which 100 is A's and 20 is B's own 90 + 20 = 110, and a
  // refund of 120.50 split −60.25: B owes 455.75. B paid: 264 split 132, and 449 that is
  // all A's: A owes 581. So A owes B 125.25.
  items = [
    item('Mat', '2026-11-28', 812, 'a'), item('Buss', '2026-11-27', 264, 'b'), item('Present', '2026-11-29', 449, 'b', { split: false }),
    item('Lampa', '2026-11-29', 300, 'a', { personal_items: [{ person: 'a', amount: 100, note: '' }, { person: 'b', amount: 20, note: '' }] }),
    item('Retur', '2026-11-22', -120.5, 'a', { note: 'Fel storlek' }),
  ]
  payments = []
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult([...items]))
  vi.mocked(Store.listPayments).mockImplementation(async () => [...payments])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItem).mockImplementation(async (draft) => { const row = { ...draft, id: 'new', created_at: '2026-12-28T09:00:00Z' } as Item; items = [row, ...items]; return row })
  vi.mocked(Store.addItems).mockImplementation(async (drafts) => { const rows = drafts.map((d) => ({ ...d, id: 'new-' + d.description, created_at: '2026-12-28T09:00:00Z' }) as Item); items = [...rows, ...items]; return rows })
  vi.mocked(Store.updateItem).mockImplementation(async (id, patch) => { items = items.map((row) => (row.id === id ? { ...row, ...patch } : row)); return items.find((row) => row.id === id)! })
  vi.mocked(Store.removeItem).mockImplementation(async (id) => { items = items.filter((row) => row.id !== id); return items.length })
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.requireBankAccess).mockResolvedValue(undefined)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([checked('acc1', 'a', ME), checked('acc2', 'b', 'someone-else')])
  vi.mocked(Bank.partnerLeft).mockResolvedValue({ '2026-11': 3 })
  vi.mocked(Bank.listNewInbox).mockResolvedValue([])
  vi.mocked(Bank.markInbox).mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

const row = async (name: string) => waitFor(() => {
  const found = [...document.querySelectorAll<HTMLElement>('.ma-part li:not([inert]) .ma-row')].find((one) => one.querySelector('b')?.textContent === name)
  if (!found) throw new Error(`${name} is not there`)
  return found
})
const small = async (name: string) => (await row(name)).querySelector('small')!.textContent!.replace(/\s/g, ' ')
const openRow = async (name: string) => { await userEvent.click((await row(name)).querySelector('button')!); return within(await row(name)) }
const panel = () => document.querySelector<HTMLElement>('dialog.ma-dialog[open]')
/** Presses the name of a step. */
const title = (name: string) => userEvent.click([...document.querySelectorAll<HTMLElement>('.ma-step-title')].find((one) => one.querySelector('span')!.textContent === name)!)

describe('what is shared', () => {
  const alex = [['Lampa', '110 kr'], ['Mat', '406 kr'], ['Retur', '−60,25 kr']]

  it('shows the other one’s purchases on a panel, then the user’s own, and the two make the sum', async () => {
    renderMonthEnd()
    await waitFor(() => expect(paidBy('b')).toEqual({ title: 'Sam betalade', total: 'Du är skyldig 581 kr', highlighted: true, rows: SAM }))
    expect(paidBy('a')).toEqual({ title: 'Du betalade', total: 'Sam är skyldig 455,75 kr', highlighted: false, rows: alex })
    expect([...document.querySelectorAll<HTMLElement>('.ma-part')].map((part) => part.dataset.payer)).toEqual(['b', 'a'])
    expect(document.querySelector('.balance-label')).toHaveTextContent('Du är skyldig Sam')
    expect(amount()).toHaveTextContent(/^125,25 kr/)
    // How many the other one has left comes after the purchases.
    expect(await screen.findByText('3 till när Sam har sorterat dem.')).toBeInTheDocument()
    await waitFor(() => expect(status()).toBe('Sam har 3 kvar att sortera, så summan kan ändras.'))
  })

  it('is the other way round for the other one, with the same amounts', async () => {
    signedIn('b')
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([checked('acc2', 'b', ME), checked('acc1', 'a', 'someone-else')])
    renderMonthEnd()
    await waitFor(() => expect(paidBy('a')).toEqual({ title: 'Alex betalade', total: 'Du är skyldig 455,75 kr', highlighted: true, rows: alex }))
    expect(paidBy('b')).toEqual({ title: 'Du betalade', total: 'Alex är skyldig 581 kr', highlighted: false, rows: SAM })
    expect(document.querySelector('.balance-label')).toHaveTextContent('Alex är skyldig dig')
    expect(amount()).toHaveTextContent(/^125,25 kr/)
  })

  it('says how each was shared', async () => {
    renderMonthEnd()
    expect(await small('Mat')).toBe('28 nov · Hälften av 812 kr')
    expect(await small('Lampa')).toBe('29 nov · Del av 300 kr, något är personligt')
    expect(await small('Present')).toBe('29 nov · Du betalar allt')
    expect(await small('Retur')).toBe('22 nov · återbetalning, hälften av 120,50 kr · Fel storlek')
  })

  it('when it isn’t known who is signed in, both are named, and the card connected here tells whose panel it is', async () => {
    signedIn(null)
    const first = renderMonthEnd()
    await waitFor(() => expect(paidBy('b')).toMatchObject({ title: 'Sam betalade', total: 'Alex är skyldig 581 kr', highlighted: true }))
    expect(paidBy('a')).toMatchObject({ title: 'Alex betalade', total: 'Sam är skyldig 455,75 kr', highlighted: false })
    first.unmount()
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([])
    renderMonthEnd()
    await waitFor(() => expect([paidBy('a')?.highlighted, paidBy('b')?.highlighted]).toEqual([false, false]))
  })

  it('more refunds than purchases: the other one gets money back', async () => {
    items = [item('Retur', '2026-11-22', -120.5, 'a')]
    renderMonthEnd()
    await waitFor(() => expect(paidBy('a')).toMatchObject({ total: 'Sam får 60,25 kr' }))
    expect(document.querySelector('.balance-label')).toHaveTextContent('Du är skyldig Sam')
  })

  it('a long list shows the newest eight, and its total is of all', async () => {
    items = Array.from({ length: 12 }, (_, i) => item('Köp ' + (i + 1), `2026-11-${String(i + 1).padStart(2, '0')}`, 100, 'a'))
    renderMonthEnd()
    await waitFor(() => expect(paidBy('a')?.rows.map(([name]) => name)).toEqual(['Köp 12', 'Köp 11', 'Köp 10', 'Köp 9', 'Köp 8', 'Köp 7', 'Köp 6', 'Köp 5']))
    expect(paidBy('a')?.total).toBe('Sam är skyldig 600 kr')
    await press('Visa alla 12')
    await waitFor(() => expect(paidBy('a')?.rows).toHaveLength(12))
    await press('Visa färre')
    await waitFor(() => expect(paidBy('a')?.rows).toHaveLength(8))
  })
})

describe('changing one', () => {
  it('its choices and the pencil are in one row, and a choice is saved at once', async () => {
    renderMonthEnd()
    const mat = await openRow('Mat')
    const choices = within(await mat.findByRole('group', { name: 'Vem betalar för Mat?' })).getAllByRole('button')
    expect(choices.map((one) => one.textContent || one.getAttribute('aria-label'))).toEqual(['Dela lika', 'Sam betalar allt', 'Ta bort', 'Fråga senare', 'Redigera Mat'])
    expect(choices.map((one) => one.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', null])
    await userEvent.click(choices[1])
    await waitFor(() => expect(Store.updateItem).toHaveBeenCalledWith('Mat', { split: false, amount: 812, pending: false }))
    // 581 − (812 + 110 − 60.25) = −280.75.
    await waitFor(() => expect(amount()).toHaveTextContent(/^280,75 kr/))
    expect(document.querySelector('.balance-label')).toHaveTextContent('Sam är skyldig dig')
  })

  it('"Fråga senare" moves it to what is decided together, where it is decided', async () => {
    renderMonthEnd()
    await userEvent.click((await openRow('Buss')).getByRole('button', { name: 'Fråga senare' }))
    await waitFor(() => expect(toTalkAbout()).toEqual(['Buss']))
    await waitFor(() => expect(paidBy('b')).toMatchObject({ total: 'Du är skyldig 449 kr' }))
    await sortAs('Buss', 'Du betalar allt')
    await waitFor(() => expect(paidBy('b')).toMatchObject({ total: 'Du är skyldig 713 kr' }))
    expect(toTalkAbout()).toEqual([])
  })

  it('one that could not be saved is as it was, and the error is told', async () => {
    vi.mocked(Store.updateItem).mockRejectedValue(new TypeError('Failed to fetch'))
    renderMonthEnd()
    await userEvent.click((await openRow('Mat')).getByRole('button', { name: 'Sam betalar allt' }))
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
    expect(paidBy('a')).toMatchObject({ total: 'Sam är skyldig 455,75 kr' })
  })

  it('the pencil opens everything about it', async () => {
    renderMonthEnd()
    await userEvent.click((await openRow('Mat')).getByRole('button', { name: 'Redigera Mat' }))
    expect(within(panel()!).getByLabelText('Beskrivning')).toHaveValue('Mat')
  })

  it.each(['a', 'b'] as const)('one can add what one has paid for: %s is the payer from the start, in the month that is shown', async (self) => {
    signedIn(self)
    renderMonthEnd()
    await press('Lägg till något du har betalat')
    const form = within(panel()!)
    expect(form.getByLabelText('Datum')).toHaveValue('2026-11-30')
    await userEvent.type(form.getByLabelText('Beskrivning'), 'Loppis')
    await userEvent.type(form.getByLabelText('Debiterat belopp — minus för en återbetalning'), '300')
    await userEvent.click(form.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(Store.addItem).toHaveBeenCalledWith(expect.objectContaining({ description: 'Loppis', fronted_by: self, owed_by: self === 'a' ? 'b' : 'a', amount: 150, date_purchased: '2026-11-30' })))
    await waitFor(() => expect(paidBy(self)?.rows[0]).toEqual(['Loppis', '150 kr']))
  })
})

describe('the list of purchases to sort', () => {
  it('shows the choices of one at a time, and the next opens when it is answered', async () => {
    const shown = () => [...document.querySelectorAll<HTMLElement>('.ma-queue-list li:not([inert]) [aria-expanded="true"] b')].map((one) => one.textContent)
    // The newest is asked about first: it may be there already, and has another question.
    vi.mocked(Bank.listNewInbox).mockResolvedValue([
      inboxRow('r0', 'Mat', 812, { date_purchased: '2026-11-28' }),
      ...['Bio', 'Sko', 'Bok'].map((name, i) => inboxRow('r' + (i + 1), name, 100, { date_purchased: `2026-11-2${5 - i}` })),
    ])
    await renderSorting()
    await waitFor(() => expect(pairs()).toEqual(['Mat']))
    expect(shown()).toEqual(['Bio'])
    await sortAs('Bio', 'Dela lika')
    await waitFor(() => expect(shown()).toEqual(['Sko']))
    await sortAs('Bok', 'Delas inte')
    await waitFor(() => expect(shown()).toEqual(['Sko']))
    await userEvent.click(screen.getByRole('button', { name: /^Sko/ }))
    expect(shown()).toEqual([])
  })
})

describe('the steps', () => {
  it('each is opened and closed at any time: none, one or all of them', async () => {
    renderMonthEnd()
    await waitFor(() => expect(openSteps()).toEqual([2]))
    await title('Gemensamt')
    expect(openSteps()).toEqual([])
    for (const name of ['Gör upp', 'Sortera', 'Gemensamt']) await title(name)
    expect(openSteps()).toEqual([1, 2, 3])
    await title('Gör upp')
    expect(openSteps()).toEqual([1, 2])
  })

  it('one that is finished closes and the next opens; what the user has opened stays', async () => {
    vi.mocked(Bank.listNewInbox).mockResolvedValue([inboxRow('r1', 'Bio', 100, { date_purchased: '2026-11-15' })])
    renderMonthEnd()
    await waitFor(() => expect(openSteps()).toEqual([1]))
    await openStep('Gör upp')
    await press(/^Dela lika/)
    await waitFor(() => expect(step()).toBe(2))
    expect(openSteps()).toEqual([2, 3])
    // What was sorted is there to change.
    await openStep('Sortera')
    expect(await screen.findByRole('button', { name: /^Bio.*Dela$/ })).toBeInTheDocument()
  })

  it('a closed one says how many are left to sort', async () => {
    vi.mocked(Bank.listNewInbox).mockResolvedValue([inboxRow('r1', 'Bio', 100, { date_purchased: '2026-11-15' }), inboxRow('r2', 'Sko', 500, { date_purchased: '2026-11-15' })])
    renderMonthEnd()
    await waitFor(() => expect(openSteps()).toEqual([1]))
    await title('Sortera')
    expect(screen.getByRole('button', { name: /^Sortera\s*2 kvar$/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('"everything open" is only about what is settled: the steps stay as they are', async () => {
    items = [...items, item('El', '2026-12-01', 2000, 'b')]
    vi.mocked(Bank.listNewInbox).mockResolvedValue([inboxRow('r1', 'Bio', 100, { date_purchased: '2026-12-15' })])
    renderMonthEnd()
    await waitFor(() => expect(step()).toBe(2))
    await title('Gemensamt')
    await openStep('Gör upp')
    await userEvent.click(screen.getByRole('radio', { name: 'Allt som är öppet' }))
    await waitFor(() => expect(amount()).toHaveTextContent(/^1 125,25 kr/))
    // December has one to sort, which opens Sort when one goes there.
    expect(step()).toBe(1)
    expect(openSteps()).toEqual([3])
  })

  it('a name that was written is still there when the step has been closed', async () => {
    renderMonthEnd()
    await openStep('Gör upp')
    await press('Namn och anteckning')
    await userEvent.type(screen.getByLabelText(/^Anteckning/, { selector: '.ma-send-more input' }), 'Swish')
    await title('Gör upp')
    await waitFor(() => expect(document.querySelector('.ma-send-more')).toBeNull())
    await openStep('Gör upp')
    expect(await screen.findByLabelText(/^Anteckning/, { selector: '.ma-send-more input' })).toHaveValue('Swish')
  })

  it('a settled month has the same three, to look at', async () => {
    items = items.map((one) => ({ ...one, paid: true, payment_id: 'p1' }))
    payments = [{ id: 'p1', created_at: '2026-12-02T09:00:00Z', from_person: 'a', to_person: 'b', amount: 125.25, item_ids: items.map((one) => one.id), period_label: 'November 2026', note: '' } as Payment]
    vi.mocked(Bank.partnerLeft).mockResolvedValue({})
    renderMonthEnd()
    await waitFor(() => expect(openSteps()).toEqual([3]))
    expect(document.querySelector('.balance-label')).toHaveTextContent('Du betalade Sam')
    expect(screen.getByRole('heading', { name: 'November är uppgjord' }).nextSibling).toHaveTextContent('2 dec')
    await openStep('Gemensamt')
    expect(paidBy('b')).toMatchObject({ total: 'Du var skyldig 581 kr', rows: SAM })
    expect(document.querySelectorAll('.ma-part button')).toHaveLength(0)
  })
})
