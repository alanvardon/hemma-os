// @vitest-environment jsdom
// Plan 204 — a list that could not be read is not an empty one. The store
// reports the failed read (read-status) and gives what is saved on this device;
// this is what the page makes of the two.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import type { Lang } from '../lib/i18n/lang'
import { defaultSettings, type LoanPart, type Payment, type RatePeriod, type Valuation } from '../lib/mortgage'
import * as Store from '../lib/mortgage-store'
import { reportRead } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import Bolanekoll from './Bolanekoll'
import { openPart, openView } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/version', () => ({ reloadApp: vi.fn() }))
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('../components/ThemeToggle', () => ({ default: () => null }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))
vi.mock('../components/usePersonIdentity', () => ({
  usePersonIdentity: () => ({ personFor: () => null, isMe: () => false, myToolSlot: () => null }),
}))

const LOANS = ['mortgage_banks', 'mortgages', 'mortgage_loan_parts', 'mortgage_rate_periods', 'mortgage_payments']
const VALUES = 'mortgage_valuations'
const report = (resources: string[], source: 'cloud' | 'failed') => resources.forEach((resource) => reportRead(resource, source))

const CREATED = '2026-01-01T10:00:00.000Z'
const agreement = { id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false, end_date: null }
const bank = { id: 'b1', created_at: CREATED, label: 'Min bank' }
const part = { id: 'p1', created_at: CREATED, label: 'Del 1', loan_number: '1', start_balance: 2_000_000, start_date: '2024-01-01', archived: false, mortgage_id: 'm1' } as LoanPart
const period = { id: 'r1', created_at: CREATED, loan_part_id: 'p1', start_date: '2024-01-01', end_date: null, rate: 3, rate_type: 'rörlig' } as RatePeriod
const payment = { id: 'pay1', created_at: CREATED, loan_part_id: 'p1', date: '2026-01-31', kind: 'amortization', description: '', amount: 5_000, balance_after: 1_500_000, paid_by: 'joint', source: '', is_insats: false } as Payment
const purchase = { id: 'v1', created_at: CREATED, date: '2024-01-01', value: 3_000_000, note: '', is_purchase: true } as Valuation

interface Saved { mortgages: typeof agreement[]; parts: LoanPart[]; periods: RatePeriod[]; payments: Payment[]; valuations: Valuation[] }
const everything: Saved = { mortgages: [agreement], parts: [part], periods: [period], payments: [payment], valuations: [purchase] }

/** The store answers with `lists`, and reports that the reads of `failed` failed. */
function answerWith(lists: Partial<Saved>, failed: string[]) {
  const saved: Saved = { mortgages: [], parts: [], periods: [], payments: [], valuations: [], ...lists }
  const answer = <T,>(rows: T[], resources: string[]) => async () => {
    for (const resource of resources) reportRead(resource, failed.includes(resource) ? 'failed' : 'cloud')
    return rows
  }
  vi.mocked(Store.cachedSnapshot).mockReturnValue({
    version: 6, banks: [], mortgages: [], loan_parts: [], payments: [], valuations: [], rate_periods: [], contributions: [], settings: defaultSettings(),
  })
  vi.mocked(Store.listMortgages).mockImplementation(answer(saved.mortgages, LOANS))
  vi.mocked(Store.listLoanParts).mockImplementation(answer(saved.parts, LOANS))
  vi.mocked(Store.listRatePeriods).mockImplementation(answer(saved.periods, LOANS))
  vi.mocked(Store.listPayments).mockImplementation(answer(saved.payments, LOANS))
  vi.mocked(Store.listValuations).mockImplementation(answer(saved.valuations, [VALUES]))
}

function renderPage(lang: Lang) {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }])
  return render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
}

function open(lists: Partial<Saved>, failed: string[], lang: Lang = 'sv') {
  answerWith(lists, failed)
  renderPage(lang)
}

/** The loan part's panel: its debt and its share. */
const partFigures = async () => {
  await openView('loan')
  const id = (await screen.findByText('Del 1', { selector: '.ld-name' })).closest('li')!.dataset.part!
  const panel = await openPart(id)
  return ['.sum-row dd', '.ld-share dd'].map((cell) => panel.querySelector(cell)!.textContent!.replace(/\s/g, ' '))
}
const debt = () => document.querySelector('[data-current-debt]')?.getAttribute('data-current-debt') ?? null
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const START = 'Se hur mycket av bostaden du äger'
const NO_LOANS = 'Kunde inte hämta bolånet.'
const NO_VALUES = 'Kunde inte hämta bostadens värde.'

beforeEach(() => installNativeDialog())
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(Store.listBanks).mockResolvedValue([bank])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
  vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([])
})
afterEach(() => { report([...LOANS, VALUES], 'cloud') })

describe('Bolånekoll when the loans cannot be read (plan 204)', () => {
  it('says so instead of offering a first agreement, until a later read is good', async () => {
    open({}, LOANS)
    expect(await screen.findByText(NO_LOANS)).toBeTruthy()
    expect(screen.queryByText(START)).toBeNull()
    expect(button('Skapa bolåneavtal')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)

    act(() => { report(LOANS, 'cloud') })
    expect(screen.getByText(START)).toBeTruthy()
    expect(button('Skapa bolåneavtal')).toBeTruthy()
    expect(screen.queryByText(NO_LOANS)).toBeNull()
  })

  it('says it in English', async () => {
    open({}, LOANS, 'en')
    expect(await screen.findByText('Could not fetch the mortgage.')).toBeTruthy()
    expect(button('Try again')).toBeTruthy()
    expect(button('Create mortgage agreement')).toBeNull()
  })

  it('does not ask for a first loan part when only the agreement is saved', async () => {
    open({ mortgages: [agreement] }, LOANS)
    expect(await screen.findByText(NO_LOANS)).toBeTruthy()
    expect(button(/Lägg till lånedel/)).toBeNull()
  })

  it('shows the normal start screen after a good, empty read', async () => {
    open({}, [])
    expect(await screen.findByText(START)).toBeTruthy()
    expect(button('Skapa bolåneavtal')).toBeTruthy()
    expect(screen.queryByText(NO_LOANS)).toBeNull()
  })

  it('shows what is saved, with its figures, after a failed read', async () => {
    open(everything, [...LOANS, VALUES])
    await waitFor(() => expect(debt()).toBe('1500000'))
    expect(screen.queryByText(NO_LOANS)).toBeNull()
    expect(screen.queryByText(NO_VALUES)).toBeNull()
    await openView('loan')
    expect(await screen.findByText('Del 1', { selector: '.ld-name' })).toBeTruthy()
    expect(screen.queryByText(NO_LOANS)).toBeNull()
    expect(screen.queryByText(NO_VALUES)).toBeNull()
  })

  // An older version of the app saved each list by itself, so one can be missing.
  it.each(['parts', 'payments', 'periods'] as const)('shows no figures when no %s are saved', async (missing) => {
    open({ ...everything, [missing]: [] }, LOANS)
    expect(await screen.findByText(NO_LOANS)).toBeTruthy()
    expect(debt()).toBeNull()
    expect(document.querySelector('.own, .fig, .lt, nav a[href*="view"]')).toBeNull()
    expect(screen.queryByText('Räntevillkor saknas.')).toBeNull()
  })

  it('has loan parts without payments when the read was good', async () => {
    open({ ...everything, payments: [] }, [])
    await waitFor(() => expect(debt()).toBe('2000000'))
    await openView('loan')
    expect(await screen.findByText('Del 1', { selector: '.ld-name' })).toBeTruthy()
  })

  it.each(['cloud', 'failed'] as const)('says neither until its own read is in (earlier read: %s)', async (earlier) => {
    answerWith({}, [])
    report(LOANS, earlier) // on another page
    vi.mocked(Store.listMortgages).mockReturnValue(new Promise(() => {}))
    vi.mocked(Store.listLoanParts).mockReturnValue(new Promise(() => {}))
    vi.mocked(Store.listRatePeriods).mockReturnValue(new Promise(() => {}))
    vi.mocked(Store.listPayments).mockReturnValue(new Promise(() => {}))
    renderPage('sv')
    await act(async () => {})
    expect(screen.queryByText(START)).toBeNull()
    expect(screen.queryByText(NO_LOANS)).toBeNull()
  })
})

describe('Bolånekoll when only the property value cannot be read (plan 204)', () => {
  it('shows the debt, and nothing that needs the value or asks for a first one', async () => {
    open({ ...everything, valuations: [] }, [VALUES])
    const nothingAsks = () => {
      expect(screen.getAllByText(NO_VALUES).length).toBeGreaterThan(0)
      expect(button(/Lägg till värde/)).toBeNull()
      expect(screen.queryByText(/Lägg till vad bostaden är värd/)).toBeNull()
      expect(document.querySelector('.market-empty, .insights-empty')).toBeNull()
      expect(screen.queryByText(/markera köpeskillingen/)).toBeNull()
    }
    await waitFor(() => expect(debt()).toBe('1500000'))
    nothingAsks()
    // With a purchase price the share is of the price, without one of the loan.
    expect(await partFigures()).toEqual(['1 500 000 kr', '—'])
    nothingAsks()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)
  })

  it('says it in English', async () => {
    open({ ...everything, valuations: [] }, [VALUES], 'en')
    expect((await screen.findAllByText('Could not fetch the property value.')).length).toBeGreaterThan(0)
    expect(button(/Add (a )?value/)).toBeNull()
    await openView('loan')
    expect((await screen.findAllByText('Could not fetch the property value.')).length).toBeGreaterThan(0)
    expect(button(/Add (a )?value/)).toBeNull()
  })

  it('asks for a first value when there is none', async () => {
    open({ ...everything, valuations: [] }, [])
    expect(await partFigures()).toEqual(['1 500 000 kr', '100,00 %'])
    expect(screen.queryByText(NO_VALUES)).toBeNull()
    await openView('overview')
    expect(screen.getAllByRole('button', { name: '+ Lägg till värde' }).length).toBeGreaterThan(0)
    expect(screen.queryByText(NO_VALUES)).toBeNull()
  })

  it('shows the saved value after a failed read', async () => {
    open(everything, [VALUES])
    expect(await partFigures()).toEqual(['1 500 000 kr', '50,00 %'])
    expect(screen.queryByText(NO_VALUES)).toBeNull()
    await openView('overview')
    expect(document.querySelector('[data-market-equity]')?.getAttribute('data-market-equity')).toBe('1500000')
    expect(screen.queryByText(NO_VALUES)).toBeNull()
  })
})
