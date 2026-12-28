// @vitest-environment jsdom
// Purchases from the bank in Månadsavslut: the check on opening, sorting one
// purchase at a time, undo, and every failure the user must be told about
// (AGENTS.md "writes, failures"). Both stores are mocked at the module boundary.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Bank from '../lib/bank-feed-store'
import { defaultSettings, makeItem, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { PersistenceError } from '../lib/persistence-error'
import { bankAccount, chosen, cloudResult, filled, fresh, group, hoursAgo, inBin, inboxRow, inDays, ME, press, purchase, renderMonthEnd, renderSorting, sortAs, sorting, takeBack, toast, toChoose } from '../test/monthEnd'
import { redirectTo } from './manadsavslut/redirect'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))
vi.mock('../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/bank-feed-store')>()
  return {
    ...actual,
    listBankAccounts: vi.fn(), currentUserId: vi.fn(), syncBanks: vi.fn(), listNewInbox: vi.fn(), requireBankAccess: vi.fn(), restoreInbox: vi.fn(), redecideInbox: vi.fn(),
    markInbox: vi.fn(), listDecidedInbox: vi.fn(async () => []), updateBankAccount: vi.fn(), listBanks: vi.fn(), startLink: vi.fn(), disconnectBank: vi.fn(),
  }
})

const settings = defaultSettings()
const WAITING = /^2 ?nya köp att gå igenom/
const SAVED_NOT_MARKED = 'Sparat, men banklistan kunde inte uppdateras'
const item = (id: string, over: Partial<Item>): Item => ({ ...makeItem(over), id, created_at: '2026-12-01T00:00:00Z' }) as Item

// Like the two tables: what is saved is read back, without `source`, which the cloud doesn't keep.
let cloud: Item[]
let inbox: Bank.InboxRow[]
let made: number

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  cloud = []; made = 0
  inbox = [inboxRow('r1', 'ICA Maxi', 249), inboxRow('r2', 'Webhallen', -50, { account_id: 'acc2', frontedBy: 'b' })]
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult(cloud.map(({ source: _source, ...row }) => ({ ...row, source: 'manual' }))))
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (drafts) => {
    const rows = drafts.map((draft) => ({ ...draft, id: 'i' + ++made, created_at: '2026-12-01T00:00:00Z' }) as Item)
    cloud = [...rows, ...cloud]
    return rows
  })
  vi.mocked(Store.removeItems).mockImplementation(async (ids) => { cloud = cloud.filter((row) => !ids.includes(row.id)); return ids.length })
  vi.mocked(Bank.currentUserId).mockResolvedValue(ME)
  vi.mocked(Bank.requireBankAccess).mockResolvedValue(undefined)
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a'), bankAccount('acc2', 'Kort 2', 'b')])
  vi.mocked(Bank.syncBanks).mockResolvedValue([{ id: 'acc1', inserted: 0, pending: 0, skipped: 0 }])
  vi.mocked(Bank.listNewInbox).mockImplementation(async () => [...inbox])
  vi.mocked(Bank.markInbox).mockImplementation(async (ids) => { inbox = inbox.filter((row) => !ids.includes(row.id)) })
  vi.mocked(Bank.restoreInbox).mockResolvedValue(undefined)
})

describe('checking the bank on opening', () => {
  const old = () => vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a', { last_sync_at: hoursAgo(7) })])

  it('asks by itself when that was long ago, shows the new ones, and says nothing', async () => {
    old()
    inbox = [inboxRow('r1', 'ICA Maxi', 249)]
    vi.mocked(Bank.syncBanks).mockImplementation(async () => {
      inbox = [...inbox, inboxRow('r3', 'Coop', 80)]
      return [{ id: 'acc1', inserted: 1, pending: 0, skipped: 0 }]
    })
    renderMonthEnd('sort')
    expect(await screen.findByRole('button', { name: /^2 ?nya köp att gå igenom/ })).toBeInTheDocument()
    expect(Bank.syncBanks).toHaveBeenCalledTimes(1)
    expect(toast()).toBe('')
    expect(screen.getByRole('link', { name: /Att sortera/ })).toHaveAccessibleName(/2 köp att sortera/)
  })

  it('does not ask when the bank was asked an hour ago; the button does', async () => {
    renderMonthEnd('sort')
    expect(await screen.findByRole('button', { name: WAITING })).toBeInTheDocument()
    expect(Bank.syncBanks).not.toHaveBeenCalled()
    await press('Kolla banken')
    await waitFor(() => expect(Bank.syncBanks).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Inga nya transaktioner')).toBeInTheDocument()
  })

  it('a check that fails is told in the box, not in a message, and is not tried again on the next visit', async () => {
    old()
    vi.mocked(Bank.syncBanks).mockRejectedValue(new Bank.BankFeedClientError('bank_unavailable'))
    const first = renderMonthEnd('sort')
    expect(await screen.findByText(/Banken svarar inte just nu/)).toHaveClass('ma-bank-error')
    expect(toast()).toBe('')
    expect(screen.getByRole('button', { name: WAITING })).toBeInTheDocument()
    first.unmount()

    renderMonthEnd('sort')
    expect(await screen.findByRole('button', { name: WAITING })).toBeInTheDocument()
    expect(Bank.syncBanks).toHaveBeenCalledTimes(1)
    await press('Kolla banken')
    await waitFor(() => expect(toast()).toMatch(/Banken svarar inte just nu/))
    expect(screen.getByRole('button', { name: 'Försök igen' })).toBeEnabled()
  })

  it('a card of the partner is theirs to check: the user is offered to connect their own', async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Partnerns kort', 'a', { user_id: 'someone-else', last_sync_at: null })])
    cloud = [item('x1', { description: 'Bio Rio', enter_amount: 300, date_purchased: '2026-11-01' })]
    renderMonthEnd('sort')
    expect(await screen.findByRole('button', { name: 'Koppla en bank' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kolla banken' })).not.toBeInTheDocument()
    expect(Bank.syncBanks).not.toHaveBeenCalled()
  })
})

describe('sorting', () => {
  it('saves the purchase with its card’s person and bank row, then marks the row', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    await sortAs('Webhallen', 'Person A får allt')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r2'], 'imported'))
    expect(vi.mocked(Store.addItems).mock.calls.flatMap(([drafts]) => drafts.map((d) => [d.source, d.fronted_by, d.owed_by, d.enter_amount, d.amount]))).toEqual([
      ['bank:r1', 'a', 'b', 249, 124.5], ['bank:r2', 'b', 'a', -50, -50],
    ])
    expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
  })

  it('"Delas inte" marks the row and saves nothing the partner could see', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Delas inte')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'dismissed'))
    expect(Store.addItems).not.toHaveBeenCalled()
    await waitFor(() => expect(fresh()).toEqual(['Webhallen']))
  })

  it('"Fråga senare" saves it as undecided, among those to talk about', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Fråga senare')
    await waitFor(() => expect(cloud).toHaveLength(1))
    expect(inBin('Fråga senare')).toBe(1)
    expect(vi.mocked(Store.addItems).mock.calls[0][0][0]).toMatchObject({ pending: true, source: 'bank:r1' })
    await press('Stäng och fortsätt senare')
    await waitFor(() => expect(group('Att prata om')).toEqual(['ICA Maxi']))
  })

  it('undo puts the purchase back: the row first, then the item is deleted', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    expect(fresh()).toEqual(['Webhallen'])
    expect(inBin('Delas')).toBe(1)
    await takeBack()
    await waitFor(() => expect(fresh()).toEqual(expect.arrayContaining(['ICA Maxi', 'Webhallen'])))
    expect(Bank.restoreInbox).toHaveBeenCalledWith(['r1'])
    expect(Store.removeItems).toHaveBeenCalledWith(['i1'])
    expect(inBin('Delas')).toBe(0)
    expect(vi.mocked(Bank.restoreInbox).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(Store.removeItems).mock.invocationCallOrder[0])
  })

  it('an undo that fails says so and leaves everything as it was', async () => {
    vi.mocked(Bank.restoreInbox).mockRejectedValue(new Bank.BankFeedClientError('network'))
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(cloud).toHaveLength(1))
    await takeBack()
    expect(await within(sorting()).findByText('Det gick inte att ångra. Försök igen.')).toBeInTheDocument()
    expect(Store.removeItems).not.toHaveBeenCalled()
    expect(fresh()).toEqual(['Webhallen'])
  })

  it('each answer is saved at once, and counts in the sum when the screen is closed', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(cloud).toHaveLength(1))
    expect(toChoose()).toEqual(['Webhallen'])
    expect(sorting().querySelector('.ma-screen-bar')).toHaveTextContent('1 kvar')
    await sortAs('Webhallen', 'Delas inte')
    const end = await screen.findByRole('heading', { name: 'Inget kvar att sortera' })
    expect(end.parentElement).toHaveTextContent(/Nu är Person B skyldig Person A för november125 kr/)
    // What went where, to change here too.
    expect(group('Delas')).toEqual(['ICA Maxi'])
    expect(await screen.findByRole('button', { name: 'ICA Maxi: Dela. Ändra' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Webhallen: Delas inte. Ändra' })).toBeInTheDocument()
    await userEvent.click(within(sorting()).getAllByRole('button', { name: 'Klar' })[0])
    expect(await screen.findByRole('heading', { name: 'Dina köp är sorterade' })).toBeInTheDocument()
  })

  it('choices from before that were never saved are filled in, and approved with one press', async () => {
    localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: ME, choices: { r1: 'split' } }))
    await renderSorting()
    await waitFor(() => expect(filled()).toEqual(['ICA Maxi']))
    expect(await chosen('ICA Maxi')).toBe('Dela')
    expect(toChoose()).toEqual(['Webhallen'])
    expect(Store.addItems).not.toHaveBeenCalled()
    await press('Stämmer')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
  })

  it('what another user chose on this device is not used', async () => {
    localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: 'someone-else', choices: { r1: 'split' } }))
    await renderSorting()
    await waitFor(() => expect(toChoose()).toHaveLength(2))
    expect(filled()).toEqual([])
  })

  it('what is filled in is saved with one press, and one undo takes it all back, as it was filled in', async () => {
    localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: ME, choices: { r1: 'split', r2: 'split' } }))
    await renderSorting()
    await waitFor(() => expect(filled()).toHaveLength(2))
    await sortAs('Webhallen', 'Delas inte')
    expect(Bank.markInbox).not.toHaveBeenCalled()
    await press('Stämmer, alla 2')
    expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
    await waitFor(() => expect(vi.mocked(Bank.markInbox).mock.calls).toEqual([[['r1'], 'imported'], [['r2'], 'dismissed']]))
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    await takeBack()
    await waitFor(() => expect(filled()).toHaveLength(2))
    expect(await chosen('Webhallen')).toBe('Delas inte')
    expect(cloud).toEqual([])
  })

  it('answers are taken back one at a time, the latest first, and the last one also after the screen is closed', async () => {
    inbox = [...inbox, inboxRow('r3', 'Coop', 80)]
    await renderSorting()
    const button = within(sorting()).getByRole('button', { name: 'Ångra' })
    expect(button).toBeDisabled()
    await sortAs('ICA Maxi', 'Dela')
    await sortAs('Webhallen', 'Dela')
    await sortAs('Coop', 'Dela')
    await waitFor(() => expect(cloud).toHaveLength(3))
    await takeBack()
    await waitFor(() => expect(toChoose()).toEqual(['Coop']))
    await takeBack()
    await waitFor(() => expect(toChoose()).toEqual(expect.arrayContaining(['Coop', 'Webhallen'])))
    expect(cloud.map((row) => row.description)).toEqual(['ICA Maxi'])

    await press('Stäng och fortsätt senare')
    expect(await screen.findByText('ICA Maxi: Dela', { selector: '.undo-toast *' })).toBeInTheDocument()
    await press('Ångra')
    await waitFor(() => expect(cloud).toEqual([]))
    expect(await screen.findByRole('button', { name: /^3 ?nya köp att gå igenom/ })).toBeInTheDocument()
  })

  it('one answered while an earlier one is still being saved is saved after it', async () => {
    const answers: (() => void)[] = []
    const save = vi.mocked(Store.addItems).getMockImplementation()!
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => { await new Promise<void>((resolve) => { answers.push(resolve) }); return save(drafts) })
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await sortAs('Webhallen', 'Dela')
    expect(fresh()).toEqual([])
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    await act(async () => answers[0]())
    await waitFor(() => expect(Store.addItems).toHaveBeenCalledTimes(2))
    await act(async () => answers[1]())
    await waitFor(() => expect(cloud).toHaveLength(2))
  })

  it('a label changed among those already sorted is saved, and "Ångra" at the top is no longer about it', async () => {
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    await press(/^1 ?Delas$/)
    await press('ICA Maxi: Dela. Ändra')
    vi.mocked(Store.updateItem).mockImplementation(async (id, patch) => { cloud = cloud.map((row) => (row.id === id ? { ...row, ...patch } : row)); return cloud.find((row) => row.id === id)! })
    await userEvent.click(within(await screen.findByRole('group', { name: /^Vem betalar för ICA Maxi/ })).getByRole('button', { name: 'Person B betalar allt' }))
    await waitFor(() => expect(cloud[0]).toMatchObject({ split: false, amount: 249 }))
    expect(document.querySelector('.ma-screen-bar .btn-quiet')).toBeDisabled()
  })

  it('"Ett i taget" shows one, takes the next when it is answered, and the choice of view is remembered', async () => {
    const first = renderMonthEnd('sort')
    await press(WAITING)
    const screenNow = within(sorting())
    expect(screenNow.getByRole('radio', { name: 'Ett i taget' })).toBeChecked()
    expect(await screenNow.findByRole('group', { name: /ICA Maxi/ })).toBeInTheDocument()
    await userEvent.click(screenNow.getByRole('button', { name: /^Dela lika/ }))
    await waitFor(() => expect(cloud.map((row) => row.description)).toEqual(['ICA Maxi']))
    expect(await screenNow.findByRole('group', { name: /Webhallen/ })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r2'], 'dismissed'))
    expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
    first.unmount()

    inbox = [inboxRow('r5', 'Coop', 80)]
    const second = await renderSorting() // changes to the list
    second.unmount()
    renderMonthEnd('sort')
    await press(/^1 ?nytt köp att gå igenom/)
    expect(within(sorting()).getByRole('radio', { name: 'Lista' })).toBeChecked()
  })

  it('a purchase that is pressed twice is saved once', async () => {
    let answer = () => {}
    const save = vi.mocked(Store.addItems).getMockImplementation()!
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => { await new Promise<void>((resolve) => { answer = resolve }); return save(drafts) })
    await renderSorting()
    const button = within(await purchase('ICA Maxi')).getByRole('button', { name: 'Dela' })
    act(() => { button.click(); button.click() })
    await waitFor(() => expect(Store.addItems).toHaveBeenCalled())
    await act(async () => answer())
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    expect(Store.addItems).toHaveBeenCalledTimes(1)
  })

  it('a purchase that could not be saved comes back, with the error, and its row is left alone', async () => {
    vi.mocked(Store.addItems).mockRejectedValue(new TypeError('Failed to fetch'))
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    // Told on the screen where the user is looking.
    expect(await within(sorting()).findByText(/Ingen anslutning/)).toBeInTheDocument()
    await waitFor(() => expect(toChoose()).toContain('ICA Maxi'))
    expect(inBin('Delas')).toBe(0)
    expect(within(sorting()).getByRole('button', { name: 'Ångra' })).toBeDisabled()
    expect(Bank.markInbox).not.toHaveBeenCalled()
    vi.mocked(Store.addItems).mockResolvedValue([])
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
  })

  it('one that could not be left out comes back, with the error', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    await renderSorting()
    await sortAs('ICA Maxi', 'Delas inte')
    expect(await within(sorting()).findByText('Köpet kunde inte lämnas utanför. Försök igen.')).toBeInTheDocument()
    await waitFor(() => expect(fresh()).toContain('ICA Maxi'))
  })

  it('saved but not marked: says so, never offers it again, and marks it on the next visit', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    const first = await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    expect(await screen.findByText(SAVED_NOT_MARKED)).toBeInTheDocument()
    expect(fresh()).toEqual(['Webhallen'])
    first.unmount()

    vi.mocked(Bank.markInbox).mockClear().mockResolvedValue(undefined)
    await renderSorting()
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    expect(fresh()).toEqual(['Webhallen'])
    expect(group('Redan med?')).toEqual([])
    expect(Store.addItems).toHaveBeenCalledTimes(1)
  })

  it('the same on another device, which can’t know: it asks whether it is already added', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    const first = await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    await screen.findByText(SAVED_NOT_MARKED)
    first.unmount()
    localStorage.clear()

    await renderSorting()
    await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
    expect(fresh()).toEqual(['Webhallen'])
  })

  it('offline: the purchase waits on this device, is not offered again, and its row is left alone', async () => {
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => {
      cloud = drafts.map((draft, i) => ({ ...draft, id: 'q' + i, created_at: '' }) as Item)
      throw new PersistenceError('offline', { queued: true })
    })
    vi.mocked(Store.listItemsDetailed).mockImplementation(async () => ({ ...cloudResult(cloud), source: 'cache', degraded: true }))
    await renderSorting()
    await sortAs('ICA Maxi', 'Dela')
    expect(await within(sorting()).findByText(/Ingen anslutning/)).toBeInTheDocument()
    await waitFor(() => expect(fresh()).toEqual(['Webhallen']))
    expect(group('Redan med?')).toEqual([])
    expect(Bank.markInbox).not.toHaveBeenCalled()
  })

  describe('one that looks like a saved purchase', () => {
    const twin = (id: string, over: Partial<Item> = {}) => item(id, { description: 'ICA Maxi', enter_amount: 249, date_purchased: '2026-11-28', fronted_by: 'a', ...over })
    const side = async (name: string) => within(await screen.findByRole('region', { name }))
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T10:00:00+01:00') })
      inbox = [inboxRow('r1', 'ICA Maxi', 249)]
      vi.mocked(Bank.listDecidedInbox).mockResolvedValue([])
    })
    afterEach(() => { vi.useRealTimers() })

    it('is shown beside it, with what is known about each, and nothing chosen', async () => {
      cloud = [twin('x1', { note: 'Julmat' })]
      await renderSorting()
      const bank = await side('Nytt från banken'), saved = await side('Finns redan')
      for (const one of [bank, saved]) { expect(one.getByText('ICA Maxi')).toBeInTheDocument(); expect(one.getByText(/249/)).toBeInTheDocument() }
      expect(bank.getByText('Räknas inte än')).toBeInTheDocument()
      expect(saved.getByText('Dela')).toBeInTheDocument()
      expect(saved.getByText(/^Person B är skyldig 124,50 kr/)).toBeInTheDocument()
      expect(saved.getByText('Tillagt 1 dec')).toBeInTheDocument()
      expect(saved.getByText('“Julmat”')).toBeInTheDocument()
      expect(await screen.findByText(/^Troligen samma köp/)).toBeInTheDocument()
      expect(Bank.markInbox).not.toHaveBeenCalled()
      await userEvent.click(saved.getByRole('button', { name: 'Visa köpet' }))
      expect(document.querySelector('dialog.ma-dialog[open]')).not.toBeNull()
    })

    it('"Samma köp" takes the pair away at once, and nothing is left to do', async () => {
      cloud = [twin('x1')]
      await renderSorting()
      await press(/^Samma köp/)
      await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'dismissed'))
      await waitFor(() => expect(screen.queryByRole('heading', { name: /^Redan med/ })).toBeNull())
      expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
      expect(Store.addItems).not.toHaveBeenCalled()
      expect(cloud).toHaveLength(1)
      // Said by mistake: it can be asked about again.
      expect(screen.getByRole('heading', { name: /^Fanns redan/ })).toBeInTheDocument()
      await press('Fråga igen om ICA Maxi')
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(Bank.restoreInbox).toHaveBeenCalledWith(['r1'])
      expect(within(sorting()).getByRole('button', { name: 'Ångra' })).toBeDisabled()
    })

    it('says that nothing new is left also when there is something to talk about', async () => {
      cloud = [twin('x1'), item('x2', { description: 'Present', enter_amount: 560, date_purchased: '2026-11-20', fronted_by: 'a', pending: true })]
      await renderSorting()
      await screen.findByRole('heading', { name: /^Redan med/ })
      expect(screen.queryByText('Alla nya köp är sorterade')).toBeNull()
      await press(/^Samma köp/)
      expect(await screen.findByRole('heading', { name: 'Inget kvar att sortera' })).toBeInTheDocument()
      expect(within(sorting()).getByText('Bara 1 kvar att prata om. Det kan vänta.')).toBeInTheDocument()
      await userEvent.click(within(sorting()).getAllByRole('button', { name: 'Klar' })[0])
      expect(await screen.findByRole('heading', { name: 'Alla nya köp är sorterade' })).toBeInTheDocument()
      expect(screen.getByText('Bara 1 kvar att prata om. Det kan vänta.')).toBeInTheDocument()
    })

    it('only that pair goes: what is filled in for the others is not saved with it', async () => {
      cloud = [twin('x1')]
      inbox = [inboxRow('r1', 'ICA Maxi', 249), inboxRow('r3', 'Webhallen', 80)]
      localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: ME, choices: { r3: 'split' } }))
      await renderSorting()
      await press(/^Samma köp/)
      await waitFor(() => expect(group('Redan med?')).toEqual([]))
      expect(filled()).toEqual(['Webhallen'])
      expect(vi.mocked(Bank.markInbox).mock.calls.flatMap(([ids]) => ids)).toEqual(['r1'])
      expect(Store.addItems).not.toHaveBeenCalled()
    })

    it('the pair comes back with "Ångra", and is asked about again', async () => {
      cloud = [twin('x1')]
      await renderSorting()
      await press(/^Samma köp/)
      await waitFor(() => expect(Bank.markInbox).toHaveBeenCalled())
      await takeBack()
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(Bank.restoreInbox).toHaveBeenCalledWith(['r1'])
      expect(Store.removeItems).not.toHaveBeenCalled()
      expect(JSON.stringify(localStorage)).not.toContain('exclude')
    })

    it('a pair that could not be left out comes back, with the error', async () => {
      cloud = [twin('x1')]
      vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
      await renderSorting()
      await press(/^Samma köp/)
      expect(await within(sorting()).findByText('Köpet kunde inte lämnas utanför. Försök igen.')).toBeInTheDocument()
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(screen.queryByText('Räknas en gång. Det från banken tas inte med.')).toBeNull()
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Inget kvar att sortera' })).toBeNull())
    })

    it('"Två olika köp" makes it a new one to choose for, also after a reload', async () => {
      cloud = [twin('x1')]
      const first = await renderSorting()
      await press(/^Två olika köp/)
      await waitFor(() => expect(fresh()).toEqual(['ICA Maxi']))
      expect(group('Redan med?')).toEqual([])
      first.unmount()
      await renderSorting()
      await waitFor(() => expect(fresh()).toEqual(['ICA Maxi']))
      await sortAs('ICA Maxi', 'Dela')
      await waitFor(() => expect(cloud).toHaveLength(2))
    })

    it('"Två olika köp" can be taken back too, and is asked about even when the shop has a last time', async () => {
      cloud = [twin('x1'), item('x3', { description: 'ICA Maxi', enter_amount: 90, date_purchased: '2026-10-10', fronted_by: 'a' })]
      await renderSorting()
      await press(/^Två olika köp/)
      await waitFor(() => expect(toChoose()).toEqual(['ICA Maxi']))
      expect(filled()).toEqual([])
      expect(await chosen('ICA Maxi')).toBeNull()
      await takeBack()
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(Bank.markInbox).not.toHaveBeenCalled()
    })

    it('is most likely a second purchase when the saved one came from another bank row', async () => {
      cloud = [twin('x1')]
      vi.mocked(Bank.listDecidedInbox).mockImplementation(async (state) => (state === 'imported' ? [{ ...inboxRow('old', 'ICA Maxi', 249), decided_at: hoursAgo(20) }] : []))
      await renderSorting()
      expect(await screen.findByText(/^Troligen två köp/)).toBeInTheDocument()
    })

    it('several that are most likely the same are answered with one press', async () => {
      cloud = [twin('x1'), twin('x2', { description: 'Coop' })]
      inbox = [inboxRow('r1', 'ICA Maxi', 249), inboxRow('r3', 'Coop', 249)]
      await renderSorting()
      await press('Samma köp, alla 2')
      await waitFor(() => expect(vi.mocked(Bank.markInbox).mock.calls.flatMap(([ids, state]) => (state === 'dismissed' ? ids : [])).sort()).toEqual(['r1', 'r3']))
      expect(Store.addItems).not.toHaveBeenCalled()
    })

    it('a choice made before the purchase was saved elsewhere doesn’t save it twice: it is asked about first', async () => {
      localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: ME, choices: { r1: 'split' } }))
      cloud = [twin('x1')]
      await renderSorting()
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(filled()).toEqual([])
      expect(screen.queryByRole('button', { name: /^Stämmer/ })).toBeNull()
      expect(Store.addItems).not.toHaveBeenCalled()
    })
  })

  it('two equal purchases on one day are two purchases', async () => {
    inbox = [inboxRow('r1', 'Kaffebaren', 45), inboxRow('r2', 'Kaffebaren', 45)]
    await renderSorting()
    await sortAs('Kaffebaren', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledTimes(2))
    expect(group('Redan med?')).toEqual([])
    // The shop has a last time now, but the other one stays where it was seen.
    expect(toChoose()).toEqual(['Kaffebaren'])
    expect(filled()).toEqual([])
    await sortAs('Kaffebaren', 'Dela')
    await waitFor(() => expect(cloud).toHaveLength(2))
  })
})

describe('a bank link that ends', () => {
  const bank = { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE' as const }
  const oneCard = (extra: Partial<Bank.BankAccount>, person: 'a' | 'b' = 'a') => vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', person, extra)])
  const RENEW = 'Förnya kopplingen till Kort 1'

  it('is told while the other card’s purchases still show, and goes straight to the bank', async () => {
    vi.mocked(Bank.listBankAccounts).mockResolvedValue([bankAccount('acc1', 'Kort 1', 'a'), bankAccount('acc2', 'Kort 2', 'b', bank)])
    vi.mocked(Bank.syncBanks).mockResolvedValue([{ id: 'acc1', inserted: 0, pending: 0, skipped: 0 }, { id: 'acc2', inserted: 0, pending: 0, skipped: 0, error: 'consent_expired' }])
    vi.mocked(Bank.startLink).mockResolvedValue('https://bank.example/auth')
    renderMonthEnd('sort')
    await press('Kolla banken')
    expect(await screen.findByText('Kopplingen till Kort 2 har gått ut')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: WAITING })).toBeInTheDocument()
    await press('Förnya kopplingen till Kort 2')
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
    expect(Bank.startLink).toHaveBeenCalledWith({ aspsp_name: 'Fiktiv Bank', country: 'SE', fronted_by: 'b' })
  })

  it('is told on the first view too, where a sum without the purchases would look complete', async () => {
    oneCard({ ...bank, consent_valid_until: inDays(-1) })
    renderMonthEnd()
    expect(await screen.findByText(/Kopplingen till Kort 1 har gått ut\./)).toBeInTheDocument()
    await press('Visa')
    expect(await screen.findByRole('button', { name: RENEW })).toBeInTheDocument()
  })

  it('is told 10 days ahead, but not 20, and not for the partner’s card', async () => {
    oneCard({ ...bank, consent_valid_until: inDays(10) })
    const first = renderMonthEnd('sort')
    expect(await screen.findByText(/^Bankkopplingen till Kort 1 går ut \d{1,2} [a-zé]+ \d{4}$/)).toBeInTheDocument()
    first.unmount()

    vi.mocked(Bank.listBankAccounts).mockResolvedValue([
      bankAccount('acc1', 'Kort 1', 'a', { consent_valid_until: inDays(20) }),
      bankAccount('acc2', 'Partnerns kort', 'b', { user_id: 'someone-else', consent_valid_until: inDays(3) }),
    ])
    renderMonthEnd('sort')
    await screen.findByRole('button', { name: 'Kolla banken' })
    expect(screen.queryByText(/Bankkopplingen till/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Förnya/ })).not.toBeInTheDocument()
  })

  it.each([
    ['network', 'Ingen anslutning. Försök igen.'],
    ['rate_limited', 'För många försök. Vänta en kvart och försök igen.'],
  ] as const)('a renewal that fails (%s) is told, and can be pressed again', async (code, text) => {
    oneCard({ ...bank, consent_valid_until: inDays(10) })
    vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError(code))
    renderMonthEnd('sort')
    await press(RENEW)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(redirectTo).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: RENEW })).toBeEnabled()
  })

  it('opens the bank picker when the bank is unknown, and a refused link is told with it still open', async () => {
    oneCard({ consent_valid_until: inDays(2) }, 'b')
    vi.mocked(Bank.listBanks).mockResolvedValue([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }])
    vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('rate_limited'))
    renderMonthEnd('sort')
    await press(RENEW)
    await userEvent.click(await screen.findByRole('button', { name: 'Fiktiv Bank' }))
    await press('Fortsätt till BankID')
    expect(await screen.findByText('För många försök. Vänta en kvart och försök igen.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fortsätt till BankID' })).toBeEnabled()
  })
})
