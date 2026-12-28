// @vitest-environment jsdom
// Adding, deleting and changing homes, and taking it back. The real store, storage
// and sync run; only the Supabase client is a stand-in, and like the database it
// refuses an id that has been deleted.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('../lib/testSupabaseMock').createSupabaseMock>,
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

import { LanguageProvider } from '../components/LanguageProvider'
import PersistenceNotice from '../components/PersistenceNotice'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Inputs } from '../lib/calc'
import * as BudgetStore from '../lib/hushallsbudget-store'
import * as MortgageStore from '../lib/mortgage-store'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import { flushScenarioSave, useStore } from '../store/useStore'
import { choose } from '../test/bolanekoll'
import { openFigures, purchaseRouter } from '../test/homePurchase'
import { installNativeDialog } from '../test/nativeDialog'

const VILLA = { ...DEFAULT_INPUTS, newPrice: 6_000_000, deposit: 1_500_000, interestRateA: 3.45 }
const row = (id: string, name: string, inputs: Inputs) => ({ id, name, saved_at: '2026-07-01T00:00:00.000Z', revision: 1, inputs, constants: { ...DEFAULT_CONSTANTS, lagfartPct: 2 } })
const cloud = () => holder.current.tables.scenarios as ReturnType<typeof row>[]
const inCloud = (name: string) => cloud().find((home) => home.name === name)
const settle = async () => {
  act(flushScenarioSave)
  await act(async () => { await syncCoordinator.waitForIdle() })
}
const undo = () => screen.findByRole('button', { name: 'Ångra' })
const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const names = () => [...document.querySelectorAll('.bo-open')].map((button) => button.textContent)

async function open(path: string) {
  const router = purchaseRouter(path)
  render(<LanguageProvider initial="sv"><RouterProvider router={router} /><PersistenceNotice /></LanguageProvider>)
  await waitFor(() => expect(useStore.getState().hydrated).toBe(true))
  await act(async () => {})
  return router
}

let removeDialog = () => {}
beforeEach(() => {
  removeDialog = installNativeDialog()
  localStorage.clear()
  const { tables, control } = holder.current
  Object.keys(tables).forEach((key) => delete tables[key])
  control.failing.clear()
  control.deleted.clear()
  control.errors = {}
  tables.scenarios = [row('villa', 'Villa', VILLA), row('radhus', 'Radhus', { ...VILLA, newPrice: 4_000_000 })]
  activateSyncIdentity({ userId: 'actions-user', householdId: 'actions-house' })
  useStore.setState({
    inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS, mode: 'draft', activeScenarioId: null, scenarios: [],
    draftInputs: null, draftConstants: null, globalConstants: DEFAULT_CONSTANTS, hydrated: false, savePending: false, savingsItems: [],
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
  vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
})
afterEach(async () => {
  removeDialog()
  quarantineSyncIdentity()
  flushScenarioSave()
  await syncCoordinator.waitForIdle()
})

describe('deleting a home', () => {
  it('can be undone, and the home is back in the cloud', async () => {
    await open('/bostadskalkyl')
    await choose('Mer om Radhus', 'Ta bort')
    await settle()
    await waitFor(() => expect(names()).toEqual(['Villa']))
    expect(inCloud('Radhus')).toBeUndefined()

    await userEvent.click(await undo())
    await waitFor(() => expect(names()).toEqual(['Radhus', 'Villa']))
    await settle()
    expect(inCloud('Radhus')).toMatchObject({ inputs: { newPrice: 4_000_000 }, constants: { lagfartPct: 2 } })
    expect(syncCoordinator.getOutbox()).toEqual([])
  })

  it('from its own page leads to the others, where it can be undone', async () => {
    const router = await open('/bostadskalkyl/villa')
    await choose('Mer', 'Ta bort')
    await waitFor(() => expect(router.state.location.pathname).toBe('/bostadskalkyl'))
    await waitFor(() => expect(names()).toEqual(['Radhus']))
    await userEvent.click(await undo())
    await waitFor(() => expect(names()).toEqual(['Radhus', 'Villa']))
  })

  it('that the cloud refuses is told', async () => {
    await open('/bostadskalkyl')
    holder.current.control.failing.add('scenarios')
    holder.current.control.errors.scenarios = { message: 'mock: refused', code: '22023' }
    await choose('Mer om Radhus', 'Ta bort')
    await settle()
    expect(await screen.findByRole('button', { name: 'Kasta lokala ändringar' })).toBeInTheDocument()
    expect(inCloud('Radhus')).toBeDefined()
  })
})

describe('adding a home', () => {
  const panel = () => screen.findByRole('dialog', { name: 'Bostad att jämföra' })

  it('takes a name and a price, and the rest from the home that is chosen', async () => {
    const router = await open('/bostadskalkyl')
    await choose('Lägg till', /^Bostad att jämföra/)
    const form = within(await panel())
    await userEvent.type(form.getByRole('textbox', { name: 'Namn' }), ' Stugan ')
    await userEvent.type(form.getByRole('textbox', { name: 'Pris' }), '3 200 000')
    await userEvent.selectOptions(form.getByRole('combobox'), 'Samma som Villa')
    await userEvent.click(form.getByRole('button', { name: 'Lägg till' }))

    expect(names()).toEqual(['Stugan', 'Radhus', 'Villa'])
    expect(router.state.location.pathname).toBe('/bostadskalkyl')
    await settle()
    expect(inCloud('Stugan')).toMatchObject({ inputs: { ...VILLA, newPrice: 3_200_000 }, constants: { lagfartPct: 2 } })
    expect(inCloud('Villa')).toMatchObject({ inputs: VILLA })
  })

  it.each(['', '0', 'abc', '-5'])('asks for a price instead of taking “%s”', async (price) => {
    await open('/bostadskalkyl')
    await choose('Lägg till', /^Bostad att jämföra/)
    const form = within(await panel())
    if (price) await userEvent.type(form.getByRole('textbox', { name: 'Pris' }), price)
    await userEvent.click(form.getByRole('button', { name: 'Lägg till' }))
    expect(form.getByRole('alert')).toHaveTextContent('Skriv ett pris över 0.')
    expect(form.getByRole('textbox', { name: 'Pris' })).toHaveFocus()
    expect(useStore.getState().scenarios).toHaveLength(2)
  })

  it('tells when it could not be saved', async () => {
    await open('/bostadskalkyl')
    holder.current.control.failing.add('scenarios')
    holder.current.control.errors.scenarios = { message: 'mock: refused', code: '22023' }
    await choose('Lägg till', /^Bostad att jämföra/)
    const form = within(await panel())
    await userEvent.type(form.getByRole('textbox', { name: 'Pris' }), '3 200 000{Enter}')
    await settle()
    expect(await screen.findByRole('button', { name: 'Kasta lokala ändringar' })).toBeInTheDocument()
    expect(cloud()).toHaveLength(2)
  })
})

describe('the draft', () => {
  it('that is thrown away can be brought back', async () => {
    await open('/bostadskalkyl/new')
    fireEvent.change(box('Kontantinsats'), { target: { value: '900 000' } })
    await userEvent.click(screen.getByRole('link', { name: 'Jämför' }))
    expect(names()).toContain('Ny bostad')
    await userEvent.click(screen.getByRole('button', { name: 'Kasta' }))
    expect(names()).not.toContain('Ny bostad')
    expect(useStore.getState().draftInputs).toBeNull()

    await userEvent.click(await undo())
    await userEvent.click(await screen.findByRole('button', { name: 'Fortsätt' }))
    expect(box('Kontantinsats')).toHaveDisplayValue(/^900\s000$/)
  })

  it('is saved as a home, whose page then opens', async () => {
    const router = await open('/bostadskalkyl/new')
    fireEvent.change(box('Den nya bostadens pris'), { target: { value: '5100000' } })
    await userEvent.click(screen.getByRole('button', { name: 'Spara bostaden' }))
    await userEvent.type(await screen.findByRole('textbox', { name: 'Namn' }), 'Utkastet{Enter}')
    await waitFor(() => expect(box('Bostadens namn')).toHaveValue('Utkastet'))
    await settle()
    expect(inCloud('Utkastet')).toMatchObject({ inputs: { newPrice: 5_100_000 } })
    expect(router.state.location.pathname).toBe('/bostadskalkyl/' + inCloud('Utkastet')!.id)
    expect(useStore.getState().draftInputs).toBeNull()
  })
})

describe('the cost each month', () => {
  // The owner's decision 2026-12-28: before the interest deduction, with the cost after it beside.
  it('is before the interest deduction everywhere, with the cost after it as a note', async () => {
    const kr = (amount: number) => Math.round(amount).toLocaleString('sv-SE').replace(/\s/g, ' ') + ' kr'
    const plain = (element: Element | null) => element!.textContent!.replace(/\s/g, ' ')
    const { totalMonthly, effectiveMonthly } = derive(VILLA)
    expect(totalMonthly - effectiveMonthly).toBeGreaterThan(1_000)

    await open('/bostadskalkyl/villa')
    const result = screen.getByRole('heading', { name: 'Att betala varje månad, före ränteavdraget' }).parentElement!
    expect(plain(result.querySelector('.bo-figure'))).toContain(kr(totalMonthly))
    expect(plain(result)).toContain(`${kr(effectiveMonthly)} efter ränteavdraget`)
    expect(screen.getByRole('slider', { name: 'Prova en annan ränta' }).getAttribute('aria-valuetext')!.replace(/\s/g, ' ')).toBe(`3,45 %: ${kr(totalMonthly)} per månad`)

    await userEvent.click(screen.getByRole('link', { name: 'Jämför' }))
    const card = (await screen.findByRole('button', { name: 'Villa' })).closest('article')
    expect(plain(card!.querySelector('.bo-cost'))).toContain(kr(totalMonthly))
  })
})

describe('trying another rate', () => {
  const curve = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Prova en annan ränta' })

  it('changes nothing until it is asked to, and then only the bank that is shown', async () => {
    await open('/bostadskalkyl/villa')
    fireEvent.change(curve(), { target: { value: '5' } })
    expect(curve().getAttribute('aria-valuetext')).toMatch(/^5\s%: /)
    await settle()
    expect(inCloud('Villa')!.inputs.interestRateA).toBe(3.45)

    await userEvent.click(screen.getByRole('button', { name: /^Räkna med 5\s%$/ }))
    await settle()
    expect(inCloud('Villa')!.inputs).toEqual({ ...VILLA, interestRateA: 5 })

    await userEvent.click(await undo())
    await settle()
    expect(inCloud('Villa')!.inputs).toEqual(VILLA)
  })

  it('cannot be undone into another home', async () => {
    const router = await open('/bostadskalkyl/villa')
    fireEvent.change(curve(), { target: { value: '5' } })
    await userEvent.click(screen.getByRole('button', { name: /^Räkna med 5\s%$/ }))
    await undo()
    await act(() => router.navigate('/bostadskalkyl/radhus'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ångra' })).toBeNull())
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, metaKey: true })
    await settle()
    expect(inCloud('Villa')!.inputs.interestRateA).toBe(5)
    expect(inCloud('Radhus')!.inputs.interestRateA).toBe(3.45)
  })

  it('works with the arrow keys, a tenth at a time, and stays on the line', async () => {
    await open('/bostadskalkyl/villa')
    fireEvent.keyDown(curve(), { key: 'ArrowRight' })
    expect(curve().value).toBe('3.6')
    fireEvent.keyDown(curve(), { key: 'PageDown' })
    fireEvent.keyDown(curve(), { key: 'PageDown' })
    fireEvent.keyDown(curve(), { key: 'PageDown' })
    fireEvent.keyDown(curve(), { key: 'PageDown' })
    expect(curve().value).toBe('0.5')
  })
})

describe('extra payments', () => {
  it('are found for a year, tried, and never saved', async () => {
    await open('/bostadskalkyl/villa')
    await userEvent.click(screen.getByRole('button', { name: /^Extra inbetalningar/ }))
    const panel = within(await screen.findByRole('dialog', { name: 'Extra inbetalningar' }))
    await userEvent.type(panel.getByRole('textbox', { name: 'Lånet ska vara betalt om' }), '20')
    await userEvent.click(panel.getByRole('button', { name: 'Räkna ut' }))
    expect(panel.getByText(/så är lånet borta om 20 år\.$/)).toBeInTheDocument()
    await userEvent.click(panel.getByRole('button', { name: 'Lägg till den' }))
    expect(screen.getByText(/^Med de extra inbetalningarna är det nya lånet betalt om 20 år/)).toBeInTheDocument()
    await settle()
    expect(inCloud('Villa')).toMatchObject({ inputs: VILLA, revision: 1 })
  })
})

describe('numbers that cannot be used', () => {
  it('stay in the field with an explanation, and the last good one is kept', async () => {
    await open('/bostadskalkyl/villa')
    fireEvent.change(box('Kontantinsats'), { target: { value: 'en miljon' } })
    fireEvent.blur(box('Kontantinsats'))
    expect(box('Kontantinsats')).toHaveValue('en miljon')
    expect(box('Kontantinsats')).toBeInvalid()
    await settle()
    expect(inCloud('Villa')).toMatchObject({ inputs: VILLA, revision: 1 })
  })

  it('a deposit below the rule is told, never raised', async () => {
    await open('/bostadskalkyl/villa')
    fireEvent.change(box('Kontantinsats'), { target: { value: '500000' } })
    expect(screen.getByText(/^Under kravet på 10\s%\. Det behövs 600\s000\skr\.$/)).toBeInTheDocument()
    await settle()
    expect(inCloud('Villa')!.inputs.deposit).toBe(500_000)
  })

  it('in one home do not follow to the next', async () => {
    const router = await open('/bostadskalkyl/villa')
    await openFigures('banks')
    fireEvent.change(box('Ränta hos Bank A'), { target: { value: '200' } })
    await act(() => router.navigate('/bostadskalkyl/radhus'))
    await openFigures('banks')
    expect(box('Ränta hos Bank A')).toHaveValue('3,45')
  })
})
