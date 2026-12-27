// @vitest-environment jsdom
// Plan 213 — the four views: the address, what each one keeps, what is coming up,
// the panels behind the numbers, and what can be done from each place. The figures
// themselves are tested in lib/ and in bolanekoll/*.test.ts.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Bolanekoll from './Bolanekoll'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import type { Lang } from '../lib/i18n/lang'
import { defaultSettings, type Bank, type LoanPart, type Mortgage, type Payment, type RatePeriod, type Valuation } from '../lib/mortgage'
import * as Store from '../lib/mortgage-store'
import { fetchPolicyRate } from '../lib/riksbank'
import { choose, ledgerRows, openCharge, openFigure, openImport, openLedger, openPanel, openPart, openView, paymentRow } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(), fetchPolicyRate: vi.fn(),
}))
vi.mock('../components/AnimatedNumber', () => {
  const format = (n: number, digits = 0) => n.toLocaleString('sv-SE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return {
    Money: ({ value }: { value: number }) => <span>{format(value)}</span>,
    Percent: ({ value }: { value: number }) => <span>{format(value, 2)} %</span>,
    Num: ({ value }: { value: number }) => <span>{value}</span>,
  }
})

const TODAY = '2026-12-10'
const CREATED = '2024-01-01T10:00:00.000Z'
const bank: Bank = { id: 'b1', created_at: CREATED, label: 'Fjordbanken', year_basis: null, year_basis_source: null, billing: null, billing_source: null, catalog_id: null }
const closed: Mortgage = { id: 'm0', created_at: CREATED, bank_id: 'b1', label: 'Gammalt', start_date: '2020-01-01', archived: true, end_date: '2023-12-31' }
const current: Mortgage = { id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Vårt bolån', start_date: '2024-01-01', archived: false, end_date: null }
const part = (id: string, label: string, start_balance: number, over: Partial<LoanPart> = {}): LoanPart => ({
  id, created_at: CREATED, label, loan_number: '', start_balance, original_balance: start_balance, start_date: '2024-01-01', archived: false, mortgage_id: 'm1', ...over,
})
const period = (id: string, loan_part_id: string, end_date: string | null, over: Partial<RatePeriod> = {}): RatePeriod => ({
  id, created_at: CREATED, loan_part_id, start_date: '2024-01-01', end_date, rate: 3, rate_type: end_date ? 'bunden' : 'rörlig', ...over,
})
const row = (id: string, loan_part_id: string | null, date: string, kind: Payment['kind'], amount: number, balance_after: number | null, over: Partial<Payment> = {}): Payment => ({
  id, created_at: date + 'T10:00:00.000Z', loan_part_id, date, kind, description: '', amount, balance_after, paid_by: 'joint', source: 'import', is_insats: false, ...over,
})

// Two parts with two months from the bank. Left: 1 967 000 + 994 000 = 2 961 000.
// Worth 4 400 000, so 1 439 000 is theirs.
const everything = () => ({
  banks: [bank], mortgages: [closed, current],
  loan_parts: [part('p1', 'Bunden del', 2_000_000), part('p2', 'Rörlig del', 1_000_000), part('p0', 'Gammal del', 3_000_000, { mortgage_id: 'm0', start_date: '2020-01-01' })],
  rate_periods: [period('r1', 'p1', '2028-06-30'), period('r2', 'p2', null)],
  payments: [
    row('b1-nov', 'p1', '2026-11-30', 'payment', 7_900, 1_967_000), row('i1-nov', 'p1', '2026-11-30', 'interest', 4_900, 1_967_000),
    row('b2-nov', 'p2', '2026-11-30', 'payment', 5_490, 994_000), row('i2-nov', 'p2', '2026-11-30', 'interest', 2_490, 994_000),
    row('extra', 'p1', '2026-11-12', 'amortization', 20_000, null, { is_insats: true, paid_by: 'a', paid_split: { a: 15_000, b: 5_000 }, source: 'manual' }),
    row('b1-oct', 'p1', '2026-10-31', 'payment', 7_950, 1_990_000), row('i1-oct', 'p1', '2026-10-31', 'interest', 4_950, 1_990_000),
    row('b2-oct', 'p2', '2026-10-31', 'payment', 5_500, 997_000), row('i2-oct', 'p2', '2026-10-31', 'interest', 2_500, 997_000),
    row('dp', null, '2024-01-01', 'down_payment', 1_000_000, null, { mortgage_id: 'm1', source: 'manual', paid_split: { a: 600_000, b: 400_000 } }),
    row('old', 'p0', '2023-06-30', 'interest', 6_000, null),
  ] as Payment[],
  valuations: [
    { id: 'v1', created_at: CREATED, date: '2024-01-01', value: 4_000_000, note: '', is_purchase: true },
    { id: 'v2', created_at: CREATED, date: '2026-05-01', value: 4_400_000, note: '', is_purchase: false },
  ] as Valuation[],
  settings: { ...defaultSettings(), track_contributions: true },
})
type Data = ReturnType<typeof everything>

function seed(over: Partial<Data> = {}) {
  const data = { ...everything(), ...over }
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ version: 6, contributions: [], ...data })
  vi.mocked(Store.listBanks).mockResolvedValue(data.banks)
  vi.mocked(Store.listMortgages).mockResolvedValue(data.mortgages)
  vi.mocked(Store.listLoanParts).mockResolvedValue(data.loan_parts)
  vi.mocked(Store.listRatePeriods).mockResolvedValue(data.rate_periods)
  vi.mocked(Store.listPayments).mockResolvedValue(data.payments)
  vi.mocked(Store.listValuations).mockResolvedValue(data.valuations)
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(data.settings)
  return data
}

const scrollTo = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(TODAY + 'T10:00:00') })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('scrollTo', scrollTo)
  Element.prototype.scrollIntoView = vi.fn()
  vi.mocked(fetchPolicyRate).mockRejectedValue(new Error('no network in tests'))
  localStorage.clear()
  sessionStorage.clear()
  return installNativeDialog()
})
afterEach(() => { vi.useRealTimers() })

async function open(at = '/', lang: Lang = 'sv') {
  const router = createMemoryRouter(
    [{ path: '/', element: <Bolanekoll /> }, { path: '/before', element: <p>before</p> }],
    { initialEntries: ['/before', at], initialIndex: 1 },
  )
  render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
  await act(async () => {})
  return router
}
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s/g, ' ')
const number = (el: Element | null | undefined) => Number(text(el).replace(/[^\d,−-]/g, '').replace('−', '-').replace(',', '.'))
const selectedTab = () => document.querySelector('nav [aria-current="page"]')?.textContent
const coming = (kind: string) => document.querySelector<HTMLElement>(`[data-coming="${kind}"]`)

describe('the view in the address', () => {
  it.each([
    ['/', 'Översikt', '.own'], ['/?view=payments', 'Betalningar', '#betalningar'], ['/?view=loan', 'Lån & räntor', '.timeline'],
    ['/?view=whatif', 'Tänk om', '#extraAmort'], ['/?view=nothing', 'Översikt', '.own'],
  ])('%s opens %s, and no other view', async (at, name, shown) => {
    seed()
    await open(at)
    expect(selectedTab()).toBe(name)
    for (const selector of ['.own', '#betalningar', '.timeline', '#extraAmort']) {
      expect(document.querySelectorAll(selector)).toHaveLength(selector === shown ? 1 : 0)
    }
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('changes with the tabs, starts at the top, and Back leaves the tool', async () => {
    seed()
    const router = await open()
    await openView('payments')
    expect(router.state.location.search).toBe('?view=payments')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0)
    await openView('loan')
    await openView('overview')
    expect(router.state.location.search).toBe('')
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/before')
  })

  it('leaves the focus on the tab, but moves it to the view when what was pressed is gone', async () => {
    seed({ rate_periods: [period('r1', 'p1', '2027-01-01'), period('r2', 'p2', null)] })
    await open()
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Vyer' })).getByRole('link', { name: 'Betalningar' }))
    expect(document.activeElement).toHaveTextContent('Betalningar')
    await openView('overview')
    await userEvent.click(screen.getByRole('button', { name: 'Se räntorna' }))
    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Lån & räntor' }))
  })
})

describe('what a change of view keeps', () => {
  it('the filters and what is folded out in the ledger', async () => {
    seed()
    await open()
    await openView('payments')
    act(() => screen.getByRole('radio', { name: 'Rörlig del' }).click())
    act(() => document.querySelector<HTMLElement>('[data-month="2026-10"]')!.click())
    const shown = ledgerRows().map((r) => r.dataset.paymentId)
    expect(shown).toEqual(['b2-oct', 'i2-oct'])
    await openView('loan')
    await openView('payments')
    expect(screen.getByRole('radio', { name: 'Rörlig del' })).toHaveAttribute('aria-checked', 'true')
    expect(ledgerRows().map((r) => r.dataset.paymentId)).toEqual(shown)
  })

  it('the coming months, the period, the closed parts and what was typed in What if', async () => {
    seed({ loan_parts: [...everything().loan_parts, part('p9', 'Löst del', 100_000, { archived: true })] })
    await open()
    act(() => screen.getByRole('radio', { name: 'Allt' }).click())
    await openView('payments')
    act(() => screen.getByRole('button', { name: /Visa kommande månader/ }).click())
    await openView('loan')
    act(() => document.querySelector<HTMLElement>('.avslutade-toggle')!.click())
    await openView('whatif')
    const extra = document.querySelector<HTMLInputElement>('#extraAmort')!
    fireEvent.change(extra, { target: { value: '2000' } })
    const typed = extra.value

    await openView('overview')
    expect(screen.getByRole('radio', { name: 'Allt' })).toHaveAttribute('aria-checked', 'true')
    await openView('payments')
    expect(screen.getByRole('button', { name: 'Dölj kommande månader' })).toBeInTheDocument()
    await openView('loan')
    expect(text(document.querySelector('.closed-parts'))).toContain('Löst del')
    await openView('whatif')
    expect(document.querySelector<HTMLInputElement>('#extraAmort')!.value).toBe(typed)
  })

  it('closes the panel of the view it left', async () => {
    seed()
    await open()
    const panel = await openPanel('.own-bank')
    await openView('payments')
    await waitFor(() => expect(panel.open).toBe(false))
  })

  it('shows every part again when the chosen one is gone', async () => {
    seed()
    await open('/?view=payments')
    act(() => screen.getByRole('radio', { name: 'Rörlig del' }).click())
    vi.mocked(Store.listLoanParts).mockResolvedValue(everything().loan_parts.filter((p) => p.id !== 'p2'))
    vi.mocked(Store.addValuation).mockResolvedValue(everything().valuations[0])
    // Any save reads the lists again.
    await choose('Lägg till', 'Bostadens värde')
    const dialog = await screen.findByRole('dialog', { name: 'Lägg till bostadens värde' })
    await userEvent.type(within(dialog).getByLabelText(/^Värde/), '4500000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Rörlig del' })).toBeNull())
    expect(document.querySelectorAll('.month-toggle').length).toBeGreaterThan(0)
  })
})

describe('coming up', () => {
  const ending = (end: string) => seed({ rate_periods: [period('r1', 'p1', end), period('r2', 'p2', null)] })

  it.each([['2027-02-07', 'om 59 dagar'], ['2027-02-08', 'om 60 dagar'], [TODAY, 'i dag']])('a rate that ends %s: %s', async (end, when) => {
    ending(end)
    await open()
    expect(text(coming('rate-end'))).toContain('Ny ränta behövs för Bunden del')
    expect(text(coming('rate-end'))).toContain(when)
    // How much of the loan it is about, and its rate now.
    expect(text(coming('rate-end'))).toContain('1 967 000 kr · nu 3,00 %')
  })

  it('no rate with 61 days left, or with the next one entered', async () => {
    ending('2027-02-09')
    await open()
    expect(coming('charge')).toBeInTheDocument()
    expect(coming('rate-end')).toBeNull()
  })

  it('a rate that has ended says for how long, and opens the part', async () => {
    ending('2026-12-07')
    await open()
    expect(coming('rate-end')).toBeNull()
    expect(text(coming('no-rate-today'))).toContain('för 3 dagar sedan')
    await userEvent.click(within(coming('no-rate-today')!).getByRole('button', { name: 'Öppna Bunden del' }))
    expect(screen.getByRole('dialog', { name: 'Redigera lånedel' })).toBeInTheDocument()
  })

  it('a part without any rate', async () => {
    seed({ rate_periods: [period('r1', 'p1', '2028-06-30')] })
    await open()
    expect(within(coming('no-rate')!).getByRole('button', { name: '+ Lägg till räntevillkor: Rörlig del' })).toBeInTheDocument()
    expect(coming('no-rate-today')).toBeNull()
  })

  it('the charge of this month, with Approve for just that month', async () => {
    seed()
    vi.mocked(Store.addPayments).mockResolvedValue([])
    await open()
    expect(text(coming('charge'))).toContain('Nästa avisering')
    expect(text(coming('charge'))).toContain('December 2026')
    await userEvent.click(within(coming('charge')!).getByRole('button', { name: 'Godkänn' }))
    await waitFor(() => expect(Store.addPayments).toHaveBeenCalledTimes(1))
    const added = vi.mocked(Store.addPayments).mock.calls[0][0]
    expect(added.map((r) => [r.loan_part_id, r.kind, r.date!.slice(0, 7)])).toEqual([
      ['p1', 'interest', '2026-12'], ['p1', 'payment', '2026-12'], ['p2', 'interest', '2026-12'], ['p2', 'payment', '2026-12'],
    ])
  })

  it('a month that is done names the next charge, without a button', async () => {
    const data = everything()
    seed({ payments: [
      row('b1-dec', 'p1', '2026-12-05', 'payment', 7_900, 1_964_000), row('i1-dec', 'p1', '2026-12-05', 'interest', 4_900, 1_964_000),
      row('b2-dec', 'p2', '2026-12-05', 'payment', 5_490, 991_000), row('i2-dec', 'p2', '2026-12-05', 'interest', 2_490, 991_000),
      ...data.payments,
    ] })
    await open()
    expect(text(coming('charge'))).toContain('är klar')
    expect(text(coming('charge'))).toContain('Nästa avisering i januari 2027')
    expect(within(coming('charge')!).queryByRole('button')).toBeNull()
  })

  it('a starting balance that differs from the bank', async () => {
    const [p1, ...others] = everything().loan_parts
    seed({ loan_parts: [{ ...p1, start_balance: 2_100_000, original_balance: 2_100_000, start_date: '2026-10-31' }, ...others] })
    await open()
    expect(text(coming('reconcile'))).toContain('Startsaldot stämmer inte med banken')
    expect(text(coming('reconcile'))).toMatch(/2 100 000 kr.*1 990 000 kr/)
    expect(within(coming('reconcile')!).getByRole('button', { name: 'Öppna Bunden del' })).toBeInTheDocument()
  })

  it('news about the policy rate, which can be hidden for now or for good', async () => {
    seed()
    const news = { latest: { date: '2026-12-09', value: 1.5 }, changes: [{ date: '2025-10-01', value: 1.75 }, { date: '2026-11-25', value: 1.5 }] }
    vi.mocked(fetchPolicyRate).mockResolvedValue(news)
    await open()
    await waitFor(() => expect(coming('policy-rate')).toBeInTheDocument())
    expect(text(coming('policy-rate'))).toContain('1,75 % → 1,50 %')
    await userEvent.click(coming('policy-rate')!.querySelector('.rate-banner-dismiss')!)
    expect(coming('policy-rate')).toBeNull()
    expect(localStorage.length === 0 || !JSON.stringify({ ...localStorage }).includes('2026-11-25')).toBe(true)

    sessionStorage.clear()
    act(() => document.body.replaceChildren())
    await open()
    await waitFor(() => expect(coming('policy-rate')).toBeInTheDocument())
    await userEvent.click(within(coming('policy-rate')!).getByRole('button', { name: 'Visa inte igen' }))
    expect(coming('policy-rate')).toBeNull()
    expect(JSON.stringify({ ...localStorage })).toContain('2026-11-25')
  })
})

describe('the panels behind the numbers', () => {
  /** Every total in the panel is the sum of the rows above it, as they are written. */
  function checkTotals(panel: HTMLElement) {
    const totals = [...panel.querySelectorAll('.sum-row.is-total')]
    expect(totals.length).toBeGreaterThan(0)
    for (const total of totals) {
      const rows = [...total.parentElement!.querySelectorAll('.sum-row:not(.is-total) dd')]
      expect(Math.round(rows.reduce((sum, r) => sum + number(r), 0) * 100) / 100).toBe(number(total.querySelector('dd')))
    }
  }
  const total = (panel: HTMLElement) => number(panel.querySelector('.is-total dd'))

  it('their share: the value less the debt, and the split between them', async () => {
    seed()
    await open()
    const panel = await openPanel('.own-yours')
    checkTotals(panel)
    expect(total(panel)).toBe(1_439_000)
    expect(number(document.querySelector('.big'))).toBe(1_439_000)
    const [a, b] = [...panel.querySelectorAll('.split-val')].map(number)
    expect(Math.round((a + b) * 100) / 100).toBe(1_439_000)
    // The page can still be used beside it.
    expect(panel.matches(':modal')).toBe(false)
  })

  it('the debt, part by part', async () => {
    seed()
    await open()
    const panel = await openPanel('.own-bank')
    checkTotals(panel)
    expect(total(panel)).toBe(2_961_000)
    expect([...panel.querySelectorAll('.sum-row')].slice(0, 2).map(text)).toEqual(['Bunden del1 967 000', 'Rörlig del994 000'])
  })

  it('what has been paid in', async () => {
    seed()
    await open()
    const panel = await openFigure('Inbetalt hittills')
    checkTotals(panel)
    // 4 000 000 for the home, 2 961 000 of it still the bank's.
    expect(total(panel)).toBe(1_039_000)
    expect(number(document.querySelector('.fig[data-wanted] b'))).toBe(1_039_000)
    const [a, b] = [...panel.querySelectorAll('.split-val')].map(number)
    expect(Math.round((a + b) * 100) / 100).toBe(1_039_000)
  })

  it('the interest, with the deduction taken off', async () => {
    seed()
    await open()
    const panel = await openFigure('Ränta i år')
    checkTotals(panel)
    // 4 900 + 2 490 + 4 950 + 2 500 = 14 840, less 30 %.
    expect(number(document.querySelector('.fig[data-wanted] b'))).toBe(14_840)
    expect(total(panel)).toBe(10_388)
  })

  it('the interest for all time, with the deduction counted year by year', async () => {
    const data = everything()
    const row = data.payments.find((p) => p.kind === 'interest')!
    seed({ payments: [{ ...row, id: 'y1', date: '2024-06-30', amount: 120_000 }, { ...row, id: 'y2', date: '2025-06-30', amount: 90_000 }] })
    await open()
    act(() => screen.getByRole('radio', { name: 'Allt' }).click())
    const panel = await openFigure('Ränta sedan start')
    checkTotals(panel)
    // 210 000 less 34 200 (30 000 + 21 % of 20 000) and 27 000. As one year it would be 156 900.
    expect(total(panel)).toBe(148_800)
    expect(panel).toHaveTextContent('Avdraget räknas för varje kalenderår för sig.')
  })

  it('shows öre when whole kronor would be one krona off', async () => {
    const data = everything()
    seed({ payments: data.payments.map((p) => (p.balance_after == null ? p : { ...p, balance_after: p.balance_after + 0.4 })) })
    await open()
    const panel = await openPanel('.own-bank')
    // 1 967 000,40 + 994 000,40 = 2 961 000,80.
    expect([...panel.querySelectorAll('.sum dd')].slice(0, 3).map(text)).toEqual(['1 967 000,40 kr', '994 000,40 kr', '2 961 000,80 kr'])
    checkTotals(panel)
  })

  it('hides the split without tracking, and offers it', async () => {
    seed({ settings: defaultSettings() })
    await open()
    const panel = await openPanel('.own-yours')
    expect(panel.querySelector('.split-card')).toBeNull()
    expect(panel.querySelector('.split-cta')).toBeInTheDocument()
    expect((await openFigure('Inbetalt hittills')).querySelector('.split-card')).toBeNull()
  })
})

describe('approving from Payments', () => {
  const added = async () => {
    await waitFor(() => expect(Store.addPayments).toHaveBeenCalledTimes(1))
    return vi.mocked(Store.addPayments).mock.calls[0][0].map((r) => r.loan_part_id + ' ' + r.kind)
  }
  beforeEach(() => {
    seed()
    vi.mocked(Store.addPayments).mockResolvedValue([])
  })

  it('all of it', async () => {
    await open('/?view=payments')
    await userEvent.click(screen.getByRole('button', { name: 'Godkänn alla rader' }))
    expect(await added()).toEqual(['p1 interest', 'p1 payment', 'p2 interest', 'p2 payment'])
  })
  it('one part, which closes its panel', async () => {
    await open('/?view=payments')
    const panel = await openCharge('p2')
    await userEvent.click(within(panel).getByRole('button', { name: 'Godkänn Rörlig del' }))
    expect(await added()).toEqual(['p2 interest', 'p2 payment'])
    await waitFor(() => expect(panel.open).toBe(false))
  })
  it('one row, which leaves the panel open for the other', async () => {
    await open('/?view=payments')
    const panel = await openCharge('p2')
    await userEvent.click(within(panel).getAllByRole('button', { name: 'Godkänn rad' })[0])
    expect(await added()).toEqual(['p2 interest'])
    expect(panel.open).toBe(true)
  })
})

describe('deleting all payments', () => {
  const ask = async (item: RegExp) => {
    await choose('Mer', item)
    return screen.findByRole('dialog', { name: /^Ta bort/ })
  }
  const answer = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: /^Ta bort/ }))
  const removed = () => vi.mocked(Store.removePayment).mock.calls.map(([id]) => id).sort()
  beforeEach(() => {
    seed()
    vi.mocked(Store.removePayment).mockResolvedValue(undefined as never)
  })

  it('takes every payment of the agreement they have now, and says that the older ones are kept', async () => {
    await open('/?view=payments')
    const dialog = await ask(/^Ta bort alla betalningar$/)
    expect(dialog).toHaveTextContent('Gäller alla lånedelar och alla typer')
    expect(dialog).toHaveTextContent('Betalningar på tidigare avtal är kvar.')
    await answer(dialog)
    await waitFor(() => expect(removed()).toEqual(['b1-nov', 'b1-oct', 'b2-nov', 'b2-oct', 'dp', 'extra', 'i1-nov', 'i1-oct', 'i2-nov', 'i2-oct']))
  })

  it('takes one part when the list is filtered on it, and names it', async () => {
    await open('/?view=payments')
    act(() => screen.getByRole('radio', { name: 'Rörlig del' }).click())
    const dialog = await ask(/^Ta bort alla på Rörlig del$/)
    expect(dialog).toHaveTextContent('Gäller bara Rörlig del, men alla typer')
    await answer(dialog)
    await waitFor(() => expect(removed()).toEqual(['b2-nov', 'b2-oct', 'i2-nov', 'i2-oct']))
  })

  it('is as wide with a filter on the type, and says that hidden rows go too', async () => {
    await open('/?view=payments')
    act(() => screen.getByRole('radio', { name: 'Extra' }).click())
    expect(ledgerRows()).toHaveLength(1)
    const dialog = await ask(/^Ta bort alla betalningar$/)
    expect(dialog).toHaveTextContent('Ta bort 10 betalningar?')
    expect(dialog).toHaveTextContent('Även de som inte visas i listan nu tas bort.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(removed()).toEqual([])
  })

  it('is only in the menu on Payments', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Mer' }))
    expect(screen.queryByRole('menuitem', { name: /Ta bort/ })).toBeNull()
  })
})

describe('importing', () => {
  const statement = (name = 'bank.csv') => {
    const csv = 'Datum;Specifikation;Belopp;Saldo\n2026-09-30;Ränta;5000;1993000\n2026-09-30;Betalning;8000;1993000\n'
    const file = new File([csv], name, { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(csv) })
    return file
  }
  const drop = (files: File[], target: Element = document.querySelector('main')!) => fireEvent.drop(target, { dataTransfer: { types: ['Files'], files } })

  it('starts by dropping a file on Overview, and survives a change of view', async () => {
    seed()
    const router = await open()
    fireEvent.dragOver(document.querySelector('main')!, { dataTransfer: { types: ['Files'] } })
    expect(document.querySelector('.drop-veil')).toHaveTextContent('Släpp filerna för att importera')
    drop([statement()])
    expect(document.querySelector('.drop-veil')).toBeNull()
    await waitFor(() => expect(document.querySelector('.import-config')).toBeInTheDocument())
    expect(router.state.location.search).toBe('?view=payments')
    expect(document.activeElement).toBe(document.getElementById('import'))

    act(() => screen.getAllByRole('radio', { name: 'Hoppa över' })[0].click())
    const review = text(document.querySelector('.triage-summary'))
    await openView('loan')
    expect(document.querySelector('.import-config')).toBeNull()
    expect(screen.getByRole('link', { name: /^Betalningar.*en import är öppen/ })).toBeInTheDocument()
    await openView('payments')
    expect(text(document.querySelector('.file-pill'))).toContain('bank.csv')
    expect(text(document.querySelector('.triage-summary'))).toBe(review)
  })

  it('puts a file dropped during a review in the queue', async () => {
    seed()
    await open()
    drop([statement()])
    await waitFor(() => expect(document.querySelector('.import-config')).toBeInTheDocument())
    await openView('overview')
    drop([statement('next.csv')])
    await waitFor(() => expect(document.querySelector('.queue-info')).toHaveTextContent('1 fil i kö'))
    expect(text(document.querySelector('.file-pill'))).toContain('bank.csv')
  })

  it('ignores files over an open dialog, and text that is dragged', async () => {
    seed()
    await open()
    fireEvent.dragOver(document.querySelector('main')!, { dataTransfer: { types: ['text/plain'] } })
    expect(document.querySelector('.drop-veil')).toBeNull()
    await choose('Lägg till', 'Betalning')
    await screen.findByRole('dialog', { name: 'Lägg till betalning' })
    drop([statement()])
    await act(async () => {})
    expect(document.querySelector('#import')).toBeNull()
  })

  it('opens from the menu on any view, and closes again', async () => {
    seed()
    await open('/?view=whatif')
    await openImport()
    await userEvent.click(within(document.getElementById('import')!).getByRole('button', { name: 'Stäng' }))
    expect(document.getElementById('import')).toBeNull()
  })
})

describe('before there is a loan', () => {
  const noViews = () => {
    expect(screen.queryByRole('navigation', { name: 'Vyer' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lägg till' })).toBeNull()
    expect(document.querySelector('.own, #betalningar, .timeline, #extraAmort')).toBeNull()
  }
  const nothing = { banks: [], mortgages: [], loan_parts: [], rate_periods: [], payments: [], valuations: [] }

  it.each(['/', '/?view=payments', '/?view=whatif'])('%s: only the first step, but the settings can be reached', async (at) => {
    seed(nothing)
    await open(at)
    expect(screen.getByRole('button', { name: 'Skapa bolåneavtal' })).toBeInTheDocument()
    noViews()
    await choose('Mer', 'Inställningar')
    expect(await screen.findByRole('dialog', { name: 'Inställningar' })).toBeInTheDocument()
  })

  it('takes no dropped file', async () => {
    seed(nothing)
    await open()
    fireEvent.drop(document.querySelector('main')!, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.csv')] } })
    await act(async () => {})
    expect(document.querySelector('#import')).toBeNull()
  })
})

describe('the ledger', () => {
  it('sums a month from the bank’s Betalning, without adding its interest again', async () => {
    seed()
    await open()
    await openLedger()
    const november = document.querySelector('[data-month="2026-11"]')
    // 7 900 + 5 490 + 20 000 extra. Interest 7 390, so 26 000 is paid off.
    expect(text(november)).toContain('33 390 kr')
    expect(text(november)).toContain('26 000 kr amorterat · 7 390 kr ränta')
    expect(text(document.querySelector('[data-year="2026"]'))).toContain('32 000 kr amorterat · 14 840 kr ränta')
  })

  it('starts a new payment as what the list is filtered on', async () => {
    seed()
    await open()
    await openLedger('Extra')
    await choose('Lägg till', 'Betalning')
    const dialog = await screen.findByRole('dialog', { name: 'Lägg till betalning' })
    expect(within(dialog).getByLabelText('Typ')).toHaveDisplayValue('Extra amortering')
  })

  it('copies a payment to the other parts from its panel', async () => {
    seed()
    await open()
    await openLedger()
    await userEvent.click(paymentRow('b1-nov'))
    await userEvent.click(document.querySelector('.panel-copy')!)
    expect(await screen.findByRole('dialog', { name: /Kopiera/ })).toHaveTextContent('Rörlig del')
  })
})

it('explains a part, with its share of the price', async () => {
  seed()
  await open()
  await openView('loan')
  const panel = await openPart('p1')
  const shares = [...panel.querySelectorAll('.sum:last-of-type dd')].map(number)
  // 1 967 000, 994 000 and 1 039 000 of 4 000 000.
  expect(shares).toEqual([49.18, 24.85, 25.97])
})

it('has its views and panels in English', async () => {
  seed({ rate_periods: [period('r1', 'p1', '2027-01-01'), period('r2', 'p2', null)] })
  await open('/', 'en')
  expect(within(screen.getByRole('navigation', { name: 'Views' })).getAllByRole('link').map((l) => l.textContent))
    .toEqual(['Overview', 'Payments', 'Loan & rates', 'What if'])
  expect(text(coming('rate-end'))).toContain('New rate needed for Bunden del')
  expect(text(coming('rate-end'))).toContain('in 22 days')
  expect(within(coming('charge')!).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  expect(await openPanel('.own-bank')).toHaveTextContent('Left to pay the bank')
  await openLedger()
  expect(text(document.querySelector('[data-month="2026-11"]'))).toContain('paid off')
})
