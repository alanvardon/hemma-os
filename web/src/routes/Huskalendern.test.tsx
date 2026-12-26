// @vitest-environment jsdom
// Plan 157 — Huskalendern renders in English and Swedish; the stored category
// values stay Swedish, only their labels translate.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider, useLang } from '../components/LanguageProvider'
import type { BankAccount } from '../lib/bank-feed-store'
import * as Bank from '../lib/bank-feed-store'
import { addDaysISO, todayISO } from '../lib/date'
import * as Mortgage from '../lib/mortgage-store'
import type { Lang } from '../lib/i18n/lang'
import { reportRead } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import * as Store from '../lib/huskalendern-store'
import Huskalendern from './Huskalendern'

vi.mock('../lib/huskalendern-store')
vi.mock('../lib/mortgage-store', () => ({
  listMortgages: vi.fn(), listLoanParts: vi.fn(), listRatePeriods: vi.fn(), listPayments: vi.fn(),
}))
vi.mock('../lib/bank-feed-store', () => ({ listBankAccounts: vi.fn(), currentUserId: vi.fn() }))
// Mutable so a test can name the two people; reset in beforeEach.
const identity = vi.hoisted(() => ({
  value: { myPerson: null as { id: string; display_name: string } | null, people: [] as { id: string; display_name: string }[] },
}))
vi.mock('../components/usePersonIdentity', () => ({ usePersonIdentity: () => identity.value }))
vi.mock('../lib/version', () => ({ reloadApp: vi.fn() }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('../components/ThemeToggle', () => ({ default: () => null }))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.mocked(Store.listItems).mockResolvedValue([])
  vi.mocked(Mortgage.listMortgages).mockResolvedValue([])
  vi.mocked(Mortgage.listLoanParts).mockResolvedValue([])
  vi.mocked(Mortgage.listRatePeriods).mockResolvedValue([])
  vi.mocked(Mortgage.listPayments).mockResolvedValue([])
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([])
  vi.mocked(Bank.currentUserId).mockResolvedValue('user-a')
  identity.value = { myPerson: null, people: [] }
})

const renderPage = (lang: Lang) =>
  render(<LanguageProvider initial={lang}><MemoryRouter><Huskalendern /></MemoryRouter></LanguageProvider>)

describe('Huskalendern bilingual copy (plan 157)', () => {
  it('shows the English empty state', async () => {
    renderPage('en')
    expect(await screen.findByText("The house's memory, in one place")).toBeTruthy()
    expect(screen.getByText('Drain flushing')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy()
    expect(screen.queryByText('Avloppsspolning')).toBeNull()
    await waitFor(() => expect(document.title).toBe('House calendar — Hemma·OS'))
  })

  it('shows the Swedish empty state unchanged', async () => {
    renderPage('sv')
    expect(await screen.findByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.getByText('Avloppsspolning')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lägg till' })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Huskalendern — Hemma·OS'))
  })

  it('translates timeline rows and the dialog in English', async () => {
    const today = new Date()
    const iso = (d: Date) => d.toISOString().slice(0, 10)
    const soon = new Date(today.getTime() + 10 * 86400000)
    vi.mocked(Store.listItems).mockResolvedValue([
      { id: '1', created_at: '', type: 'contract', title: 'Elavtal', category: 'avtal', date: iso(soon), cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
    ] as never)
    renderPage('en')
    expect(await screen.findByText(/^Needs attention \(1\)$/)).toBeTruthy()
    expect(screen.getAllByText('in 10 days').length).toBeGreaterThan(0)
    expect(screen.getByText('Expires')).toBeTruthy()
    expect(screen.queryByText(/Behöver/)).toBeNull()
  })
})

describe('Huskalendern when the household cannot be read (plan 204)', () => {
  const answer = (source: 'cloud' | 'failed', items: unknown[] = []) => async () => {
    reportRead('house_items', source)
    return items as never
  }
  afterEach(() => { reportRead('house_items', 'cloud'); vi.mocked(reloadApp).mockClear() })

  it('says so instead of offering the examples, until a later read is good', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed'))
    renderPage('sv')
    expect(await screen.findByText('Kunde inte hämta Huskalendern.')).toBeTruthy()
    expect(screen.queryByText('Husets minne, på ett ställe')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Avloppsspolning' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)

    act(() => { reportRead('house_items', 'cloud') })
    expect(screen.getByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it('says it in English', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed'))
    renderPage('en')
    expect(await screen.findByText('Could not fetch the House calendar.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Drain flushing' })).toBeNull()
  })

  it('shows the normal start screen after a good, empty read', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('cloud'))
    renderPage('sv')
    expect(await screen.findByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it('shows the saved rows after a failed read', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed', [
      { id: '1', created_at: '', type: 'log', title: 'Nytt tak', category: 'underhåll', date: '2025-01-01', cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
    ]))
    renderPage('sv')
    expect(await screen.findByText('Nytt tak')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it.each(['cloud', 'failed'] as const)('says that it is loading until its own read is in (earlier read: %s)', async (earlier) => {
    reportRead('house_items', earlier) // on another page
    vi.mocked(Store.listItems).mockReturnValue(new Promise(() => {}))
    renderPage('sv')
    await act(async () => {})
    expect(screen.getByText('Laddar…')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
    expect(screen.queryByText('Husets minne, på ett ställe')).toBeNull()
  })
})

// ── Rows from other tools (plan 210) ─────────────────────────────────────────
// Dates are counted from today, so the tests don't go out of date.
const inDays = (days: number) => addDaysISO(todayISO(), days)!
const house = (over: Record<string, unknown> = {}) => ({
  id: '1', created_at: '', type: 'contract', title: 'Elavtal', category: 'avtal', date: inDays(10),
  cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null, ...over,
})
function withRate(labels = ['Del 1'], days = 30) {
  vi.mocked(Mortgage.listMortgages).mockResolvedValue([
    { id: 'm', created_at: '', bank_id: 'b', label: 'Bolån', start_date: '2024-01-15', archived: false, end_date: null },
  ])
  vi.mocked(Mortgage.listLoanParts).mockResolvedValue(labels.map((label, i) => (
    { id: 'p' + i, created_at: '', label, loan_number: '', start_balance: 1_000_000, start_date: '2024-01-15', archived: false, mortgage_id: 'm' }
  )))
  vi.mocked(Mortgage.listRatePeriods).mockResolvedValue(labels.map((_, i) => (
    { id: 'r' + i, created_at: '', loan_part_id: 'p' + i, start_date: '2024-01-15', end_date: inDays(days), rate: 3.5, rate_type: 'bunden' as const }
  )))
}
const account = (over: Partial<BankAccount> = {}): BankAccount => ({
  id: 'c1', user_id: 'user-a', household_id: 'h', display_name: 'Kreditkort', masked_identifier: null,
  currency: 'SEK', fronted_by: 'a', synced_through: null, last_sync_at: null, last_sync_error: null,
  aspsp_name: 'Testbanken', aspsp_country: 'SE',
  consent_valid_until: new Date(Date.now() + 10 * 86400000).toISOString(), ...over,
})
const withBank = (...accounts: BankAccount[]) =>
  vi.mocked(Bank.listBankAccounts).mockResolvedValue(accounts.length ? accounts : [account()])

const timeline = () => document.querySelector('.hk-timeline') as HTMLElement | null
const strip = () => document.querySelector('.hk-attention') as HTMLElement | null
const rowTitles = () => Array.from(document.querySelectorAll('.hk-title'), (el) => el.textContent)
const dialogOpen = () => !!document.querySelector('dialog.hk-dialog[open]')
const RATES_FAILED = 'Kunde inte läsa räntedatum från Bolånekoll.'
const BANK_FAILED = 'Kunde inte läsa bankåtkomst från Månadsavslut.'
const EMPTY = 'Husets minne, på ett ställe'

describe('Huskalendern rows from other tools (plan 210)', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    vi.mocked(Store.addItem).mockReset()
    vi.mocked(Store.updateItem).mockReset()
    vi.mocked(Store.removeItem).mockReset()
  })

  it('gives an automatic row a source label and a link, and no edit or delete button', async () => {
    withRate(['Del 1', 'Del 2'])
    withBank()
    renderPage('sv')
    await screen.findByRole('link', { name: 'Öppna Månadsavslut' })
    expect(rowTitles()).toEqual(['Bankåtkomst går ut: Testbanken (du)', 'Villkorsändringsdag: Del 1, Del 2'])
    expect(screen.getByRole('link', { name: 'Öppna Bolånekoll' }).getAttribute('href')).toBe('/bolanekoll')
    expect(screen.getByRole('link', { name: 'Öppna Månadsavslut' }).getAttribute('href')).toBe('/manadsavslut')
    expect(screen.getByText('Från Bolånekoll')).toBeTruthy()
    expect(screen.getByText('Från Månadsavslut')).toBeTruthy()
    expect(screen.queryByText('Går ut')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Redigera' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ta bort' })).toBeNull()
  })

  it('links from the attention strip to the tool and never opens the dialog', async () => {
    withRate()
    renderPage('sv')
    await screen.findByText('Behöver ses över (1)')
    const link = strip()!.querySelector('a') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/bolanekoll')
    expect(strip()!.querySelector('button')).toBeNull()
    fireEvent.click(link)
    fireEvent.click(screen.getByRole('link', { name: 'Öppna Bolånekoll' }))
    expect(dialogOpen()).toBe(false)
    expect(Store.updateItem).not.toHaveBeenCalled()
    expect(Store.removeItem).not.toHaveBeenCalled()
  })

  it('counts saved and automatic rows together and keeps the buttons on the saved one', async () => {
    withRate()
    vi.mocked(Store.listItems).mockResolvedValue([house()] as never)
    renderPage('sv')
    expect(await screen.findByText('Behöver ses över (2)')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Redigera' }).length).toBe(1)
    expect(screen.getAllByRole('button', { name: 'Ta bort' }).length).toBe(1)
    fireEvent.click(strip()!.querySelector('button')!)
    expect(dialogOpen()).toBe(true)
  })

  it('switches the titles with the language', async () => {
    function ToEnglish() {
      const { setLang } = useLang()
      return <button type="button" onClick={() => setLang('en')}>to-en</button>
    }
    withRate([''])
    withBank(account({ user_id: 'user-b' }))
    render(<LanguageProvider initial="sv"><MemoryRouter><ToEnglish /><Huskalendern /></MemoryRouter></LanguageProvider>)
    await screen.findByRole('link', { name: 'Öppna Månadsavslut' })
    expect(rowTitles()).toEqual(['Bankåtkomst går ut: Testbanken (din partner)', 'Villkorsändringsdag: Lånedel'])
    fireEvent.click(screen.getByRole('button', { name: 'to-en' }))
    expect(rowTitles()).toEqual(['Bank access expires: Testbanken (your partner)', 'Rate reset date: Loan part'])
    expect(screen.getByRole('link', { name: 'Open Mortgage tracker' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open Month-end settlement' })).toBeTruthy()
    expect(screen.getByText('From Mortgage tracker')).toBeTruthy()
    expect(screen.getByText('From Month-end settlement')).toBeTruthy()
  })

  it('names the other person, but not on my own access', async () => {
    identity.value = { myPerson: { id: 'me', display_name: 'Alex' }, people: [{ id: 'me', display_name: 'Alex' }, { id: 'you', display_name: 'Robin' }] }
    withBank(account(), account({ id: 'c2', user_id: 'user-b', aspsp_name: null, display_name: '' }))
    renderPage('sv')
    await screen.findAllByRole('link', { name: 'Öppna Månadsavslut' })
    expect(rowTitles().sort()).toEqual(['Bankåtkomst går ut: Testbanken (du)', 'Bankåtkomst går ut: okänd bank (Robin)'])
  })

  it.each([
    ['its date has passed', { consent_valid_until: new Date(Date.now() - 3 * 86400000).toISOString() }],
    ['the bank ended it early', { last_sync_error: 'consent_expired' }],
  ])('says that the access has expired when %s', async (_, over) => {
    withBank(account(over))
    renderPage('sv')
    await screen.findByRole('link', { name: 'Öppna Månadsavslut' })
    expect(rowTitles()).toEqual(['Bankåtkomsten har gått ut: Testbanken (du)'])
    expect(strip()!.querySelector('.is-overdue')).toBeTruthy()
    expect(screen.queryByText('Snart')).toBeNull()
  })

  it('does not wait for the bank read, and shows its row when it arrives', async () => {
    let answer: (rows: BankAccount[]) => void = () => {}
    vi.mocked(Bank.listBankAccounts).mockReturnValue(new Promise((resolve) => { answer = resolve }))
    vi.mocked(Store.listItems).mockResolvedValue([house()] as never)
    withRate()
    renderPage('sv')
    expect(await screen.findByRole('link', { name: 'Öppna Bolånekoll' })).toBeTruthy()
    expect(screen.queryByText('Laddar…')).toBeNull()
    expect(screen.queryByText(BANK_FAILED)).toBeNull()
    await act(async () => { answer([account()]) })
    expect(screen.getByRole('link', { name: 'Öppna Månadsavslut' })).toBeTruthy()
    expect(screen.getByText('Behöver ses över (3)')).toBeTruthy()
  })

  it.each(['listBankAccounts', 'currentUserId'] as const)('says that the bank access could not be read when %s fails', async (which) => {
    vi.mocked(Bank[which]).mockRejectedValue(new Error('offline'))
    withRate()
    renderPage('sv')
    expect((await screen.findByText(BANK_FAILED)).getAttribute('role')).toBe('status')
    expect(screen.getByRole('link', { name: 'Öppna Bolånekoll' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Öppna Månadsavslut' })).toBeNull()
  })

  describe('when the mortgage cannot be read', () => {
    const LISTS = ['mortgages', 'mortgage_loan_parts', 'mortgage_rate_periods']
    const failed = () => {
      const saved = vi.mocked(Mortgage.listMortgages).getMockImplementation()!
      vi.mocked(Mortgage.listMortgages).mockImplementation(async () => {
        LISTS.forEach((resource) => reportRead(resource, 'failed'))
        return saved()
      })
    }
    afterEach(() => LISTS.forEach((resource) => reportRead(resource, 'cloud')))

    it('says so when there is no saved copy, and shows the rest', async () => {
      vi.mocked(Store.listItems).mockResolvedValue([house()] as never)
      failed()
      renderPage('sv')
      expect((await screen.findByText(RATES_FAILED)).getAttribute('role')).toBe('status')
      expect(rowTitles()).toEqual(['Elavtal'])
    })

    it('says so and shows the rest when the read breaks altogether', async () => {
      vi.mocked(Store.listItems).mockResolvedValue([house()] as never)
      vi.mocked(Mortgage.listRatePeriods).mockRejectedValue(new Error('broken'))
      renderPage('sv')
      expect(await screen.findByText(RATES_FAILED)).toBeTruthy()
      expect(rowTitles()).toEqual(['Elavtal'])
      expect(screen.queryByText('Laddar…')).toBeNull()
    })

    it('says it in English', async () => {
      failed()
      renderPage('en')
      expect(await screen.findByText('Could not read rate dates from Mortgage tracker.')).toBeTruthy()
    })

    it('shows the saved rate rows without the message', async () => {
      withRate()
      failed()
      renderPage('sv')
      expect(await screen.findByRole('link', { name: 'Öppna Bolånekoll' })).toBeTruthy()
      expect(screen.queryByText(RATES_FAILED)).toBeNull()
    })
  })

  it('shows the start screen and the timeline for an empty calendar with automatic rows, without scrolling', async () => {
    withRate()
    renderPage('sv')
    const start = await screen.findByText(EMPTY)
    expect(timeline()).toBeTruthy()
    expect(start.compareDocumentPosition(timeline()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })

  it('shows only the start screen for an empty calendar without automatic rows', async () => {
    renderPage('sv')
    expect(await screen.findByText(EMPTY)).toBeTruthy()
    expect(timeline()).toBeNull()
    expect(document.querySelector('.hk-source-failed')).toBeNull()
  })

  it('shows automatic rows below the message when the calendar could not be read', async () => {
    vi.mocked(Store.listItems).mockImplementation(async () => { reportRead('house_items', 'failed'); return [] })
    withRate()
    renderPage('sv')
    expect(await screen.findByText('Kunde inte hämta Huskalendern.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Öppna Bolånekoll' })).toBeTruthy()
    expect(screen.queryByText(EMPTY)).toBeNull()
    act(() => { reportRead('house_items', 'cloud') })
  })

  it('scrolls to today once when there are saved rows', async () => {
    let answer: (rows: BankAccount[]) => void = () => {}
    vi.mocked(Bank.listBankAccounts).mockReturnValue(new Promise((resolve) => { answer = resolve }))
    vi.mocked(Store.listItems).mockResolvedValue([house()] as never)
    renderPage('sv')
    await screen.findByText('Behöver ses över (1)')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    await act(async () => { answer([account()]) })
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('reloads only the saved rows after a save', async () => {
    withRate()
    renderPage('sv')
    await screen.findByText(EMPTY)
    for (const read of [Mortgage.listMortgages, Mortgage.listLoanParts, Mortgage.listRatePeriods, Mortgage.listPayments, Bank.listBankAccounts, Store.listItems]) {
      vi.mocked(read).mockClear()
    }
    vi.mocked(Store.listItems).mockResolvedValue([house({ title: 'Nytt avtal' })] as never)
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till' }))
    fireEvent.change(screen.getByPlaceholderText('t.ex. Avloppsspolning'), { target: { value: 'Nytt avtal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(rowTitles()).toContain('Nytt avtal'))
    expect(Store.addItem).toHaveBeenCalledTimes(1)
    expect(Store.listItems).toHaveBeenCalledTimes(1)
    expect(Mortgage.listMortgages).not.toHaveBeenCalled()
    expect(Mortgage.listLoanParts).not.toHaveBeenCalled()
    expect(Mortgage.listRatePeriods).not.toHaveBeenCalled()
    expect(Mortgage.listPayments).not.toHaveBeenCalled()
    expect(Bank.listBankAccounts).not.toHaveBeenCalled()
    expect(rowTitles()).toContain('Villkorsändringsdag: Del 1')
  })
})
