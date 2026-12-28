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
import { addChosen, bankAccount, chosen, cloudResult, fresh, group, hoursAgo, inboxRow, inDays, ME, press, ready, renderMonthEnd, sortAndAdd, sortAs, toast, toChoose } from '../test/monthEnd'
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
    await waitFor(() => expect(fresh()).toEqual(expect.arrayContaining(['ICA Maxi', 'Coop'])))
    expect(Bank.syncBanks).toHaveBeenCalledTimes(1)
    expect(toast()).toBe('')
    expect(screen.getByRole('link', { name: /Att sortera/ })).toHaveAccessibleName(/2 köp att sortera/)
  })

  it('does not ask when the bank was asked an hour ago; the button does', async () => {
    renderMonthEnd('sort')
    await waitFor(() => expect(fresh()).toHaveLength(2))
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
    expect(fresh()).toHaveLength(2)
    first.unmount()

    renderMonthEnd('sort')
    await waitFor(() => expect(fresh()).toHaveLength(2))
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
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    await sortAndAdd('Webhallen', 'Person A får allt')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r2'], 'imported'))
    expect(vi.mocked(Store.addItems).mock.calls.flatMap(([drafts]) => drafts.map((d) => [d.source, d.fronted_by, d.owed_by, d.enter_amount, d.amount]))).toEqual([
      ['bank:r1', 'a', 'b', 249, 124.5], ['bank:r2', 'b', 'a', -50, -50],
    ])
    expect(await screen.findByRole('heading', { name: 'Allt är sorterat' })).toBeInTheDocument()
  })

  it('"Delas inte" marks the row and saves nothing the partner could see', async () => {
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Delas inte')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'dismissed'))
    expect(Store.addItems).not.toHaveBeenCalled()
    await waitFor(() => expect(fresh()).toEqual(['Webhallen']))
  })

  it('"Fråga senare" saves it as undecided, among those to talk about', async () => {
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Fråga senare')
    await waitFor(() => expect(group('Att prata om')).toEqual(['ICA Maxi']))
    expect(vi.mocked(Store.addItems).mock.calls[0][0][0]).toMatchObject({ pending: true, source: 'bank:r1' })
  })

  it('undo puts the purchase back: the row first, then the item is deleted', async () => {
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    expect(await screen.findByText('ICA Maxi: Dela')).toBeInTheDocument()
    expect(fresh()).toEqual(['Webhallen'])
    await press('Ångra')
    await waitFor(() => expect(fresh()).toEqual(expect.arrayContaining(['ICA Maxi', 'Webhallen'])))
    expect(Bank.restoreInbox).toHaveBeenCalledWith(['r1'])
    expect(Store.removeItems).toHaveBeenCalledWith(['i1'])
    expect(vi.mocked(Bank.restoreInbox).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(Store.removeItems).mock.invocationCallOrder[0])
  })

  it('an undo that fails says so and leaves everything as it was', async () => {
    vi.mocked(Bank.restoreInbox).mockRejectedValue(new Bank.BankFeedClientError('network'))
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    await press('Ångra')
    expect(await screen.findByText('Det gick inte att ångra. Försök igen.')).toBeInTheDocument()
    expect(Store.removeItems).not.toHaveBeenCalled()
    expect(fresh()).toEqual(['Webhallen'])
  })

  it('nothing is saved before "Lägg till", and what was chosen is there after a reload', async () => {
    const first = renderMonthEnd('sort')
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(ready()).toEqual(['ICA Maxi']))
    expect(toChoose()).toEqual(['Webhallen'])
    expect(screen.getByRole('group', { name: 'Dina val' })).toHaveTextContent('1 delas · 1 kvar att välja')
    expect(screen.getByRole('group', { name: 'Dina val' })).toHaveTextContent(/Då är Person B skyldig Person A125 kr/)
    first.unmount()

    const second = renderMonthEnd('sort')
    await waitFor(() => expect(ready()).toEqual(['ICA Maxi']))
    expect(await chosen('ICA Maxi')).toBe('Dela')
    // The page of what is owed doesn't count it.
    second.unmount()
    renderMonthEnd()
    expect(await screen.findByText(/^2 nya från banken/)).toBeInTheDocument()
    expect(Store.addItems).not.toHaveBeenCalled()
    expect(Bank.markInbox).not.toHaveBeenCalled()
  })

  it('what another user chose on this device is not used', async () => {
    localStorage.setItem('hemma-month-end-choices', JSON.stringify({ user: 'someone-else', choices: { r1: 'split' } }))
    renderMonthEnd('sort')
    await waitFor(() => expect(toChoose()).toHaveLength(2))
    expect(ready()).toEqual([])
  })

  it('all that is chosen is saved with one press, and one undo takes it all back, with the choices', async () => {
    renderMonthEnd('sort')
    await sortAs('ICA Maxi', 'Dela')
    await sortAs('Webhallen', 'Delas inte')
    await press('Lägg till 2')
    expect(await screen.findByText('2 köp sorterade', { selector: '.undo-toast *' })).toBeInTheDocument()
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Bank.markInbox).mock.calls).toEqual([[['r1'], 'imported'], [['r2'], 'dismissed']])
    await waitFor(() => expect(group('Nyss sorterade')).toEqual(expect.arrayContaining(['ICA Maxi', 'Webhallen'])))
    await press('Ångra')
    await waitFor(() => expect(ready()).toHaveLength(2))
    expect(await chosen('Webhallen')).toBe('Delas inte')
    expect(cloud).toEqual([])
    expect(group('Nyss sorterade')).toEqual([])
  })

  it('a purchase that is pressed twice is saved once', async () => {
    let answer = () => {}
    const save = vi.mocked(Store.addItems).getMockImplementation()!
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => { await new Promise<void>((resolve) => { answer = resolve }); return save(drafts) })
    renderMonthEnd('sort')
    await sortAs('ICA Maxi', 'Dela')
    const add = screen.getByRole('button', { name: 'Lägg till 1' })
    act(() => { add.click(); add.click() })
    await waitFor(() => expect(Store.addItems).toHaveBeenCalled())
    await act(async () => answer())
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    expect(Store.addItems).toHaveBeenCalledTimes(1)
  })

  it('a purchase that could not be saved comes back, with the error, and its row is left alone', async () => {
    vi.mocked(Store.addItems).mockRejectedValue(new TypeError('Failed to fetch'))
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
    // Still chosen, so that "Lägg till" can be pressed again.
    await waitFor(() => expect(ready()).toEqual(['ICA Maxi']))
    expect(Bank.markInbox).not.toHaveBeenCalled()
    vi.mocked(Store.addItems).mockResolvedValue([])
    await addChosen()
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
  })

  it('one that could not be left out comes back, with the error', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Delas inte')
    expect(await screen.findByText('Köpet kunde inte lämnas utanför. Försök igen.')).toBeInTheDocument()
    await waitFor(() => expect(fresh()).toContain('ICA Maxi'))
  })

  it('saved but not marked: says so, never offers it again, and marks it on the next visit', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    const first = renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    expect(await screen.findByText(SAVED_NOT_MARKED)).toBeInTheDocument()
    expect(fresh()).toEqual(['Webhallen'])
    first.unmount()

    vi.mocked(Bank.markInbox).mockClear().mockResolvedValue(undefined)
    renderMonthEnd('sort')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'imported'))
    expect(fresh()).toEqual(['Webhallen'])
    expect(group('Redan med?')).toEqual([])
    expect(Store.addItems).toHaveBeenCalledTimes(1)
  })

  it('the same on another device, which can’t know: it asks whether it is already added', async () => {
    vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    const first = renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    await screen.findByText(SAVED_NOT_MARKED)
    first.unmount()
    localStorage.clear()

    renderMonthEnd('sort')
    await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
    expect(fresh()).toEqual(['Webhallen'])
  })

  it('offline: the purchase waits on this device, is not offered again, and its row is left alone', async () => {
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => {
      cloud = drafts.map((draft, i) => ({ ...draft, id: 'q' + i, created_at: '' }) as Item)
      throw new PersistenceError('offline', { queued: true })
    })
    vi.mocked(Store.listItemsDetailed).mockImplementation(async () => ({ ...cloudResult(cloud), source: 'cache', degraded: true }))
    renderMonthEnd('sort')
    await sortAndAdd('ICA Maxi', 'Dela')
    expect(await screen.findByText(/Ingen anslutning/)).toBeInTheDocument()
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
      renderMonthEnd('sort')
      const bank = await side('Nytt från banken'), saved = await side('Finns redan')
      for (const one of [bank, saved]) { expect(one.getByText('ICA Maxi')).toBeInTheDocument(); expect(one.getByText(/249/)).toBeInTheDocument() }
      expect(bank.getByText('Räknas inte än')).toBeInTheDocument()
      expect(saved.getByText('Dela')).toBeInTheDocument()
      expect(saved.getByText(/^Person B är skyldig 124,50 kr/)).toBeInTheDocument()
      expect(saved.getByText('Tillagt 1 dec')).toBeInTheDocument()
      expect(saved.getByText('“Julmat”')).toBeInTheDocument()
      expect(await screen.findByText(/^Troligen samma köp/)).toBeInTheDocument()
      // Both answers count at once, so there is nothing to add.
      expect(screen.queryByRole('group', { name: 'Dina val' })).toBeNull()
      expect(Bank.markInbox).not.toHaveBeenCalled()
      await userEvent.click(saved.getByRole('button', { name: 'Visa köpet' }))
      expect(document.querySelector('dialog.ma-dialog[open]')).not.toBeNull()
    })

    it('"Samma köp" takes the pair away at once, and nothing is left to do', async () => {
      cloud = [twin('x1')]
      renderMonthEnd('sort')
      await press(/^Samma köp/)
      await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledWith(['r1'], 'dismissed'))
      expect(await screen.findByText('ICA Maxi: Samma köp')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByRole('heading', { name: /^Redan med/ })).toBeNull())
      expect(await screen.findByRole('heading', { name: 'Allt är sorterat' })).toBeInTheDocument()
      expect(Store.addItems).not.toHaveBeenCalled()
      expect(cloud).toHaveLength(1)
    })

    it('says that nothing new is left also when there is something to talk about', async () => {
      cloud = [twin('x1'), item('x2', { description: 'Present', enter_amount: 560, date_purchased: '2026-11-20', fronted_by: 'a', pending: true })]
      renderMonthEnd('sort')
      await screen.findByRole('heading', { name: /^Redan med/ })
      expect(screen.queryByText('Alla nya köp är sorterade')).toBeNull()
      await press(/^Samma köp/)
      expect(await screen.findByRole('heading', { name: 'Alla nya köp är sorterade' })).toBeInTheDocument()
      expect(screen.getByText('Bara 1 kvar att prata om. Det kan vänta.')).toBeInTheDocument()
    })

    it('only that pair goes: what is chosen for the others is not saved with it', async () => {
      cloud = [twin('x1')]
      inbox = [inboxRow('r1', 'ICA Maxi', 249), inboxRow('r3', 'Webhallen', 80)]
      renderMonthEnd('sort')
      await sortAs('Webhallen', 'Dela')
      await press(/^Samma köp/)
      await waitFor(() => expect(group('Redan med?')).toEqual([]))
      expect(ready()).toEqual(['Webhallen'])
      expect(vi.mocked(Bank.markInbox).mock.calls.flatMap(([ids]) => ids)).toEqual(['r1'])
      expect(Store.addItems).not.toHaveBeenCalled()
      expect(screen.getByRole('group', { name: 'Dina val' })).toHaveTextContent('1 delas')
    })

    it('the pair comes back with "Ångra", and is asked about again', async () => {
      cloud = [twin('x1')]
      renderMonthEnd('sort')
      await press(/^Samma köp/)
      await screen.findByText('ICA Maxi: Samma köp')
      await press('Ångra')
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(Bank.restoreInbox).toHaveBeenCalledWith(['r1'])
      expect(Store.removeItems).not.toHaveBeenCalled()
      expect(JSON.stringify(localStorage)).not.toContain('exclude')
    })

    it('a pair that could not be left out comes back, with the error', async () => {
      cloud = [twin('x1')]
      vi.mocked(Bank.markInbox).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
      renderMonthEnd('sort')
      await press(/^Samma köp/)
      expect(await screen.findByText('Köpet kunde inte lämnas utanför. Försök igen.')).toBeInTheDocument()
      await waitFor(() => expect(group('Redan med?')).toEqual(['ICA Maxi']))
      expect(screen.queryByText('Räknas en gång. Det från banken tas inte med.')).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Allt är sorterat' })).toBeNull()
    })

    it('"Två olika köp" makes it a new one to choose for, also after a reload', async () => {
      cloud = [twin('x1')]
      const first = renderMonthEnd('sort')
      await press(/^Två olika köp/)
      await waitFor(() => expect(fresh()).toEqual(['ICA Maxi']))
      expect(group('Redan med?')).toEqual([])
      first.unmount()
      renderMonthEnd('sort')
      await waitFor(() => expect(fresh()).toEqual(['ICA Maxi']))
      await sortAndAdd('ICA Maxi', 'Dela')
      await waitFor(() => expect(cloud).toHaveLength(2))
    })

    it('is most likely a second purchase when the saved one came from another bank row', async () => {
      cloud = [twin('x1')]
      vi.mocked(Bank.listDecidedInbox).mockImplementation(async (state) => (state === 'imported' ? [{ ...inboxRow('old', 'ICA Maxi', 249), decided_at: hoursAgo(20) }] : []))
      renderMonthEnd('sort')
      expect(await screen.findByText(/^Troligen två köp/)).toBeInTheDocument()
    })

    it('several that are most likely the same are answered with one press', async () => {
      cloud = [twin('x1'), twin('x2', { description: 'Coop' })]
      inbox = [inboxRow('r1', 'ICA Maxi', 249), inboxRow('r3', 'Coop', 249)]
      renderMonthEnd('sort')
      await press('Samma köp, alla 2')
      expect(await screen.findByText('2 fanns redan och räknas en gång')).toBeInTheDocument()
      await waitFor(() => expect(vi.mocked(Bank.markInbox).mock.calls.flatMap(([ids, state]) => (state === 'dismissed' ? ids : [])).sort()).toEqual(['r1', 'r3']))
      expect(Store.addItems).not.toHaveBeenCalled()
    })

    it('a choice made before the purchase was saved elsewhere doesn’t save it twice: it is asked about first', async () => {
      const first = renderMonthEnd('sort')
      await sortAs('ICA Maxi', 'Dela')
      await waitFor(() => expect(ready()).toEqual(['ICA Maxi']))
      first.unmount()
      cloud = [twin('x1')]
      renderMonthEnd('sort')
      await waitFor(() => expect(group('Redan med?')).not.toEqual([]))
      expect(screen.queryByRole('group', { name: 'Dina val' })).toBeNull()
      expect(Store.addItems).not.toHaveBeenCalled()
    })
  })

  it('two equal purchases on one day are two purchases', async () => {
    inbox = [inboxRow('r1', 'Kaffebaren', 45), inboxRow('r2', 'Kaffebaren', 45)]
    renderMonthEnd('sort')
    await sortAndAdd('Kaffebaren', 'Dela')
    await waitFor(() => expect(Bank.markInbox).toHaveBeenCalledTimes(2))
    expect(group('Redan med?')).toEqual([])
    await sortAndAdd('Kaffebaren', 'Dela')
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
    expect(fresh()).toContain('ICA Maxi')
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
