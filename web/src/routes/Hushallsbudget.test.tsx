// @vitest-environment jsdom
// The budget page: what is saved and when, what can be undone, and what is said when
// the budget can't be read or saved. The figures themselves are tested in
// lib/hushallsbudget.test.ts and lib/budget-flow.test.ts.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import PersistenceNotice from '../components/PersistenceNotice'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { defaultState, type BudgetState } from '../lib/hushallsbudget'
import * as budgetStore from '../lib/hushallsbudget-store'
import * as mortgageStore from '../lib/mortgage-store'
import { reportRead } from '../lib/read-status'
import * as draftsStore from '../lib/salary-drafts-store'
import * as salaryStore from '../lib/salary-store'
import { installNativeDialog } from '../test/nativeDialog'
import Hushallsbudget from './Hushallsbudget'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/mortgage-store')
vi.mock('../lib/salary-store')
vi.mock('../lib/salary-drafts-store')
vi.mock('../components/usePersonIdentity')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

const BUDGET: BudgetState = {
  version: 1, seq: 100, catSeq: 10, people: ['Robin', 'Kim'], categories: [{ id: 'c1', name: 'Huset' }, { id: 'c2', name: 'Mat' }],
  incomes: [{ id: 'i1', label: 'Lön', amount: 40_000, owner: 'a' }, { id: 'i2', label: 'Lön', amount: 30_000, owner: 'b' }],
  costs: [
    { id: 'k1', label: 'El', amount: 1_500, owner: 'joint', category: 'c1' },
    { id: 'k2', label: 'Livsmedel', amount: 8_500, owner: 'joint', category: 'c2' },
    { id: 'k3', label: 'Gym', amount: 500, owner: 'a' },
  ],
  savings: [{ id: 's1', label: 'Buffert', amount: 4_000, owner: 'b' }],
}
const MORTGAGE: BudgetState['costs'] = [
  { id: 'r-bolan-ranta', label: 'Bolån — ränta', amount: 9_000, owner: 'joint', source: 'bolanekoll' },
  { id: 'r-bolan-amort', label: 'Bolån — amortering', amount: 3_000, owner: 'joint', source: 'bolanekoll' },
]

function open(view = '') {
  const router = createMemoryRouter([
    { path: '/hushallsbudget', element: <Hushallsbudget /> },
    { path: '/', element: <p>home</p> },
  ], { initialEntries: ['/hushallsbudget' + view] })
  return { ...render(<ConfirmProvider><RouterProvider router={router} /><PersistenceNotice /></ConfirmProvider>), router }
}
const saves = () => vi.mocked(budgetStore.saveBudget).mock.calls.map(([state]) => state)
const saved = async (check: (state: BudgetState) => void) => waitFor(() => { expect(saves().length).toBeGreaterThan(0); check(saves().at(-1)!) })
const amountOf = (name: string) => screen.findByRole('textbox', { name: `${name}, kronor per månad` })
const write = (field: HTMLElement, value: string) => { fireEvent.focus(field); fireEvent.change(field, { target: { value } }) }
const figure = () => document.querySelector('.views .big')!.textContent!.replace(/\s/g, ' ')
const pastTheSave = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })

let restoreDialog: () => void
beforeEach(() => {
  restoreDialog = installNativeDialog()
  vi.clearAllMocks()
  vi.mocked(usePersonIdentity).mockReturnValue({
    status: 'ready', identity: null, configured: false, people: [], myPerson: null,
    personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
  })
  vi.mocked(budgetStore.loadBudget).mockResolvedValue(structuredClone(BUDGET))
  vi.mocked(budgetStore.saveBudget).mockResolvedValue(undefined)
  vi.mocked(mortgageStore.loadMortgageSyncSnapshot).mockRejectedValue(new Error('offline'))
  vi.mocked(salaryStore.list).mockResolvedValue([])
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
})
afterEach(() => { restoreDialog(); reportRead('tool_state:hushallsbudget', 'cloud') })

describe('loading', () => {
  it('shows no figures until the budget is there, and saves nothing by itself', async () => {
    let arrive!: (state: BudgetState) => void
    vi.mocked(budgetStore.loadBudget).mockReturnValue(new Promise((resolve) => { arrive = resolve }))
    open()
    expect(screen.getByText('Hämtar budgeten …')).toBeInTheDocument()
    expect(document.querySelector('.views')!.textContent).not.toMatch(/\d/)
    arrive(structuredClone(BUDGET))
    // 70 000 in, 10 500 costs, 4 000 saved.
    await waitFor(() => expect(figure()).toBe('55 500 kr'))
    await pastTheSave()
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('says when the budget could not be read, instead of showing made-up figures', async () => {
    vi.mocked(budgetStore.loadBudget).mockImplementation(async () => { reportRead('tool_state:hushallsbudget', 'failed'); return null })
    open()
    expect(await screen.findByText(/Budgeten kunde inte hämtas/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
    expect(document.querySelector('.big')).toBeNull()
    expect(screen.queryByRole('button', { name: /Lägg till/ })).toBeNull()
    await pastTheSave()
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('says that a new household’s figures are made up, and saves them only once something is changed', async () => {
    vi.mocked(budgetStore.loadBudget).mockResolvedValue(null)
    // The mortgage alone used to be enough for the made-up figures to be saved.
    vi.mocked(mortgageStore.loadMortgageSyncSnapshot).mockResolvedValue({
      parts: [{ id: 'p', created_at: '', label: '1', loan_number: '1', start_balance: 1_200_000, start_date: '2020-01-01', archived: false, planned_amortization: 2_000 }],
      periods: [{ id: 'r', created_at: '', loan_part_id: 'p', start_date: '2020-01-01', end_date: null, rate: 3, rate_type: 'rörlig' }], payments: [],
    })
    const { router } = open()
    expect(await screen.findByText(/påhittad budget/)).toBeInTheDocument()
    await pastTheSave()
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()

    await act(async () => { await router.navigate('/hushallsbudget?view=income') })
    write((await screen.findAllByRole('textbox', { name: 'Lön, kronor per månad' }))[0], '39 000')
    await saved((state) => {
      expect(state.incomes[0].amount).toBe(39_000)
      expect(state.costs.filter((row) => row.source).map((row) => row.amount)).toEqual([3_000, 2_000])
    })
    await act(async () => { await router.navigate('/hushallsbudget') })
    expect(screen.queryByText(/påhittad budget/)).toBeNull()
  })
})

describe('changing and saving', () => {
  it('saves an amount and a name as they are written, once', async () => {
    open('?view=costs')
    write(await amountOf('El'), '1 250,50')
    fireEvent.change(screen.getByDisplayValue('El'), { target: { value: 'Elnät' } })
    await saved((state) => expect(state.costs[0]).toEqual({ id: 'k1', label: 'Elnät', amount: 1_250.5, owner: 'joint', category: 'c1' }))
    expect(saves()).toHaveLength(1)
  })

  it('marks what isn’t an amount, and keeps the old one', async () => {
    open('?view=costs')
    const field = await amountOf('El')
    write(field, '12x')
    expect(field).toBeInvalid()
    expect(field).toHaveAccessibleDescription('Skriv beloppet med siffror.')
    fireEvent.blur(field)
    expect(field).toHaveValue('1 500')
    await pastTheSave()
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('saves the last change when the page is left at once', async () => {
    const { router } = open('?view=costs')
    write(await amountOf('El'), '1 600')
    await act(async () => { await router.navigate('/') })
    expect(saves().map((state) => state.costs[0].amount)).toEqual([1_600])
  })

  it('tells the user when a change could not be saved, and keeps it on the page', async () => {
    vi.mocked(budgetStore.saveBudget).mockRejectedValue(new Error('down'))
    open('?view=costs')
    const field = await amountOf('El')
    write(field, '1 700')
    await waitFor(() => expect(budgetStore.saveBudget).toHaveBeenCalled())
    await waitFor(() => expect(document.querySelector('.persistence-notice.show')).not.toBeNull())
    expect(field).toHaveValue('1 700')
    expect(screen.queryByText('Sparat')).toBeNull()
  })
})

describe('lines and groups', () => {
  it('removes a line, and undo brings it back without losing what came after', async () => {
    const user = userEvent.setup()
    open('?view=costs')
    await user.click(await screen.findByRole('button', { name: 'Mer för El' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Ta bort' }))
    expect(await screen.findByText('El är borttagen')).toBeInTheDocument()
    await saved((state) => expect(state.costs.map((row) => row.id)).toEqual(['k2', 'k3']))
    await user.click(screen.getByRole('button', { name: /^Mat / }))
    write(await amountOf('Livsmedel'), '9 000')
    await user.click(screen.getByRole('button', { name: /^Ångra/ }))
    await saved((state) => expect(state.costs.map((row) => [row.id, row.amount])).toEqual([['k1', 1_500], ['k2', 9_000], ['k3', 500]]))
  })

  it('moves a line to somebody’s own costs, and back', async () => {
    const user = userEvent.setup()
    open('?view=costs')
    await user.click(await screen.findByRole('button', { name: 'Mer för El' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Flytta till Kim: eget' }))
    await saved((state) => { const row = state.costs.find(({ id }) => id === 'k1')!; expect([row.owner, row.category]).toEqual(['b', undefined]) })
    await user.click(screen.getByRole('button', { name: /^Ångra/ }))
    await saved((state) => { const row = state.costs.find(({ id }) => id === 'k1')!; expect([row.owner, row.category]).toEqual(['joint', 'c1']) })
  })

  it('adds a line where one stands, with the field ready to write in', async () => {
    const user = userEvent.setup()
    open('?view=savings')
    const group = (await screen.findByRole('button', { name: /^Kim / })).closest<HTMLElement>('.bu-group')!
    await user.click(within(group).getByRole('button', { name: 'Lägg till rad' }))
    await waitFor(() => expect(within(group).getAllByRole('textbox', { name: 'Namn' })).toHaveLength(2))
    await user.keyboard('Pension')
    await saved((state) => expect(state.savings.at(-1)).toMatchObject({ label: 'Pension', amount: 0, owner: 'b' }))
  })

  it('adds a cost from the menu, shows it, and refuses one without an amount', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /Lägg till/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Kostnad' }))
    const panel = within(await screen.findByRole('dialog', { name: 'Ny kostnad' }))
    await user.type(panel.getByLabelText('Vad är det?'), 'Sotning')
    await user.click(panel.getByRole('button', { name: 'Lägg till' }))
    expect(panel.getByText('Skriv ett belopp, till exempel 1 500.')).toBeInTheDocument()
    await user.type(panel.getByLabelText('Kronor per månad'), '250')
    await user.selectOptions(panel.getByLabelText('Var hör den hemma?'), 'Mat')
    await user.click(panel.getByRole('button', { name: 'Lägg till' }))
    expect(await amountOf('Sotning')).toHaveValue('250') // in Costs, with its group open
    await saved((state) => expect(state.costs.at(-1)).toMatchObject({ label: 'Sotning', amount: 250, owner: 'joint', category: 'c2' }))
  })

  it('names a new group, and keeps the lines of one that is removed', async () => {
    const user = userEvent.setup()
    open('?view=costs')
    await user.click(await screen.findByRole('button', { name: 'Lägg till grupp' }))
    await user.type(await screen.findByRole('textbox', { name: 'Gruppens namn' }), 'Bilen{Enter}')
    await saved((state) => expect(state.categories.map((one) => one.name)).toEqual(['Huset', 'Mat', 'Bilen']))
    await user.click(screen.getByRole('button', { name: 'Mer för Mat' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Ta bort gruppen' }))
    expect(await screen.findByText(/^Mat är borttagen\. En rad flyttad/)).toBeInTheDocument()
    await saved((state) => { expect(state.categories.map((one) => one.name)).toEqual(['Huset', 'Bilen']); expect(state.costs).toHaveLength(3) })
    await user.click(screen.getByRole('button', { name: /^Ångra/ }))
    await saved((state) => { expect(state.categories.map((one) => one.name)).toEqual(['Huset', 'Mat', 'Bilen']); expect(state.costs.find(({ id }) => id === 'k2')!.category).toBe('c2') })
  })

  it('does not remove the last group', async () => {
    const user = userEvent.setup()
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...structuredClone(BUDGET), categories: [{ id: 'c1', name: 'Huset' }], costs: [] })
    open('?view=costs')
    await user.click(await screen.findByRole('button', { name: 'Mer för Huset' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Ta bort gruppen' }))
    expect(await screen.findByText('Minst en grupp behövs.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Huset / })).toBeInTheDocument()
  })
})

describe('the streams', () => {
  // With less motion asked for, the streams are at once what they should be.
  const real = window.matchMedia
  beforeEach(() => { window.matchMedia = ((query: string) => ({ ...real(query), matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} })) as typeof window.matchMedia })
  afterEach(() => { window.matchMedia = real })

  it('opens a stream, and what is left changes with it', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /^Mat: 8.500.kr/ }))
    const panel = within(await screen.findByRole('dialog', { name: 'Mat' }))
    write(panel.getByRole('textbox', { name: 'Livsmedel, kronor per månad' }), '10 500')
    await waitFor(() => expect(figure()).toContain('53 500 kr'))
    await saved((state) => expect(state.costs[1].amount).toBe(10_500))
  })

  it('says when the budget costs more than the household earns', async () => {
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...structuredClone(BUDGET), incomes: [{ id: 'i1', label: 'Lön', amount: 10_000, owner: 'a' }] })
    open()
    expect(await screen.findByRole('heading', { name: 'Saknas varje månad' })).toBeInTheDocument()
    expect(figure()).toBe('4 500 kr')
    expect(screen.getAllByRole('button', { name: /, saknas: / })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /, kvar: / })).toBeNull()
  })

  it('shows whose the money is, and what each of them has left', async () => {
    open()
    // 35 000 each, and 5 000 each of what is shared.
    expect(await screen.findByRole('button', { name: /^Robin, kvar: 29.500.kr/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kim, kvar: 26.000.kr/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Robin, egna kostnader: 500.kr/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kim, egna kostnader/ })).toBeNull()
  })

  it('shows one person’s month, with half of what is shared and what evens out', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('radio', { name: 'Robin' }))
    expect(await screen.findByRole('button', { name: /^Mat: 4.250.kr/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Till Kim: 5.000.kr\. Visa/ })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Kim, kvar/ })).toBeNull())
    await user.click(screen.getByRole('radio', { name: 'Kim' }))
    await user.click(await screen.findByRole('button', { name: /^Från Robin: 5.000.kr/ }))
    expect(await screen.findByRole('dialog', { name: 'Robin jämnar ut till Kim' })).toBeInTheDocument()
    expect(budgetStore.saveBudget).not.toHaveBeenCalled()
  })

  it('changes one person’s own costs, and tells that they run short though the household does not', async () => {
    const user = userEvent.setup()
    open()
    expect(screen.queryByText('Räcker inte')).toBeNull()
    await user.click(await screen.findByRole('button', { name: /^Robin, egna kostnader/ }))
    const panel = within(await screen.findByRole('dialog', { name: 'Robin, egna kostnader' }))
    write(panel.getByRole('textbox', { name: 'Gym, kronor per månad' }), '40 000')
    expect(await screen.findByRole('button', { name: /^Robin, saknas: / })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Robin.*Räcker inte/ })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Kim/ })).not.toHaveTextContent('Räcker inte')
    expect(screen.getByRole('heading', { name: 'Kvar varje månad, efter allt' })).toBeInTheDocument()
    await saved((state) => expect(state.costs[2].amount).toBe(40_000))
  })

  it('tells what each one pays of a shared group', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /^Mat: / }))
    expect(within(await screen.findByRole('dialog', { name: 'Mat' })).getByText(/^Hälften var: 4.250.kr$/)).toBeInTheDocument()
  })

  it('has something to press when the budget is empty', async () => {
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...structuredClone(BUDGET), incomes: [], costs: [], savings: [] })
    open()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Lägg till inkomst' }))
    expect(await screen.findByRole('dialog', { name: 'Ny inkomst' })).toBeInTheDocument()
  })
})

describe('the mortgage and the menu', () => {
  it('stops getting the mortgage, and undo brings the same lines back', async () => {
    const user = userEvent.setup()
    vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...structuredClone(BUDGET), costs: [...MORTGAGE, ...BUDGET.costs] })
    open()
    await user.click(await screen.findByRole('button', { name: /^Bolån: 12.000.kr/ }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Bolån' })).getByRole('button', { name: 'Stäng av synk' }))
    await saved((state) => { expect(state.mortgageSyncOff).toBe(true); expect(state.costs).toEqual(BUDGET.costs) })
    // The mortgage can't be read here, so there is nothing to make new lines from.
    await user.click(screen.getByRole('button', { name: /^Ångra/ }))
    await saved((state) => { expect(state.mortgageSyncOff).toBe(false); expect(state.costs).toEqual([...MORTGAGE, ...BUDGET.costs]) })
  })

  it('asks before going back to the example, and can undo it', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Mer' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Återställ till exempel' }))
    await user.click(within(await screen.findByRole('dialog', { name: /exempel/ })).getByRole('button', { name: 'Återställ' }))
    await saved((state) => expect(state).toEqual(defaultState()))
    await user.click(screen.getByRole('button', { name: /^Ångra/ }))
    await saved((state) => expect(state).toEqual(BUDGET))
  })

  it('saves the names of a household that hasn’t said who its people are', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'Mer' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Personer' }))
    const name = within(await screen.findByRole('dialog', { name: 'Personer' })).getByLabelText('Den andra')
    await user.clear(name)
    await user.type(name, 'Mika{Enter}')
    await saved((state) => expect(state.people).toEqual(['Robin', 'Mika']))
    expect(screen.getByRole('button', { name: /^Mika: 30.000.kr/ })).toBeInTheDocument()
  })
})
