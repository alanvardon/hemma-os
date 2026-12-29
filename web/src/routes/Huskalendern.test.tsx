// @vitest-environment jsdom
// The House calendar: what the household sees in both languages, the rows from other
// tools, and every write: that it is saved, that it can be undone, and that a failed
// one is said without losing what was written.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider, useLang } from '../components/LanguageProvider'
import type { BankAccount } from '../lib/bank-feed-store'
import * as Bank from '../lib/bank-feed-store'
import { addDaysISO, todayISO } from '../lib/date'
import { addYearsISO, type HouseItem } from '../lib/huskalendern'
import * as Store from '../lib/huskalendern-store'
import type { Lang } from '../lib/i18n/lang'
import * as Mortgage from '../lib/mortgage-store'
import { PersistenceError } from '../lib/persistence-error'
import { reportRead } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import { installNativeDialog } from '../test/nativeDialog'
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
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

let restoreDialog: () => void
/** What the cloud holds. The store's writes below change it. */
let rows: HouseItem[]
beforeEach(() => {
  restoreDialog = installNativeDialog()
  rows = []
  let n = 0
  vi.mocked(Store.listItems).mockImplementation(async () => rows)
  vi.mocked(Store.addItem).mockReset().mockImplementation(async (draft) => {
    const saved = { ...draft, id: 'new' + ++n, created_at: '' }
    rows = [...rows, saved]
    return saved
  })
  vi.mocked(Store.updateItem).mockReset().mockImplementation(async (id, patch) => {
    rows = rows.map((row) => (row.id === id ? { ...row, ...patch } : row))
    return rows.find((row) => row.id === id) ?? null
  })
  vi.mocked(Store.removeItem).mockReset().mockImplementation(async (id) => { rows = rows.filter((row) => row.id !== id); return rows.length })
  vi.mocked(Store.markDone).mockReset().mockImplementation(async (id, date) => {
    const before = rows.find((row) => row.id === id)!
    const added = { ...before, id: 'done' + ++n, date, cost: null }
    rows = [...rows.map((row) => (row.id === id ? { ...row, interval_years: null } : row)), added]
    return { before, added }
  })
  vi.mocked(Store.undoDone).mockReset().mockImplementation(async ({ before, added }) => {
    rows = rows.filter((row) => row.id !== added?.id).map((row) => (row.id === before.id ? before : row))
  })
  vi.mocked(Mortgage.listMortgages).mockResolvedValue([])
  vi.mocked(Mortgage.listLoanParts).mockResolvedValue([])
  vi.mocked(Mortgage.listRatePeriods).mockResolvedValue([])
  vi.mocked(Mortgage.listPayments).mockResolvedValue([])
  vi.mocked(Bank.listBankAccounts).mockResolvedValue([])
  vi.mocked(Bank.currentUserId).mockResolvedValue('user-a')
  identity.value = { myPerson: null, people: [] }
})
afterEach(() => restoreDialog())

const renderPage = (lang: Lang, view: 'year' | 'contracts' | 'done' = 'year') =>
  render(<LanguageProvider initial={lang}><MemoryRouter initialEntries={['/huskalendern' + (view === 'year' ? '' : '?view=' + view)]}><Huskalendern /></MemoryRouter></LanguageProvider>)

const user = () => userEvent.setup()
const press = async (name: string | RegExp) => user().click(await screen.findByRole('button', { name }))
const page = () => within(screen.getByRole('main'))
/** The rows of the lists, without the ring. */
const list = () => [...document.querySelectorAll<HTMLElement>('main li:not([aria-hidden]) .line')]
const titles = () => list().map((row) => row.querySelector('b')!.textContent)
const row = (title: string) => list().find((one) => one.querySelector('b')!.textContent === title)!
const openRow = async (title: string) => { await waitFor(() => expect(row(title)).toBeTruthy()); await user().click(row(title)) }
const inRing = () => document.querySelector('.hk-ring-text b')?.textContent
const heading = (name: string) => screen.findByRole('heading', { name })
const panelEl = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const panel = () => within(panelEl()!)
const toast = () => document.querySelector('.bk-toast.show')?.textContent || null
const undoText = () => document.querySelector('.undo-toast.open span')?.textContent ?? null
const undo = () => user().click(document.querySelector('.undo-toast.open button')!)
const add = async (kind: string) => { await press('Lägg till'); await user().click(await screen.findByRole('menuitem', { name: kind })); await waitFor(() => expect(panelEl()).not.toBeNull()) }
const set = (label: string | RegExp, value: string) => fireEvent.change(panel().getByLabelText(label), { target: { value } })
const save = () => user().click(panel().getByRole('button', { name: 'Spara' }))

const today = todayISO()
const work = (over: Partial<HouseItem> = {}): HouseItem => ({
  id: 'sweep', created_at: '', type: 'log', title: 'Sotning', category: 'besiktning', date: addYearsISO(addDaysISO(today, -20), -2),
  cost: 900, vendor: 'Sotarn · 08-123 45 67', interval_years: 2, remind_days: 60, notes: null, ...over,
})

describe('What the calendar shows', () => {
  it.each([
    ['sv', 'Husets minne, på ett ställe', 'Rensa hängrännor', 'Lägg till', 'Huskalendern — Hemma·OS'],
    ['en', 'The house’s memory, in one place', 'Clean the gutters', 'Add', 'House calendar — Hemma·OS'],
  ] as const)('starts with suggestions when there is nothing (%s)', async (lang, title, idea, addName, docTitle) => {
    renderPage(lang)
    expect(await heading(title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: idea })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: addName })).toBeInTheDocument()
    expect(document.querySelector('.hk-ring')).toBeNull()
    expect(document.title).toBe(docTitle)
  })

  it('sorts what is ahead into now, this year and later, and starts the ring at the most urgent', async () => {
    rows = [
      work(), house({ id: '2' }), house({ id: '3', title: 'Hemförsäkring', date: inDays(200) }), house({ id: '4', title: 'Bredband', date: inDays(800) }),
      work({ id: '5', title: 'Nytt tak', interval_years: null }),
    ]
    renderPage('en')
    const now = (await heading('Needs you')).parentElement!
    expect(within(now).getAllByRole('button').map((one) => one.querySelector('b')?.textContent)).toEqual(['Sotning', 'Elavtal'])
    expect(titles()).toEqual(['Sotning', 'Elavtal', 'Hemförsäkring', 'Bredband'])
    expect(within((await heading('More than a year away')).parentElement!).getByText('Bredband')).toBeInTheDocument()
    expect(within(row('Sotning')).getByText('20 days late')).toBeInTheDocument()
    expect(within(row('Elavtal')).getByText('in 10 days')).toBeInTheDocument()
    expect(inRing()).toBe('Sotning')
    expect(screen.getByRole('link', { name: /The year/ })).toHaveTextContent('2')
    expect(document.body).not.toHaveTextContent(/försenat|Behöver/)
  })

  it('shows on the ring where a row in the lists is, without choosing it', async () => {
    rows = [work(), house({ id: '3', title: 'Hemförsäkring', date: inDays(200) })]
    renderPage('en')
    await waitFor(() => expect(row('Hemförsäkring')).toBeTruthy())
    expect(document.querySelector('.hk-ring-peek')).toBeNull()
    fireEvent.focus(row('Hemförsäkring'))
    const peek = document.querySelector('.hk-ring-peek')!
    expect(peek).toHaveTextContent(/^Hemförsäkringin \d months$/)
    expect(peek).toHaveAttribute('aria-hidden', 'true')
    expect(document.querySelector('.hk-ring-dot.is-peek')).not.toBeNull()
    expect(inRing()).toBe('Sotning')
    fireEvent.blur(row('Hemförsäkring'))
    expect(document.querySelector('.hk-ring-peek')).toBeNull()
    // The one already in the middle of the ring needs no label beside it.
    fireEvent.focus(row('Sotning'))
    expect(document.querySelector('.hk-ring-peek')).toBeNull()
  })

  it('says that nothing is needed now, and what is next', async () => {
    rows = [house({ title: 'Hemförsäkring', date: inDays(200) })]
    renderPage('sv')
    expect(await screen.findByText(/^Inget behöver göras nu\. Nästa är Hemförsäkring, om \d månader\.$/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Behöver ses över' })).toBeNull()
  })

  it('folds out what is known about a row, with the number to call, and moves the ring to it', async () => {
    rows = [house({ id: '2' }), work({ date: addYearsISO(inDays(100), -2) })]
    renderPage('sv')
    await openRow('Sotning')
    expect(row('Sotning')).toHaveAttribute('aria-expanded', 'true')
    expect(inRing()).toBe('Sotning')
    expect(page().getByText('vartannat år')).toBeInTheDocument()
    expect(page().getByText(/^900\skr$/)).toBeInTheDocument()
    expect(page().getByRole('link', { name: 'Ring 081234567' })).toHaveAttribute('href', 'tel:081234567')
  })

  it('plays the year, one thing after the other, and stops', async () => {
    rows = [house({ id: '1' }), house({ id: '2', title: 'Två', date: inDays(90) }), house({ id: '3', title: 'Tre', date: inDays(200) })]
    renderPage('sv')
    await heading('Behöver ses över')
    vi.useFakeTimers()
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Spela upp året' }))
      act(() => vi.advanceTimersByTime(1800))
      expect(inRing()).toBe('Två')
      fireEvent.click(screen.getByRole('button', { name: 'Stoppa' }))
      act(() => vi.advanceTimersByTime(5000))
      expect(inRing()).toBe('Två')
      fireEvent.click(screen.getByRole('button', { name: 'Spela upp året' }))
      expect(inRing()).toBe('Elavtal') // from the start again
      act(() => vi.advanceTimersByTime(1800)); act(() => vi.advanceTimersByTime(1800))
      expect(inRing()).toBe('Tre')
      act(() => vi.advanceTimersByTime(1800))
      expect(screen.getByRole('button', { name: 'Spela upp året' })).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })

  it('shows the contracts with the least time left first', async () => {
    rows = [house({ id: '1', title: 'Bredband', date: inDays(800) }), house({ id: '2', vendor: 'Elbolaget' }), work()]
    renderPage('sv', 'contracts')
    await waitFor(() => expect(titles()).toEqual(['Elavtal', 'Bredband']))
    expect(row('Elavtal')).toHaveTextContent('Elbolaget')
    expect(document.querySelectorAll('.hk-lane-bar i.is-soon')).toHaveLength(1)
  })

  it('adds up what is done, says what has no cost and opens it to write it', async () => {
    rows = [
      work({ id: '1', title: 'Nytt tak', date: '2019-09-14', cost: 214_000, interval_years: null }), work({ id: '2', title: 'Golv', date: '2019-06-20', cost: 22_000.4, interval_years: null }),
      work({ id: '3', title: 'Rännor', date: '2024-04-12', cost: null, interval_years: null }), house({ cost: 400 }),
    ]
    renderPage('sv', 'done')
    expect((await screen.findByTestId('sum')).firstChild).toHaveTextContent(/^236\s000\skr$/)
    expect(screen.getByText('3 saker gjorda. 1 sak saknar kostnad.')).toBeInTheDocument()
    expect(titles()).toEqual(['Rännor', 'Nytt tak', 'Golv'])
    expect(row('Rännor')).toHaveTextContent('Skriv kostnad')
  })

  it('hides and shows the explanations', async () => {
    rows = [work()]
    renderPage('sv')
    expect(await screen.findByText(/^Husets år, med början idag/)).toBeInTheDocument()
    await press(/^Mer/)
    await user().click(await screen.findByRole('menuitem', { name: /Dölj/ }))
    expect(screen.queryByText(/^Husets år, med början idag/)).toBeNull()
    localStorage.clear()
  })
})

describe('Saving', () => {
  const failed = () => new PersistenceError('unknown')
  const queued = () => new PersistenceError('offline', { queued: true })

  it('marks something as done from the ring, moves on, and can be undone', async () => {
    rows = [work(), house({ id: '2' })]
    renderPage('sv')
    await waitFor(() => expect(inRing()).toBe('Sotning'))
    await user().click(within(document.querySelector<HTMLElement>('.hk-ring')!).getByRole('button', { name: 'Klart: Sotning' }))
    await waitFor(() => expect(undoText()).toMatch(/^Klart\. Nästa gång omkring \S+ \d{4}\.$/))
    expect(Store.markDone).toHaveBeenCalledWith('sweep', today)
    expect(inRing()).toBe('Elavtal')
    expect(row('Elavtal')).toHaveFocus()
    expect(within((await heading('Om mer än ett år')).parentElement!).getByText('Sotning')).toBeInTheDocument()

    await undo()
    await waitFor(() => expect(row('Sotning')).toHaveTextContent('20 dagar försenat'))
    expect(Store.undoDone).toHaveBeenCalledTimes(1)
    expect(inRing()).toBe('Sotning')
  })

  it('leaves the job where it is when Done is not saved, and says so', async () => {
    rows = [work()]
    vi.mocked(Store.markDone).mockReset().mockRejectedValue(failed())
    renderPage('sv')
    await waitFor(() => expect(inRing()).toBe('Sotning'))
    await user().click(screen.getAllByRole('button', { name: 'Klart: Sotning' })[0])
    await waitFor(() => expect(toast()).toBeTruthy())
    expect(row('Sotning')).toHaveTextContent('20 dagar försenat')
    expect(undoText()).toBeNull()
  })

  it('adds something to do from a suggestion, with how often it comes back', async () => {
    renderPage('sv')
    await press('Rensa hängrännor')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    expect(panel().getByLabelText('Vad?')).toHaveValue('Rensa hängrännor')
    await save()
    expect(panel().getByText('Välj ett datum.')).toBeInTheDocument()
    expect(Store.addItem).not.toHaveBeenCalled()
    set('När?', inDays(30)); set(/^Kostnad/, '1 500,50')
    await save()
    await waitFor(() => expect(panelEl()).toBeNull())
    expect(Store.addItem).toHaveBeenCalledExactlyOnceWith({
      type: 'contract', title: 'Rensa hängrännor', category: 'underhåll', date: inDays(30), cost: 1500.5, vendor: null, interval_years: 1, remind_days: 60, notes: null,
    })
    await waitFor(() => expect(titles()).toEqual(['Rensa hängrännor']))
    expect(undoText()).toBe('Tillagt')
    await undo()
    await waitFor(() => expect(screen.getByText('Husets minne, på ett ställe')).toBeInTheDocument())
  })

  it('adds a contract, which never comes back, and something done, which goes to its own list', async () => {
    renderPage('sv')
    await add('Avtal')
    set('Vad?', 'Elavtal'); set('Går ut', inDays(300)); set('Påminn mig', '90')
    expect(panel().queryByLabelText('Kommer tillbaka')).toBeNull()
    await save()
    await waitFor(() => expect(Store.addItem).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'contract', category: 'avtal', interval_years: null, remind_days: 90 })))
    await waitFor(() => expect(panelEl()).toBeNull())

    await add('Något som är gjort')
    expect(panel().getByLabelText('Gjordes')).toHaveValue(today)
    set('Vad?', 'Nytt tak'); set('Gjordes', inDays(1))
    await save()
    expect(panel().getByText(/^Den dagen har inte varit än/)).toBeInTheDocument()
    set('Gjordes', '2024-05-02'); set(/^Kostnad/, '-5')
    await save()
    expect(panel().getByText(/^Skriv ett belopp/)).toBeInTheDocument()
    expect(Store.addItem).toHaveBeenCalledTimes(1)
    set(/^Kostnad/, '0')
    await save()
    await waitFor(() => expect(Store.addItem).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'log', category: 'underhåll', date: '2024-05-02', cost: 0 })))
    expect(await screen.findByRole('heading', { name: 'År för år' })).toBeInTheDocument()
    expect(titles()).toEqual(['Nytt tak'])
  })

  it('keeps the panel and what was written when a save fails, and saves it the next time', async () => {
    vi.mocked(Store.addItem).mockRejectedValueOnce(failed())
    renderPage('sv')
    await heading('Husets minne, på ett ställe')
    await add('Avtal')
    set('Vad?', 'Elavtal'); set('Går ut', inDays(30))
    await save()
    await waitFor(() => expect(within(panelEl()!).getByText(toast()!)).toBeInTheDocument()) // said in the panel, which covers the page
    expect(panel().getByLabelText('Vad?')).toHaveValue('Elavtal')
    expect(undoText()).toBeNull()
    await save()
    await waitFor(() => expect(panelEl()).toBeNull())
    expect(titles()).toEqual(['Elavtal'])
  })

  it('takes what waits for a connection as saved, so that it is not saved twice', async () => {
    vi.mocked(Store.addItem).mockReset().mockImplementation(async (draft) => { rows = [{ ...draft, id: 'local', created_at: '' }]; throw queued() })
    renderPage('sv')
    await heading('Husets minne, på ett ställe')
    await add('Avtal')
    set('Vad?', 'Elavtal'); set('Går ut', inDays(30))
    await save()
    await waitFor(() => expect(panelEl()).toBeNull())
    expect(titles()).toEqual(['Elavtal'])
    expect(toast()).toBeTruthy()
    expect(undoText()).toBeNull()
    expect(Store.addItem).toHaveBeenCalledTimes(1)
  })

  it('changes a row, and what was not shown is kept', async () => {
    rows = [house({ category: 'övrigt', remind_days: 45, notes: 'Bindning', cost: 0 })]
    renderPage('sv')
    await openRow('Elavtal')
    await press('Ändra')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    expect(panel().getByLabelText('Påminn mig')).toHaveValue('45')
    expect(panel().getByLabelText(/^Kostnad/)).toHaveValue('0')
    set('Vad?', 'Elavtal 2')
    await save()
    await waitFor(() => expect(Store.updateItem).toHaveBeenCalledWith('1', {
      type: 'contract', title: 'Elavtal 2', category: 'övrigt', date: inDays(10), cost: 0, vendor: null, interval_years: null, remind_days: 45, notes: 'Bindning',
    }))
    await waitFor(() => expect(titles()).toEqual(['Elavtal 2']))
    await undo()
    await waitFor(() => expect(titles()).toEqual(['Elavtal']))
  })

  it('can make a contract into something to do', async () => {
    rows = [house({ title: 'Radonmätning' })]
    renderPage('sv')
    await openRow('Radonmätning')
    await press('Ändra')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    set('Vad är det?', 'job'); set('Kommer tillbaka', '10')
    await user().click(panel().getByRole('radio', { name: 'Besiktning' }))
    await save()
    await waitFor(() => expect(Store.updateItem).toHaveBeenCalledWith('1', expect.objectContaining({ type: 'contract', category: 'besiktning', interval_years: 10 })))
    expect((await screen.findAllByRole('button', { name: 'Klart: Radonmätning' })).length).toBeGreaterThan(0)
  })

  it('renews a contract a year at a time, until a day that has not been', async () => {
    rows = [house({ date: addYearsISO(inDays(-5), -1) })]
    renderPage('sv', 'contracts')
    await openRow('Elavtal')
    await press('Förnyat')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    const next = addYearsISO(addYearsISO(addYearsISO(inDays(-5), -1), 1), 1)!
    expect(panel().getByLabelText('Går ut')).toHaveValue(next)
    expect(panel().queryByRole('button', { name: 'Ta bort' })).toBeNull()
    await save()
    await waitFor(() => expect(Store.updateItem).toHaveBeenCalledWith('1', expect.objectContaining({ date: next })))
  })

  it('deletes a row, and can bring it back', async () => {
    rows = [house(), work()]
    renderPage('sv')
    await openRow('Elavtal')
    await press('Ändra')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    await user().click(panel().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(undoText()).toBe('Elavtal är borttaget'))
    expect(Store.removeItem).toHaveBeenCalledWith('1')
    await waitFor(() => expect(titles()).toEqual(['Sotning']))
    await undo()
    await waitFor(() => expect(titles()).toEqual(['Sotning', 'Elavtal']))
  })

  it('keeps the row and says so when it could not be deleted', async () => {
    rows = [house()]
    vi.mocked(Store.removeItem).mockReset().mockRejectedValue(failed())
    renderPage('sv')
    await openRow('Elavtal')
    await press('Ändra')
    await waitFor(() => expect(panelEl()).not.toBeNull())
    await user().click(panel().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(toast()).toBeTruthy())
    expect(panelEl()).not.toBeNull()
    expect(titles()).toEqual(['Elavtal'])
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
    expect(screen.queryByRole('button', { name: 'Rensa hängrännor' })).toBeNull()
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
    expect(screen.queryByRole('button', { name: 'Clean the gutters' })).toBeNull()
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
    renderPage('sv', 'done')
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
const house = (over: Partial<HouseItem> = {}): HouseItem => ({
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

const RATES_FAILED = 'Kunde inte läsa räntedatum från Bolånekoll.'
const BANK_FAILED = 'Kunde inte läsa bankåtkomst från Månadsavslut.'
const EMPTY = 'Husets minne, på ett ställe'
const RATE = 'Villkorsändringsdag: Del 1', BANK = 'Bankåtkomst går ut: Testbanken (du)'

describe('Huskalendern rows from other tools (plan 210)', () => {
  it('gives an automatic row its source and a link, and nothing to change it with', async () => {
    withRate(['Del 1', 'Del 2'])
    withBank()
    renderPage('sv')
    await openRow(BANK)
    expect(titles()).toEqual([BANK, 'Villkorsändringsdag: Del 1, Del 2'])
    expect(screen.getByRole('link', { name: 'Öppna Månadsavslut' })).toHaveAttribute('href', '/manadsavslut')
    expect(page().getByText(/^Från Månadsavslut\./)).toBeInTheDocument()
    await openRow('Villkorsändringsdag: Del 1, Del 2')
    expect(screen.getByRole('link', { name: 'Öppna Bolånekoll' })).toHaveAttribute('href', '/bolanekoll')
    for (const name of ['Ändra', 'Förnyat', /^Klart/]) expect(page().queryByRole('button', { name })).toBeNull()
  })

  it('counts saved and automatic rows together, and only the saved one can be changed', async () => {
    withRate()
    rows = [house()]
    renderPage('sv')
    expect(await screen.findByRole('link', { name: /Året/ })).toHaveTextContent('2')
    await openRow('Elavtal')
    expect(screen.getByRole('button', { name: 'Ändra' })).toBeInTheDocument()
  })

  it('switches the titles with the language', async () => {
    function ToEnglish() {
      const { setLang } = useLang()
      return <button type="button" onClick={() => setLang('en')}>to-en</button>
    }
    withRate([''])
    withBank(account({ user_id: 'user-b' }))
    render(<LanguageProvider initial="sv"><MemoryRouter initialEntries={['/huskalendern?view=contracts']}><ToEnglish /><Huskalendern /></MemoryRouter></LanguageProvider>)
    await waitFor(() => expect(titles()).toEqual(['Bankåtkomst går ut: Testbanken (din partner)', 'Villkorsändringsdag: Lånedel']))
    fireEvent.click(screen.getByRole('button', { name: 'to-en' }))
    expect(titles()).toEqual(['Bank access expires: Testbanken (your partner)', 'Rate reset date: Loan part'])
    expect(screen.getByText('From Mortgage tracker')).toBeInTheDocument()
    expect(screen.getByText('From Month-end settlement')).toBeInTheDocument()
    await openRow('Rate reset date: Loan part')
    expect(screen.getByRole('link', { name: 'Open Mortgage tracker' })).toBeInTheDocument()
  })

  it('names the other person, but not on my own access', async () => {
    identity.value = { myPerson: { id: 'me', display_name: 'Alex' }, people: [{ id: 'me', display_name: 'Alex' }, { id: 'you', display_name: 'Robin' }] }
    withBank(account(), account({ id: 'c2', user_id: 'user-b', aspsp_name: null, display_name: '' }))
    renderPage('sv')
    await waitFor(() => expect(titles().sort()).toEqual([BANK, 'Bankåtkomst går ut: okänd bank (Robin)']))
  })

  it.each([
    ['its date has passed', { consent_valid_until: new Date(Date.now() - 3 * 86400000).toISOString() }],
    ['the bank ended it early', { last_sync_error: 'consent_expired' }],
  ])('says that the access has expired when %s', async (_, over) => {
    withBank(account(over))
    renderPage('sv')
    await waitFor(() => expect(titles()).toEqual(['Bankåtkomsten har gått ut: Testbanken (du)']))
    expect(document.querySelector('.line .hk-due.is-overdue')).toHaveTextContent(/gick ut|har gått ut/)
  })

  it('does not wait for the bank read, and shows its row when it arrives', async () => {
    let answer: (rows: BankAccount[]) => void = () => {}
    vi.mocked(Bank.listBankAccounts).mockReturnValue(new Promise((resolve) => { answer = resolve }))
    rows = [house()]
    withRate()
    renderPage('sv')
    await waitFor(() => expect(titles()).toEqual(['Elavtal', RATE]))
    expect(screen.queryByText('Laddar…')).toBeNull()
    expect(screen.queryByText(BANK_FAILED)).toBeNull()
    await act(async () => { answer([account()]) })
    expect(titles()).toHaveLength(3)
    expect(screen.getByRole('link', { name: /Året/ })).toHaveTextContent('3')
  })

  it.each(['listBankAccounts', 'currentUserId'] as const)('says that the bank access could not be read when %s fails', async (which) => {
    vi.mocked(Bank[which]).mockRejectedValue(new Error('offline'))
    withRate()
    renderPage('sv')
    expect(await screen.findByText(BANK_FAILED)).toHaveAttribute('role', 'status')
    expect(titles()).toEqual([RATE])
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
      rows = [house()]
      failed()
      renderPage('sv')
      expect(await screen.findByText(RATES_FAILED)).toHaveAttribute('role', 'status')
      expect(titles()).toEqual(['Elavtal'])
    })

    it('says so and shows the rest when the read breaks altogether', async () => {
      rows = [house()]
      vi.mocked(Mortgage.listRatePeriods).mockRejectedValue(new Error('broken'))
      renderPage('sv')
      expect(await screen.findByText(RATES_FAILED)).toBeInTheDocument()
      expect(titles()).toEqual(['Elavtal'])
      expect(screen.queryByText('Laddar…')).toBeNull()
    })

    it('says it in English', async () => {
      failed()
      renderPage('en')
      expect(await screen.findByText('Could not read rate dates from Mortgage tracker.')).toBeInTheDocument()
    })

    it('shows the saved rate rows without the message', async () => {
      withRate()
      failed()
      renderPage('sv')
      await waitFor(() => expect(titles()).toEqual([RATE]))
      expect(screen.queryByText(RATES_FAILED)).toBeNull()
    })
  })

  it('shows the suggestions and then the year for an empty calendar with automatic rows', async () => {
    withRate()
    renderPage('sv')
    const start = await heading(EMPTY)
    const ring = document.querySelector('.hk-ring')!
    expect(start.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(titles()).toEqual([RATE])
  })

  it('shows automatic rows below the message when the calendar could not be read', async () => {
    vi.mocked(Store.listItems).mockImplementation(async () => { reportRead('house_items', 'failed'); return [] })
    withRate()
    renderPage('sv')
    expect(await screen.findByText('Kunde inte hämta Huskalendern.')).toBeInTheDocument()
    expect(titles()).toEqual([RATE])
    expect(screen.queryByText(EMPTY)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lägg till' })).toBeNull()
    act(() => { reportRead('house_items', 'cloud') })
  })

  it('reloads only the saved rows after a save', async () => {
    withRate()
    renderPage('sv')
    await heading(EMPTY)
    const others = [Mortgage.listMortgages, Mortgage.listLoanParts, Mortgage.listRatePeriods, Mortgage.listPayments, Bank.listBankAccounts]
    for (const read of [...others, Store.listItems]) vi.mocked(read as () => unknown).mockClear()
    await add('Avtal')
    set('Vad?', 'Nytt avtal'); set('Går ut', inDays(20))
    await save()
    await waitFor(() => expect(titles()).toEqual(['Nytt avtal', RATE]))
    expect(Store.listItems).toHaveBeenCalledTimes(1)
    for (const read of others) expect(read).not.toHaveBeenCalled()
  })
})
