// @vitest-environment jsdom
// Konsultkalkyl as somebody uses it: the saved figures come first, a change is saved a
// moment later, and what goes wrong with either is seen.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import PersistenceNotice from '../components/PersistenceNotice'
import { computeContracting, defaultInputs, type KonsultInputs } from '../lib/konsult'
import * as Store from '../lib/konsult-store'
import { bestSalary } from '../lib/konsult-view'
import { kommunTax } from '../lib/municipal-tax'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import { reportRead } from '../lib/read-status'
import { swedishFigures } from '../lib/yearly-figures'
import { installNativeDialog } from '../test/nativeDialog'
import Konsultkalkyl from './Konsultkalkyl'
import { m } from './Konsultkalkyl.messages'

vi.mock('../lib/konsult-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

const t = m.sv
const RESOURCE = 'tool_state:konsultkalkyl'
// What nearly everyone pays for burials, and no church fee.
const figures = { ...swedishFigures(2026).figures, burialPct: 0.292, churchPct: 0 }
const saved: KonsultInputs = {
  rate: 1_250, hoursPerWeek: 37.5, weeksPerYear: 51, holidayWeeks: 7, sickWeeks: 2,
  grossSalaryMonthly: 61_000, lonevaxlingMonthly: 4_000, otherCostMonthly: 7_500,
  employerFeePct: 30.1, sarskildLoneskattPct: 23.5, corporateTaxPct: 19.5,
  municipalTaxPct: 31.25, dividendAllowance: 300_000, dividendTaxPct: 21,
}

const user = userEvent.setup({ delay: null })
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name })
const plain = (text: string | null | undefined) => (text ?? '').replace(/\s/g, ' ').trim()
const text = (name: string) => plain(field(name).value)
/** Without what floats beside it for a moment: by how much it changed. */
const figure = (id: string) => screen.getByTestId(id).firstChild!.textContent
const amount = (id: string) => Number(plain(figure(id)).replace(/[^\d,−-]/g, '').replace('−', '-').replace(',', '.'))
const pocket = (inputs: KonsultInputs) => Math.round(computeContracting(inputs, figures).totalNetIncome / 12)
const view = (path = '/konsultkalkyl') => {
  const router = createMemoryRouter([{ path: '/', element: <p>start</p> }, { path: '/konsultkalkyl', element: <Konsultkalkyl /> }], { initialEntries: [path] })
  return { router, ...render(<LanguageProvider initial="sv"><RouterProvider router={router} /><PersistenceNotice /></LanguageProvider>) }
}
const ready = () => screen.findByDisplayValue(/^1\s250$/)
/** The menu under "…". */
const choose = async (name: string) => {
  await user.click(screen.getByRole('button', { name: /^Mer$/ }))
  await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + name) }))
}
const write = async (name: string, value: string) => { await user.clear(field(name)); await user.type(field(name), value) }
const openRates = async () => {
  await user.click(screen.getByRole('button', { name: new RegExp(t.rates.line) }))
  return within(await screen.findByRole('dialog', { name: t.rates.title(2026) }))
}
const lastSaved = () => vi.mocked(Store.save).mock.lastCall![0]

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) // jsdom can't draw the coins
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  localStorage.clear()
  reportRead(RESOURCE, 'cloud')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue(saved)
  vi.mocked(Store.save).mockResolvedValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('shows every saved value once it is read, with the figures to match, and writes nothing', async () => {
  view()
  await ready()
  const shown = [t.calc.rate, t.calc.holiday, t.calc.sick, t.calc.salary, t.more.hours, t.more.weeks, t.more.pension, t.more.costs]
  expect(shown.map(text)).toEqual(['1 250', '7', '2', '61 000', '37,5', '51', '4 000', '7 500'])
  expect(amount('pocket')).toBe(pocket(saved))
  expect(screen.getByRole('img', { name: '42 veckor arbete, 7 veckor semester och 2 veckor sjuk eller vab' })).toBeInTheDocument()
  expect(screen.queryByText(t.example)).toBeNull()

  const rates = await openRates()
  const r = t.rates
  expect([r.municipal, r.employerFee, r.sarskild, r.corporate, r.allowance, r.dividend].map((name) => plain(rates.getByRole<HTMLInputElement>('textbox', { name }).value)))
    .toEqual(['31,25', '30,1', '23,5', '19,5', '300 000', '21'])
  expect(Store.save).not.toHaveBeenCalled()
})

it('has nothing to change, and shows no made-up figures, before the saved values are read', async () => {
  let answer!: (value: KonsultInputs | null) => void
  vi.mocked(Store.load).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  view()
  expect(screen.getByText(t.reading)).toHaveAttribute('role', 'status')
  expect(screen.queryAllByRole('textbox')).toEqual([])
  expect(screen.queryAllByRole('slider')).toEqual([])
  expect(screen.queryByTestId('pocket')).toBeNull()
  await user.click(screen.getByRole('button', { name: /^Mer$/ }))
  expect(screen.queryByRole('menuitem', { name: t.menu.reset })).toBeNull()
  await user.keyboard('{Escape}')

  await act(async () => { answer(saved) })
  await write(t.calc.rate, '1300')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, rate: 1_300 }))
})

it('starts with an example that says so and is not saved, until something is changed', async () => {
  vi.mocked(Store.load).mockResolvedValue(null)
  view()
  expect(await screen.findByText(t.example)).toBeInTheDocument()
  expect(text(t.calc.rate)).toBe('1 000')
  expect(Store.save).not.toHaveBeenCalled()
  await write(t.calc.rate, '900')
  await waitFor(() => expect(Store.save).toHaveBeenCalledWith({ ...defaultInputs(figures), rate: 900 }))
  expect(screen.queryByText(t.example)).toBeNull()
})

it.each([
  ['the cloud could not be read and nothing is on this device', () => { reportRead(RESOURCE, 'failed'); return Promise.resolve(null) }],
  ['the read breaks', () => Promise.reject(new Error('read failed'))],
])('says that it could not get the figures when %s, and has nothing that would write over them', async (_, answer) => {
  vi.mocked(Store.load).mockImplementation(answer)
  const { unmount } = view()
  expect(await screen.findByText(t.readFailed)).toBeInTheDocument()
  expect(screen.queryAllByRole('textbox')).toEqual([])
  unmount()
  expect(Store.save).not.toHaveBeenCalled()
})

it('saves once when a slider is dragged, with where it was let go', async () => {
  view()
  await ready()
  for (const value of [3, 4, 5]) fireEvent.change(slider(t.calc.holiday), { target: { value } })
  expect(text(t.calc.holiday)).toBe('5')
  expect(Store.save).not.toHaveBeenCalled()
  await waitFor(() => expect(Store.save).toHaveBeenCalledExactlyOnceWith({ ...saved, holidayWeeks: 5 }))
  expect(amount('pocket')).toBe(pocket({ ...saved, holidayWeeks: 5 }))
})

it('keeps a change when the page is left within that moment', async () => {
  const { router } = view()
  await ready()
  fireEvent.change(slider(t.calc.rate), { target: { value: 1_500 } })
  expect(Store.save).not.toHaveBeenCalled()
  await act(() => router.navigate('/'))
  expect(Store.save).toHaveBeenCalledExactlyOnceWith({ ...saved, rate: 1_500 })
})

it('says so when a change could not be saved, and keeps it on the page', async () => {
  vi.mocked(Store.save).mockRejectedValue(new PersistenceError('offline'))
  view()
  await ready()
  await write(t.more.costs, '9000')
  expect(await screen.findByText(persistenceErrorMessage(new PersistenceError('offline'), 'sv'))).toBeInTheDocument()
  await user.tab()
  expect(text(t.more.costs)).toBe('9 000')
})

it('keeps a half-typed decimal while typing and tidies it on leaving the field', async () => {
  view()
  await ready()
  await write(t.more.hours, '38,')
  expect(text(t.more.hours)).toBe('38,')
  await user.tab()
  expect(text(t.more.hours)).toBe('38')
})

it('leaves what can’t be used in the field, marked, and does not save it', async () => {
  view()
  await ready()
  await write(t.calc.holiday, '80')
  expect(field(t.calc.holiday)).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toBeInTheDocument()
  // 8 on the way could be used; 80 weeks are not made into 52.
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, holidayWeeks: 8 }))
})

it('shows where every 100 kr goes', async () => {
  view()
  await ready()
  const krona = (pile: string) => parseInt(document.querySelector(`[data-pile="${pile}"] b`)!.textContent!)
  const inPocket = krona('pocket')
  expect(['pocket', 'pension', 'tax', 'costs', 'kept'].reduce((sum, pile) => sum + krona(pile), 0)).toBe(100)
  fireEvent.change(slider(t.calc.rate), { target: { value: 800 } })
  expect(krona('pocket')).toBeGreaterThan(inPocket)
})

it('says when the invoices don’t cover the salary, and by how much', async () => {
  const poor = { ...saved, rate: 500 }
  vi.mocked(Store.load).mockResolvedValue(poor)
  view()
  await screen.findByTestId('pocket')
  const missing = -computeContracting(poor, figures).retainedProfit / 12
  expect(missing).toBeGreaterThan(0)
  const says = screen.getByText(/^Fakturorna räcker inte till lönen/)
  expect(says).toHaveClass('is-warn')
  expect(plain(says.textContent)).toContain(plain(Math.round(missing).toLocaleString('sv-SE')) + ' kr')
  expect(document.querySelector('[data-pile="missing"]')).toBeInTheDocument()
  expect(document.querySelector('[data-pile="kept"]')).toBeNull()
  // The best salary is one that they do cover, though it gives less than the figure above.
  expect(screen.getByText(/^Det är det mesta som fakturorna räcker till/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Välj den bästa/ }))
  expect(screen.queryByText(/^Fakturorna räcker inte/)).toBeNull()
  await waitFor(() => expect(computeContracting(lastSaved(), figures).profitBeforeTax).toBeGreaterThanOrEqual(0))
})

it('has something to say when nothing is invoiced', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, rate: 0 })
  view()
  expect(await screen.findByText(t.hundred.none)).toBeInTheDocument()
  expect(screen.getByText(t.best.none)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Välj den bästa/ })).toBeNull()
  await user.click(screen.getByRole('link', { name: t.tabs.pay }))
  expect(await screen.findByText(t.pay.over)).toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: t.tabs.steps }))
  const list = within(await screen.findByRole('list', { name: t.steps.list }))
  // Tax on a dividend of nothing is 0 kr, not −0 kr.
  expect(plain(list.getByRole('button', { name: /^Skatt på utdelning/ }).querySelector('b')!.textContent)).toBe('0 kr')
})

it('takes the best salary, and gives the old one back with an undo', async () => {
  const best = bestSalary(saved, figures)!
  view()
  await ready()
  const button = screen.getByRole('button', { name: /^Välj den bästa/ })
  expect(plain(button.textContent)).toBe(plain(t.best.choose(best.amount.toLocaleString('sv-SE') + ' kr')))
  await user.click(button)
  // The button stays where it is, with the focus, and says so.
  expect(button).toHaveFocus()
  expect(button).toHaveTextContent(t.best.chosen)
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(text(t.calc.salary)).toBe(plain(best.amount.toLocaleString('sv-SE')))
  expect(amount('pocket')).toBe(Math.round(best.pocket))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, grossSalaryMonthly: best.amount }))

  await user.click(screen.getByRole('button', { name: 'Ångra' }))
  expect(text(t.calc.salary)).toBe('61 000')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
})

it('drags the salary along the line, and compares it with the best', async () => {
  view('/konsultkalkyl?view=pay')
  const line = await screen.findByRole('slider', { name: t.pay.aria })
  const best = bestSalary(saved, figures)!
  expect(screen.getByText(/^[\d\s]+kr mindre än med den bästa lönen/)).toBeInTheDocument()
  fireEvent.change(line, { target: { value: 40_000 } })
  expect(amount('pocket')).toBe(pocket({ ...saved, grossSalaryMonthly: 40_000 }))
  expect(plain(screen.getByTestId('says').textContent)).toContain('Med 40 000 kr i lön')
  fireEvent.change(line, { target: { value: best.amount } })
  expect(screen.getByText(t.pay.isBest)).toBeInTheDocument()
  expect(screen.getByText(t.pay.staysNone, { selector: 'li:last-child dt' })).toBeInTheDocument()
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, grossSalaryMonthly: best.amount }))
  // Past what the invoices pay for.
  fireEvent.change(line, { target: { value: line.getAttribute('max') } })
  expect(screen.getByText(new RegExp('^' + t.pay.over + ' Det är det mesta som fakturorna räcker till'))).toHaveClass('is-warn')
  expect(screen.getByTestId('says')).toHaveTextContent(/Bolaget har inte de pengarna/)
})

it('follows the money one step at a time, for a month or a year', async () => {
  const r = computeContracting(saved, figures)
  view('/konsultkalkyl?view=steps')
  const list = within(await screen.findByRole('list', { name: t.steps.list }))
  expect(list.getAllByRole('listitem')).toHaveLength(9)
  await user.click(screen.getByRole('radio', { name: t.steps.year }))
  expect(amount('pocket')).toBe(Math.round(r.totalNetIncome))

  await user.click(screen.getByRole('button', { name: t.steps.begin }))
  const panel = within(await screen.findByRole('dialog', { name: t.steps.names.revenue }))
  expect(panel.getByText(t.steps.of(1, 9))).toBeInTheDocument()
  expect(panel.queryByRole('button', { name: t.steps.back })).toBeNull()
  await user.click(panel.getByRole('button', { name: t.steps.next }))
  await user.click(panel.getByRole('button', { name: t.steps.next }))
  expect(await screen.findByRole('dialog', { name: t.steps.names.fees })).toBeInTheDocument()
  expect(amount('step')).toBe(-Math.round(r.employerFee + r.sarskildLoneskatt))
  // The page shows which one it is.
  expect(list.getByRole('button', { name: /^Avgifter på lönen/ })).toHaveAttribute('aria-current', 'true')
  for (let n = 0; n < 6; n++) await user.click(panel.getByRole('button', { name: t.steps.next }))
  expect(amount('step')).toBe(Math.round(r.totalNetIncome))
  await user.click(panel.getByRole('button', { name: t.steps.done }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: t.steps.names.pocket })).toBeNull())
})

it('has every line of the calculation, per month and year', async () => {
  const r = computeContracting(saved, figures)
  view('/konsultkalkyl?view=steps')
  await user.click(await screen.findByRole('button', { name: new RegExp('^' + t.steps.all) }))
  const cells = (name: string) => within(screen.getAllByRole('row', { name: new RegExp('^' + name) }).at(-1)!).getAllByRole('cell').map((cell) => Number(plain(cell.textContent).replace(/[^\d−-]/g, '').replace('−', '-')))
  expect(cells(t.steps.lines.netSalary)).toEqual([Math.round(r.netSalary / 12), Math.round(r.netSalary)])
  expect(cells(t.steps.lines.municipalTax)).toEqual([-Math.round(r.municipalTax / 12), -Math.round(r.municipalTax)])
  expect(cells(t.steps.lines.totalNetIncome)).toEqual([Math.round(r.totalNetIncome / 12), Math.round(r.totalNetIncome)])
})

it('takes the tax of a kommun, and lets go of it when another is written', async () => {
  view()
  await ready()
  const rates = await openRates()
  await user.type(rates.getByRole('combobox', { name: 'Din kommun' }), 'göteb{Enter}')
  const next = { ...saved, municipalTaxPct: kommunTax('1480', 2026)!.ratePct, kommun: '1480' }
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(next))
  expect(amount('pocket')).toBe(pocket(next))
  await user.clear(rates.getByRole('textbox', { name: t.rates.municipal }))
  await user.type(rates.getByRole('textbox', { name: t.rates.municipal }), '31,25')
  await waitFor(() => expect(lastSaved()).toStrictEqual(saved))
  expect(rates.getByRole('combobox')).toHaveValue('')
})

it('has the church fee as a line of its own, only for members', async () => {
  const member: KonsultInputs = { ...saved, municipalTaxPct: 30.55, kommun: '0180', church: { parish: 'Bromma församling' } }
  vi.mocked(Store.load).mockResolvedValue(member)
  const r = computeContracting(member, { ...figures, burialPct: 0.07, churchPct: 0.77 })
  view('/konsultkalkyl?view=steps')
  await user.click(await screen.findByRole('button', { name: new RegExp('^' + t.steps.all) }))
  const year = (name: string) => plain(within(screen.getByRole('row', { name: new RegExp('^' + name) })).getAllByRole('cell').at(-1)!.textContent).replace(/[^\d]/g, '')
  expect(year(t.steps.lines.churchFee)).toBe(String(Math.round(r.churchFee)))
  expect(year(t.steps.lines.burialFee)).toBe(String(Math.round(r.burialFee)))
  expect(year(t.steps.lines.publicServiceFee)).toBe('1184')
  expect(year(t.steps.lines.incomeTaxCredit)).toBe('1500')
})

it('has no line for a church fee that is not paid', async () => {
  view('/konsultkalkyl?view=steps')
  await user.click(await screen.findByRole('button', { name: new RegExp('^' + t.steps.all) }))
  expect(screen.getByRole('row', { name: new RegExp('^' + t.steps.lines.burialFee) })).toBeInTheDocument()
  expect(screen.queryByRole('row', { name: new RegExp('^' + t.steps.lines.churchFee) })).toBeNull()
})

it('keeps the rate of the parish when another tax is written, and it can be changed', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, municipalTaxPct: 30.55, kommun: '0180', church: { parish: 'Bromma församling' } })
  view()
  await ready()
  const rates = await openRates()
  await user.clear(rates.getByRole('textbox', { name: t.rates.municipal }))
  await user.type(rates.getByRole('textbox', { name: t.rates.municipal }), '33')
  await waitFor(() => expect(lastSaved()).toStrictEqual({ ...saved, municipalTaxPct: 33, church: { pct: 0.77 } }))
  await user.clear(rates.getByRole('textbox', { name: 'Kyrkoavgift' }))
  await user.type(rates.getByRole('textbox', { name: 'Kyrkoavgift' }), '1,1')
  await waitFor(() => expect(lastSaved()).toStrictEqual({ ...saved, municipalTaxPct: 33, church: { pct: 1.1 } }))
  expect(amount('pocket')).toBe(Math.round(computeContracting({ ...saved, municipalTaxPct: 33 }, { ...figures, churchPct: 1.1 }).totalNetIncome / 12))
})

it('resets to the example, and an undo brings every value back', async () => {
  view()
  await ready()
  await choose(t.menu.reset)
  await waitFor(() => expect(text(t.calc.rate)).toBe('1 000'))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(defaultInputs(figures)))
  await user.keyboard('{Control>}z{/Control}')
  await waitFor(() => expect(text(t.calc.rate)).toBe('1 250'))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
})

it('has no undo left once something else is changed, so that it never writes over that', async () => {
  view()
  await ready()
  await choose(t.menu.reset)
  await waitFor(() => expect(text(t.calc.rate)).toBe('1 000'))
  await write(t.calc.rate, '1100')
  await user.keyboard('{Tab}{Control>}z{/Control}')
  expect(text(t.calc.rate)).toBe('1 100')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...defaultInputs(figures), rate: 1_100 }))
})

it('hides the explanations, but never the warnings', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, rate: 500 })
  view()
  await screen.findByText(t.calc.lead, { exact: false })
  await choose('Dölj förklaringar')
  await waitFor(() => expect(screen.queryByText(t.calc.lead, { exact: false })).toBeNull())
  expect(screen.getByText(/^Fakturorna räcker inte till lönen/)).toBeInTheDocument()
})
