// @vitest-environment jsdom
// Plan 213, stage 5 — the What if view on the real store and an in-memory cloud: what
// is shown, and when the rate is saved. The formulas are tested in
// lib/mortgage-whatif.test.ts and bolanekoll/whatIf.test.ts.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import { loadBudget } from '../lib/hushallsbudget-store'
import type { Lang } from '../lib/i18n/lang'
import { activateSyncIdentity, syncCoordinator } from '../lib/sync'
import { createSupabaseMock } from '../lib/testSupabaseMock'
import { openLedger, openView } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'
import Bolanekoll from './Bolanekoll'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('../lib/supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('../lib/hushallsbudget', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/hushallsbudget')>(), computeBudget: () => ({ costsJoint: 40_000 }),
}))
vi.mock('../components/AnimatedNumber', () => ({
  Money: ({ value }: { value: number }) => <span>{Math.round(value).toLocaleString('sv-SE')} kr</span>,
  Percent: ({ value }: { value: number }) => <span>{value}</span>,
  Num: ({ value }: { value: number }) => <span>{value}</span>,
}))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))
vi.mock('../components/usePersonIdentity', () => ({
  usePersonIdentity: () => ({ personFor: () => null, isMe: () => false, myToolSlot: () => null }),
}))

type Row = Record<string, unknown>
const cloud = () => holder.current
const CREATED = '2024-01-01T10:00:00.000Z'
const part = (id: string, over: Row = {}) => ({
  id, created_at: CREATED, label: 'Del ' + id, loan_number: '', start_balance: 3_000_000, start_date: '2024-01-01',
  archived: false, mortgage_id: 'm1', original_balance: 3_000_000, original_date: '2024-01-01', planned_amortization: 5_100,
  planned_amortization_start: null, planned_amortization_end: null, revision: 1, ...over,
})
const payment = (id: string, over: Row = {}) => ({
  id, created_at: CREATED, loan_part_id: 'p1', date: '2026-11-30', kind: 'payment', description: '', amount: 12_370.93,
  balance_after: 2_726_600, paid_by: 'joint', source: 'bank.csv', is_insats: false, paid_split: null, mortgage_id: null, revision: 1, ...over,
})
let saves: unknown[] = []
const savedRate = () => (cloud().tables.tool_state[0].data as Row).what_if_rate_pct

/** 2 726 600 kr left at 3,2 %, with 5 100 kr a month set. */
function seed(over: Record<string, Row[]> = {}, settings: Row = {}) {
  const { tables, control } = cloud()
  for (const name of Object.keys(tables)) delete tables[name]
  Object.assign(tables, {
    mortgage_banks: [{ id: 'b1', created_at: CREATED, label: 'Min bank', revision: 1, year_basis: 360, year_basis_source: 'declared', billing: 'month-end', billing_source: 'declared', charge_basis: 'days', charge_basis_source: 'declared', catalog_id: null }],
    mortgages: [{ id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2024-01-01', archived: false, end_date: null, income_surcharge: null, revision: 1 }],
    mortgage_loan_parts: [part('p1')],
    mortgage_rate_periods: [{ id: 'r1', created_at: CREATED, loan_part_id: 'p1', start_date: '2024-01-01', end_date: null, rate: 3.2, rate_type: 'rörlig', revision: 1 }],
    mortgage_payments: [payment('b'), payment('i', { kind: 'interest', amount: 7_270.93 })],
    mortgage_valuations: [{ id: 'v1', created_at: CREATED, date: '2026-01-01', value: 4_400_000, note: '', is_purchase: true, revision: 1 }],
    tool_state: [{ tool: 'bolanekoll-settings', data: settings, revision: 1 }],
    ...over,
  })
  saves = []
  control.onRpc = (name, args) => { if (name.includes('tool_state')) saves.push(args) }
}
function setOnline(online: boolean) {
  const { control } = cloud()
  control.fail = !online
  for (const table of ['tool_state', 'sync_apply_tool_state', 'mortgage_banks', 'mortgages', 'mortgage_loan_parts', 'mortgage_payments', 'mortgage_rate_periods', 'mortgage_valuations']) {
    if (online) delete control.errors[table]
    else control.errors[table] = { message: 'Failed to fetch', status: 0 }
  }
}

let household = 0
beforeEach(() => installNativeDialog())
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T10:00:00') })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('scrollTo', vi.fn())
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  setOnline(true)
  seed()
  activateSyncIdentity({ userId: 'u1', householdId: `w${++household}` })
})
afterEach(() => {
  cloud().control.onRpc = null
  vi.mocked(loadBudget).mockResolvedValue(null)
  vi.useRealTimers()
})

async function open(lang: Lang = 'sv') {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }], { initialEntries: ['/?view=whatif'] })
  render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
  await waitFor(() => expect(document.querySelector('#extraAmort')).toBeInTheDocument())
  await act(async () => {})
  return userEvent.setup({ delay: null })
}
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s/g, ' ')
const slider = (name = 'Snittränta') => screen.getByRole<HTMLInputElement>('slider', { name })
const extraSlider = () => slider('Extra amortering per månad')
const field = () => document.querySelector<HTMLInputElement>('#whatIfRate')!
const extraField = () => document.querySelector<HTMLInputElement>('#extraAmort')!
/** Today, What if and Difference of a row. */
const row = (name: string) => within(screen.getByRole('rowheader', { name }).closest('tr')!).getAllByRole('cell').map(text)
const big = () => text(document.querySelector('.whatif-result'))
const message = () => document.querySelector('.bk-toast.show')?.textContent ?? null
const drag = (el: HTMLElement, ...values: number[]) => { for (const value of values) fireEvent.input(el, { target: { value } }) }
/** What a browser sends when the thumb is let go. */
const letGo = (el: HTMLElement) => fireEvent(el, new Event('change', { bubbles: true }))
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)) })

describe('the comparison', () => {
  it('starts as today, with no difference', async () => {
    await open()
    // 2 726 600 × 3,2 % / 12 = 7 270,93. + 5 100 = 12 370,93. − 30 % of the interest = 10 189,65.
    expect(row('Ränta')).toEqual(['7 270,93', '7 270,93', '0,00'])
    expect(row('Amortering')).toEqual(['5 100,00', '5 100,00', '0,00'])
    expect(row('Summa')).toEqual(['12 370,93', '12 370,93', '0,00'])
    expect(row('Ränteavdrag (uppsk.)')).toEqual(['−2 181,28', '−2 181,28', '0,00'])
    expect(row('Efter ränteavdrag')).toEqual(['10 189,65', '10 189,65', '0,00'])
    expect(big()).toBe('Till banken varje månad12 371 krSamma som idag')
    // 535, 0 and 104 months from December 2026.
    expect(row('Skuldfri')).toEqual(['Juli 2071', 'Juli 2071', 'Samma'])
    expect(row('70 % belåningsgrad')).toEqual(['nu', 'nu', 'Samma'])
    expect(row('50 % belåningsgrad')).toEqual(['Aug. 2035', 'Aug. 2035', 'Samma'])
    expect(screen.queryByRole('rowheader', { name: 'Din andel' })).toBeNull()
    expect(saves).toHaveLength(0)
  })

  it('a rate and an extra amount change "Tänk om" and the difference, never "Idag"', async () => {
    vi.mocked(loadBudget).mockResolvedValue({} as Awaited<ReturnType<typeof loadBudget>>)
    await open()
    drag(slider(), 4.2)
    drag(extraSlider(), 3_000)
    // 9 543,10 + 8 100 = 17 643,10. Difference 5 272,17, a year 63 266,04.
    expect(row('Ränta')).toEqual(['7 270,93', '9 543,10', '+2 272,17'])
    expect(row('Amortering')).toEqual(['5 100,00', '8 100,00', '+3 000,00'])
    expect(row('Summa')).toEqual(['12 370,93', '17 643,10', '+5 272,17+63 266 kr per år'])
    expect(row('Ränteavdrag (uppsk.)')).toEqual(['−2 181,28', '−2 862,93', '−681,65'])
    expect(row('Efter ränteavdrag')).toEqual(['10 189,65', '14 780,17', '+4 590,52'])
    expect(big()).toBe('Till banken varje månad17 643 kr5 272 kr mer än idag')
    // Shared 40 000 → 45 272,17. Half: 20 000 → 22 636,09. A year 31 633.
    expect(row('Din andel')).toEqual(['20 000,00', '22 636,09', '+2 636,09+31 633 kr per år'])
    // 337 months instead of 535: 198 months = 16 years 6 months. 66 instead of 104: 38 = 3 years 2 months.
    expect(row('Skuldfri')).toEqual(['Juli 2071', 'Jan. 2055', '16 år 6 mån tidigare'])
    expect(row('50 % belåningsgrad')).toEqual(['Aug. 2035', 'Juni 2032', '3 år 2 mån tidigare'])
  })

  it('without the deduction there is no row for it', async () => {
    seed({}, { ranteavdrag: false })
    await open()
    expect(screen.queryByRole('rowheader', { name: /avdrag/ })).toBeNull()
    expect(text(document.querySelector('.whatif-forecast'))).not.toContain('avdrag')
  })

  it('says which amortisation it counts with', async () => {
    seed({ mortgage_loan_parts: [part('p1', { planned_amortization: null })] })
    await open()
    // 273 400 kr in the 34 months from January 2024 to November 2026.
    expect(row('Amortering')[0]).toBe('8 041,18')
    expect(document.querySelector('.whatif-notes')).toHaveTextContent('Inget belopp är angett på lånedelarna, så amorteringen är snittet av vad ni har betalat hittills.')
  })

  it('names the parts that have no set amount when another one has', async () => {
    seed({ mortgage_loan_parts: [part('p1'), part('p2', { planned_amortization: null })] })
    await open()
    expect(row('Amortering')[0]).toBe('5 100,00')
    const notes = document.querySelector('.whatif-notes')
    expect(notes).toHaveTextContent('Utan angivet belopp, och räknas som 0 kr: Del p2.')
    // It has no rate either: the average of the other is used for the whole debt.
    expect(notes).toHaveTextContent('Utan ränta idag: Del p2. Där räknas snittet av de andra.')
  })

  it('an interest-only loan is never paid off, until there is an extra amount', async () => {
    seed({ mortgage_loan_parts: [part('p1', { planned_amortization: 0 })] })
    await open()
    expect(row('Skuldfri')).toEqual(['Aldrig', 'Aldrig', 'Samma'])
    expect(row('50 % belåningsgrad')).toEqual(['—', '—', '—'])
    expect(screen.getByText(/Endast ränta — skulden ligger still/)).toBeInTheDocument()
    drag(extraSlider(), 10_000)
    // 2 726 600 / 10 000 = 272,66 → 273 months.
    expect(row('Skuldfri')).toEqual(['Aldrig', 'Sep. 2049', '—'])
    expect(screen.queryByText(/Endast ränta/)).toBeNull()
  })

  it('without a rate there is no monthly cost, but the extra amount still moves the date', async () => {
    seed({ mortgage_rate_periods: [] })
    await open()
    expect(screen.queryByRole('slider', { name: 'Snittränta' })).toBeNull()
    expect(screen.getByText('Månadskostnaden visas när lånet har en ränta för idag. Lägg in den under Lån & räntor.')).toBeInTheDocument()
    drag(extraSlider(), 3_000)
    expect(row('Amortering')).toEqual(['5 100,00', '8 100,00', '+3 000,00'])
    expect(row('Skuldfri')[1]).toBe('Jan. 2055')
  })

  it('without a property value there is no loan-to-value', async () => {
    seed({ mortgage_valuations: [] })
    await open()
    expect(screen.queryByRole('rowheader', { name: /belåningsgrad/ })).toBeNull()
    expect(row('Skuldfri')[0]).toBe('Juli 2071')
  })

  it('the debt year by year, as a table beside the page', async () => {
    const user = await open()
    drag(extraSlider(), 3_000)
    await user.click(screen.getByRole('button', { name: 'Visa som tabell' }))
    const panel = await screen.findByRole('dialog', { name: 'Skulden i slutet av varje år' })
    const rows = within(panel).getAllByRole('row').map(text)
    expect(rows[1]).toBe('20262 726 6002 726 600')
    // − 12 × 5 100 = 61 200, and − 12 × 8 100 = 97 200.
    expect(rows[2]).toBe('20272 665 4002 629 400')
    expect(rows.at(-1)).toBe('207100')
  })

  it('in English', async () => {
    await open('en')
    drag(slider('Average rate'), 4.2)
    expect(row('Total')[2]).toBe('+2 272,17+27 266 kr a year')
    expect(big()).toBe('To the bank each month14 643 kr2 272 kr more than today')
    expect(slider('Average rate')).toHaveAttribute('aria-valuetext', '4,20 %')
  })
})

describe('the sliders', () => {
  it('have a range, a step and a value in words, and the field shows the same', async () => {
    await open()
    expect(slider()).toMatchObject({ min: '0', max: '10', step: '0.05' })
    expect(extraSlider()).toMatchObject({ min: '0', max: '15000', step: '250' })
    drag(slider(), 4.25)
    drag(extraSlider(), 3_000)
    expect(field()).toHaveValue('4.25')
    expect(slider()).toHaveAttribute('aria-valuetext', '4,25 %')
    expect(text(extraSlider().attributes.getNamedItem('aria-valuetext') as never)).toBe('3 000 kr')
    expect(extraField().value.replace(/\s/g, ' ')).toBe('3 000')
  })

  it('a saved 11 % shows as 11 %, and touching the slider without moving it changes nothing', async () => {
    seed({}, { what_if_rate_pct: 11 })
    await open()
    expect(field()).toHaveValue('11.00')
    expect(slider()).toHaveValue('10')
    expect(slider()).toHaveAttribute('aria-valuetext', '11,00 %')
    // 2 726 600 × 11 % / 12
    expect(row('Ränta')[1]).toBe('24 993,83')
    act(() => slider().focus())
    letGo(slider())
    act(() => slider().blur())
    await settle()
    expect(saves).toHaveLength(0)
    expect(field()).toHaveValue('11.00')
  })

  it('the fields take finer steps and values beyond the slider', async () => {
    const user = await open()
    await user.clear(field())
    await user.type(field(), '12,34{Enter}')
    await waitFor(() => expect(savedRate()).toBe(12.34))
    await user.clear(extraField())
    await user.type(extraField(), '20000')
    await user.tab()
    expect(row('Amortering')[2]).toBe('+20 000,00')
    expect(extraSlider()).toHaveValue('15000')
    expect(extraSlider().getAttribute('aria-valuetext')!.replace(/\s/g, ' ')).toBe('20 000 kr')
  })

  it('an extra amount that is not one says so, and counts as none', async () => {
    const user = await open()
    await user.type(extraField(), '-500')
    await user.tab()
    expect(screen.getByText('Skriv ett belopp på 0 eller mer.')).toBeInTheDocument()
    expect(extraField()).toHaveValue('-500')
    expect(row('Amortering')[2]).toBe('0,00')
  })

  it('reads out the result once, when it has been still for a moment', async () => {
    await open()
    const status = () => text(document.querySelector('.whatif [role="status"]'))
    const before = status()
    drag(extraSlider(), 1_000, 2_000, 3_000)
    expect(status()).toBe(before)
    await waitFor(() => expect(status()).toBe('15 371 kr till banken varje månad. 3 000 kr mer än idag. Skuldfri: Jan. 2055.'), { timeout: 2_000 })
  })
})

describe('saving the rate', () => {
  it('a drag from 3 to 5 % saves once, when it is let go, and not again on blur', async () => {
    await open()
    act(() => slider().focus())
    drag(slider(), 3, 3.5, 4, 4.5, 5)
    await settle()
    expect(saves).toHaveLength(0)
    expect(field()).toHaveValue('5.00')
    letGo(slider())
    act(() => slider().blur())
    await waitFor(() => expect(savedRate()).toBe(5))
    await settle()
    expect(saves).toHaveLength(1)
    expect(message()).toBe('Inställningar sparade.')
    expect(field()).toHaveValue('5.00')
  })

  it('a held arrow key saves once, when it comes up', async () => {
    await open()
    fireEvent.keyDown(slider(), { key: 'ArrowRight' })
    for (const value of [3.25, 3.3, 3.35]) { drag(slider(), value); letGo(slider()) }
    await settle()
    expect(saves).toHaveLength(0)
    fireEvent.keyUp(slider(), { key: 'ArrowRight' })
    act(() => slider().blur())
    await waitFor(() => expect(savedRate()).toBe(3.35))
    await settle()
    expect(saves).toHaveLength(1)
  })

  it('back to where it was saves nothing', async () => {
    seed({}, { what_if_rate_pct: 4 })
    await open()
    drag(slider(), 4.5, 4)
    letGo(slider())
    await settle()
    expect(saves).toHaveLength(0)
  })

  it('nor back to today’s rate when none is saved', async () => {
    await open()
    drag(slider(), 4.5, 3.2)
    letGo(slider())
    await settle()
    expect(saves).toHaveLength(0)
    expect(row('Summa')[2]).toBe('0,00')
  })

  it('a finger that lands on a slider and scrolls the page changes nothing', async () => {
    await open()
    for (const [el, value] of [[slider(), 8], [extraSlider(), 9_000]] as const) {
      fireEvent.pointerDown(el)
      drag(el, value)
      fireEvent.pointerCancel(el)
      letGo(el)
    }
    await settle()
    expect(saves).toHaveLength(0)
    expect(field()).toHaveValue('3.20')
    expect(extraField()).toHaveValue('')
  })

  it('and keeps a rate that could not be saved, with its way to try again', async () => {
    await open()
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    drag(slider(), 5)
    letGo(slider())
    await screen.findByText('Kunde inte spara räntan. Försök igen.')
    full.mockRestore()
    fireEvent.pointerDown(slider())
    drag(slider(), 8)
    fireEvent.pointerCancel(slider())
    expect(field()).toHaveValue('5.00')
    act(() => screen.getByRole('button', { name: 'Spara igen' }).click())
    await waitFor(() => expect(savedRate()).toBe(5))
  })

  it('the extra amount is never saved', async () => {
    await open()
    drag(extraSlider(), 3_000)
    letGo(extraSlider())
    act(() => screen.getByRole('button', { name: /Betala 3\s000 kr extra/ }).click())
    await settle()
    expect(saves).toHaveLength(0)
  })

  it('the presets are counted from today', async () => {
    await open()
    act(() => screen.getByRole('button', { name: 'Räntan går upp 1 procentenhet' }).click())
    await waitFor(() => expect(savedRate()).toBe(4.2))
    act(() => screen.getByRole('button', { name: 'Räntan blir 5 %' }).click())
    await waitFor(() => expect(savedRate()).toBe(5))
    act(() => screen.getByRole('button', { name: 'Räntan går upp 1 procentenhet' }).click())
    await waitFor(() => expect(savedRate()).toBe(4.2))
    expect(saves).toHaveLength(3)
  })

  it('a value chosen while the one before is being saved is not put back, and is saved after it', async () => {
    await open()
    drag(slider(), 4)
    letGo(slider())
    drag(slider(), 4.5)
    letGo(slider())
    drag(slider(), 6)
    await waitFor(() => expect(savedRate()).toBe(4.5))
    await settle()
    expect(field()).toHaveValue('6.00')
    expect(saves).toHaveLength(2)
    letGo(slider())
    await waitFor(() => expect(savedRate()).toBe(6))
  })

  it('a refused save says so and keeps the value; it is tried again only when asked to', async () => {
    const user = await open()
    const { control } = cloud()
    // Nothing is stored on this device either.
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    act(() => slider().focus())
    drag(slider(), 4.5, 5)
    letGo(slider())
    expect(await screen.findByText('Kunde inte spara räntan. Försök igen.')).toBeInTheDocument()
    expect(message()).not.toBeNull()
    act(() => slider().blur())
    await settle()
    expect(field()).toHaveValue('5.00')
    expect(row('Ränta')[1]).toBe('11 360,83') // 2 726 600 × 5 % / 12
    expect(savedRate()).toBeUndefined()
    full.mockRestore()
    expect(control.fail).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Spara igen' }))
    await waitFor(() => expect(savedRate()).toBe(5))
    expect(screen.queryByText('Kunde inte spara räntan. Försök igen.')).toBeNull()
    expect(field()).toHaveValue('5.00')
  })

  it('a conflict with another device is shown as an error, not as saved', async () => {
    await open()
    cloud().tables.tool_state[0].revision = 9
    drag(slider(), 5)
    // The other device's change arrives between the read and the write.
    cloud().control.onRpc = (name) => { if (name.includes('tool_state')) cloud().tables.tool_state[0].revision = 12 }
    letGo(slider())
    expect(await screen.findByText('Kunde inte spara räntan. Försök igen.')).toBeInTheDocument()
    expect(message()).toBe('Ändringen krockade med en nyare version. Ladda om och försök igen.')
    expect(field()).toHaveValue('5.00')
  })

  it('offline: the value stays, the message says it is not in the cloud, and it is sent once later', async () => {
    await open()
    setOnline(false)
    drag(slider(), 4, 5)
    letGo(slider())
    await waitFor(() => expect(message()).toBe('Räntan är ändrad. Inte sparat i molnet än.'))
    expect(field()).toHaveValue('5.00')
    expect(screen.queryByText('Kunde inte spara räntan. Försök igen.')).toBeNull()
    act(() => slider().blur())
    await settle()
    expect(syncCoordinator.getOutbox()).toHaveLength(1)
    setOnline(true)
    await act(() => syncCoordinator.replay())
    expect(syncCoordinator.getOutbox()).toEqual([])
    expect(savedRate()).toBe(5)
    expect(field()).toHaveValue('5.00')
  })
})

describe('back to today’s numbers', () => {
  const reset = () => act(() => screen.getByRole('button', { name: 'Tillbaka till dagens siffror' }).click())

  it('saves that there is no rate, and clears the extra amount', async () => {
    seed({}, { what_if_rate_pct: 11 })
    await open()
    drag(extraSlider(), 3_000)
    reset()
    await waitFor(() => expect(savedRate()).toBeNull())
    expect(saves).toHaveLength(1)
    expect(field()).toHaveValue('3.20')
    expect(extraField()).toHaveValue('')
    expect(row('Summa')).toEqual(['12 370,93', '12 370,93', '0,00'])
  })

  it('writes nothing when no rate is saved', async () => {
    await open()
    drag(slider(), 4)
    drag(extraSlider(), 3_000)
    reset()
    await settle()
    expect(saves).toHaveLength(0)
    expect(field()).toHaveValue('3.20')
  })

  it('stays at today’s numbers when it can not be saved, and says so', async () => {
    seed({}, { what_if_rate_pct: 11 })
    await open()
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    reset()
    expect(await screen.findByText('Kunde inte spara räntan. Försök igen.')).toBeInTheDocument()
    expect(field()).toHaveValue('3.20')
    full.mockRestore()
  })
})

describe('with the rest of the tool', () => {
  it('a rate that is not let go and an extra amount survive a change of view', async () => {
    await open()
    drag(slider(), 4.5)
    drag(extraSlider(), 3_000)
    await openView('overview')
    await openView('whatif')
    expect(field()).toHaveValue('4.50')
    expect(row('Amortering')[2]).toBe('+3 000,00')
    expect(saves).toHaveLength(0)
  })

  it('only a rate that is saved takes the undo of an earlier delete away', async () => {
    const user = await open()
    await openLedger()
    await user.click(document.querySelector<HTMLElement>('.pay-row[data-payment-id="i"]')!)
    await user.click(within(document.querySelector<HTMLElement>('dialog[open]')!).getByRole('button', { name: 'Ta bort' }))
    const undo = () => within(document.querySelector<HTMLElement>('.undo-toast')!).queryByRole('button', { name: 'Ångra' })
    await waitFor(() => expect(undo()).toBeInTheDocument())
    await openView('whatif')
    drag(slider(), 4, 3.2)
    act(() => slider().focus())
    act(() => slider().blur())
    await user.click(screen.getByRole('button', { name: 'Mer' }))
    expect(screen.getByRole('menuitem', { name: /^Ångra/ })).not.toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Escape}')
    drag(slider(), 4)
    letGo(slider())
    await waitFor(() => expect(savedRate()).toBe(4))
    await user.click(screen.getByRole('button', { name: 'Mer' }))
    expect(screen.getByRole('menuitem', { name: /^Ångra/ })).toHaveAttribute('aria-disabled', 'true')
  })
})
