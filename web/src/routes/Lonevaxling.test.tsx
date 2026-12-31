// @vitest-environment jsdom
// Löneväxling as somebody uses it: the saved figures come first, a change is saved a
// moment later, and what goes wrong with either is seen.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import PersistenceNotice from '../components/PersistenceNotice'
import { computeLonevaxling, defaultInputs, type LonevaxlingInputs } from '../lib/lonevaxling'
import * as Store from '../lib/lonevaxling-store'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import { reportRead } from '../lib/read-status'
import { swedishFigures } from '../lib/yearly-figures'
import { installNativeDialog } from '../test/nativeDialog'
import Lonevaxling from './Lonevaxling'
import { m } from './Lonevaxling.messages'

vi.mock('../lib/lonevaxling-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

const t = m.sv
const RESOURCE = 'tool_state:lonevaxling'
// What nearly everyone pays for burials, and no church fee.
const figures = { ...swedishFigures(2026).figures, burialPct: 0.292, churchPct: 0 }
const saved: LonevaxlingInputs = {
  grossSalaryMonthly: 72_500, sacrificeMonthly: 4_500, upliftPct: 6.25, withdrawalTaxPct: 30, municipalTaxPct: 31.5,
}

const user = userEvent.setup({ delay: null })
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name })
const plain = (text: string | null | undefined) => (text ?? '').replace(/\s/g, ' ').trim()
const text = (name: string) => plain(field(name).value)
const amount = (id: string) => Number(plain(screen.getByTestId(id).textContent).replace(/[^\d,−-]/g, '').replace('−', '-').replace(',', '.'))
const view = (path = '/lonevaxling') => {
  const router = createMemoryRouter([{ path: '/', element: <p>start</p> }, { path: '/lonevaxling', element: <Lonevaxling /> }], { initialEntries: [path] })
  return { router, ...render(<LanguageProvider initial="sv"><RouterProvider router={router} /><PersistenceNotice /></LanguageProvider>) }
}
/** The menu under "…". */
const choose = async (name: string) => {
  await user.click(screen.getByRole('button', { name: /^Mer$/ }))
  await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + name) }))
}
const write = async (name: string, value: string) => { await user.clear(field(name)); await user.type(field(name), value) }

beforeEach(() => {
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
  await screen.findByDisplayValue(/^72\s500$/)
  expect([t.calc.gross, t.calc.swap, t.calc.later].map(text)).toEqual(['72 500', '4 500', '30'])
  const r = computeLonevaxling(saved, figures)
  expect(amount('per-hundred')).toBeCloseTo(r.leverage * 100, 0)
  expect(amount('pocket')).toBe(Math.round(r.netGivenUp / 12))
  expect(amount('jar')).toBe(Math.round(r.netPensionValue / 12))
  expect(screen.queryByText(t.example)).toBeNull()

  await user.click(screen.getByRole('button', { name: new RegExp(t.rates.line) }))
  const panel = await screen.findByRole('dialog', { name: t.rates.title })
  expect(within(panel).getByRole('textbox', { name: t.rates.municipal })).toHaveValue('31,5')
  expect(within(panel).getByRole('textbox', { name: t.rates.uplift })).toHaveValue('6,25')
  expect(Store.save).not.toHaveBeenCalled()
})

it('has nothing to change, and shows no made-up figures, before the saved values are read', async () => {
  let answer!: (value: LonevaxlingInputs | null) => void
  vi.mocked(Store.load).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  view()
  expect(screen.getByText(t.reading)).toHaveAttribute('role', 'status')
  expect(screen.queryAllByRole('textbox')).toEqual([])
  expect(screen.queryAllByRole('slider')).toEqual([])
  expect(screen.queryByTestId('per-hundred')).toBeNull()
  await user.click(screen.getByRole('button', { name: /^Mer$/ }))
  expect(screen.queryByRole('menuitem', { name: t.menu.reset })).toBeNull()
  await user.keyboard('{Escape}')

  await act(async () => { answer(saved) })
  await write(t.calc.gross, '73000')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, grossSalaryMonthly: 73_000 }))
})

it('starts with an example that says so and is not saved, until something is changed', async () => {
  vi.mocked(Store.load).mockResolvedValue(null)
  view()
  expect(await screen.findByText(t.example)).toBeInTheDocument()
  expect(text(t.calc.gross)).toBe('60 000')
  expect(Store.save).not.toHaveBeenCalled()
  await write(t.calc.gross, '64000')
  await waitFor(() => expect(Store.save).toHaveBeenCalledWith({ ...defaultInputs(), grossSalaryMonthly: 64_000 }))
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

it('uses the copy on this device when the cloud could not be read', async () => {
  vi.mocked(Store.load).mockImplementation(() => { reportRead(RESOURCE, 'failed'); return Promise.resolve(saved) })
  view()
  expect(await screen.findByDisplayValue(/^72\s500$/)).toBeInTheDocument()
  expect(screen.queryByText(t.readFailed)).toBeNull()
})

it('saves once when a slider is dragged, with where it was let go', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  for (const value of [5_000, 6_000, 7_000, 8_000]) fireEvent.change(slider(t.calc.swap), { target: { value } })
  expect(text(t.calc.swap)).toBe('8 000')
  expect(Store.save).not.toHaveBeenCalled()
  await waitFor(() => expect(Store.save).toHaveBeenCalledExactlyOnceWith({ ...saved, sacrificeMonthly: 8_000 }))
})

it('keeps a change when the page is left within that moment', async () => {
  const { router } = view()
  await screen.findByDisplayValue(/^72\s500$/)
  fireEvent.change(slider(t.calc.later), { target: { value: 40 } })
  expect(Store.save).not.toHaveBeenCalled()
  await act(() => router.navigate('/'))
  expect(Store.save).toHaveBeenCalledExactlyOnceWith({ ...saved, withdrawalTaxPct: 40 })
})

it('says so when a change could not be saved, and keeps it on the page', async () => {
  vi.mocked(Store.save).mockRejectedValue(new PersistenceError('offline'))
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await write(t.calc.swap, '6000')
  expect(await screen.findByText(persistenceErrorMessage(new PersistenceError('offline'), 'sv'))).toBeInTheDocument()
  await user.tab()
  expect(text(t.calc.swap)).toBe('6 000')
})

it('leaves what can’t be used in the field, marked, and does not save it', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await write(t.calc.later, '140')
  expect(field(t.calc.later)).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toHaveTextContent('Skriv en siffra, till exempel 3,5.')
  // 14 on the way could be used; 140 is not made into 100.
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, withdrawalTaxPct: 14 }))
})

it('takes the best amount, in whole kronor, and gives the old one back with an undo', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  // 72 500 − 56 086,50 = 16 413,50: half a krona more would be too much.
  const [best, byTheLine] = screen.getAllByRole('button', { name: /^Välj det bästa: 16\s413\skr$/ })
  await user.click(best)
  // The button stays where it is, with the focus, and says so.
  expect(best).toHaveFocus()
  for (const one of [best, byTheLine]) {
    expect(one).toHaveTextContent(t.best.chosen)
    expect(one).toHaveAttribute('aria-disabled', 'true')
  }
  await user.click(best)
  expect(text(t.calc.swap)).toBe('16 413')
  expect(screen.queryByText(/minskar din allmänna pension\.$/)).toBeNull()
  expect(screen.queryByText(/Du växlar ner under pensionstaket/)).toBeNull()
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, sacrificeMonthly: 16_413 }))

  await user.click(screen.getByRole('button', { name: 'Ångra' }))
  expect(text(t.calc.swap)).toBe('4 500')
  expect(best).not.toHaveAttribute('aria-disabled')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
})

it('has no best amount when every swap lowers the state pension, or none pays off', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, grossSalaryMonthly: 45_000 })
  view()
  expect(await screen.findByText(t.best.noRoom)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Välj det bästa/ })).toBeNull()
  await write(t.calc.gross, '72500')
  expect(screen.getAllByRole('button', { name: /^Välj det bästa/ })).toHaveLength(2)
  fireEvent.change(slider(t.calc.later), { target: { value: 60 } })
  expect(screen.getByText(t.best.noGain)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Välj det bästa/ })).toBeNull()
})

it('takes the tax of a kommun, saves which, and an undo brings the written rate back', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  expect(screen.getByText(/välj din kommun/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: new RegExp(t.rates.line) }))
  await user.type(await screen.findByRole('combobox', { name: 'Din kommun' }), 'stockh{Enter}')
  expect(field(t.rates.municipal)).toHaveValue('30,55')
  const chosen = { ...saved, municipalTaxPct: 30.55, kommun: '0180' }
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(chosen))
  expect(screen.getByText(/Stockholm 30,55\s%/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Ångra' }))
  expect(field(t.rates.municipal)).toHaveValue('31,5')
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(saved))
})

it('lets go of the kommun when another rate is written, or the page is reset', async () => {
  const chosen = { ...saved, municipalTaxPct: 30.55, kommun: '0180' }
  vi.mocked(Store.load).mockResolvedValue(chosen)
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await user.click(screen.getByRole('button', { name: new RegExp(t.rates.line) }))
  await screen.findByRole('dialog', { name: t.rates.title })
  await write(t.rates.municipal, '33')
  expect(screen.getByRole('combobox')).toHaveValue('')
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual({ ...saved, municipalTaxPct: 33 }))
  await choose(t.menu.reset)
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(defaultInputs()))
})

it('counts the church fee of the parish, saves only the choice, and an undo brings the parish back', async () => {
  const stockholm = { ...saved, municipalTaxPct: 30.55, kommun: '0180' }
  vi.mocked(Store.load).mockResolvedValue(stockholm)
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await user.click(screen.getByRole('button', { name: new RegExp(t.rates.line) }))
  await user.click(await screen.findByRole('switch', { name: /^Medlem i Svenska kyrkan/ }))
  expect(await screen.findByText(/välj din församling/)).toBeInTheDocument()
  await user.selectOptions(screen.getByRole('combobox', { name: 'Din församling' }), 'Bromma församling')
  const member = { ...stockholm, church: { parish: 'Bromma församling' } }
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(member))
  const r = computeLonevaxling(member, { ...figures, burialPct: 0.07, churchPct: 0.77 })
  expect(amount('pocket')).toBe(Math.round(r.netGivenUp / 12))
  expect(screen.queryByText(/välj din församling/)).toBeNull()
  // A parish belongs to its kommun.
  await user.type(screen.getByRole('combobox', { name: 'Din kommun' }), 'täby{Enter}')
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toMatchObject({ kommun: '0160', church: {} }))
  await user.click(screen.getByRole('button', { name: 'Ångra' }))
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(member))
  await user.click(screen.getByRole('switch', { name: /^Medlem i Svenska kyrkan/ }))
  await waitFor(() => expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(stockholm))
})

it('offers the tax of the kommun as the tax later', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, municipalTaxPct: 30.55, kommun: '0180' })
  view()
  // 30.55 and 0.07 for burials: what a pensioner there pays too.
  await user.click(await screen.findByRole('button', { name: /^Använd 30,62\s% som i Stockholm$/ }))
  expect(text(t.calc.later)).toBe('30,62')
  expect(screen.getByText('Samma som i Stockholm nu.')).toBeInTheDocument()
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, municipalTaxPct: 30.55, kommun: '0180', withdrawalTaxPct: 30.62 }))
})

it('resets to the example, and an undo brings every value back', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await choose(t.menu.reset)
  await waitFor(() => expect(text(t.calc.gross)).toBe('60 000'))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(defaultInputs()))
  await user.keyboard('{Control>}z{/Control}')
  await waitFor(() => expect(text(t.calc.gross)).toBe('72 500'))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
})

it('has no undo left once something else is changed, so that it never writes over that', async () => {
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  await choose(t.menu.reset)
  await waitFor(() => expect(text(t.calc.gross)).toBe('60 000'))
  await write(t.calc.gross, '81000')
  await user.keyboard('{Tab}{Control>}z{/Control}')
  expect(text(t.calc.gross)).toBe('81 000')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...defaultInputs(), grossSalaryMonthly: 81_000 }))
})

it('the point on the line and the slider are the same amount', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, grossSalaryMonthly: 60_000 })
  view()
  await screen.findByDisplayValue(/^60\s000$/)
  fireEvent.change(slider(t.curve.aria), { target: { value: 6_000 } })
  expect(text(t.calc.swap)).toBe('6 000')
  // Above 3 913 kr the state pension gets smaller, which the line does not count.
  expect(screen.getByText(/Mer än 3\s913\skr minskar/)).toHaveClass('is-warn')
  expect(screen.getByText(new RegExp(t.curve.beyond))).toBeInTheDocument()
  expect(screen.getByText(/Du växlar ner under pensionstaket/)).toBeInTheDocument()
})

it('says that we count with the whole salary when more than that is swapped', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, grossSalaryMonthly: 20_000, sacrificeMonthly: 25_000 })
  view()
  expect(await screen.findByText(/Mer än hela lönen. Vi räknar med 20\s000\skr\./)).toBeInTheDocument()
})

it.each([['nothing is swapped', { ...saved, sacrificeMonthly: 0 }], ['there is no salary', { ...saved, grossSalaryMonthly: 0 }]])('asks for an amount when %s', async (_, inputs) => {
  vi.mocked(Store.load).mockResolvedValue(inputs)
  const { router } = view()
  expect(await screen.findByText(t.calc.none)).toBeInTheDocument()
  expect(screen.getByTestId('per-hundred')).toHaveTextContent('–')
  await user.click(screen.getByRole('link', { name: t.tabs.steps }))
  await user.click(await screen.findByRole('button', { name: t.steps.toCalc }))
  expect(router.state.location.search).toBe('')
})

it('follows the money step by step, for a month or a year', async () => {
  view('/lonevaxling?view=steps')
  const r = computeLonevaxling(saved, figures)
  expect(await screen.findByText(t.steps.win.month)).toBeInTheDocument()
  expect(amount('gain')).toBeCloseTo(r.netBenefit / 12, 0)
  await user.click(screen.getByRole('radio', { name: t.steps.year }))
  expect(screen.getByText(t.steps.win.year)).toBeInTheDocument()
  expect(amount('gain')).toBe(Math.round(r.netBenefit))
  const get = within(screen.getByRole('list', { name: t.steps.get }))
  expect(get.getAllByRole('listitem').map((item) => item.querySelector('.step-bar > span')!.firstChild!.textContent))
    .toEqual([t.steps.sacrificed, t.steps.uplift, t.steps.taxLater, t.steps.pension])
})

it('says when it does not pay off', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, upliftPct: 0, withdrawalTaxPct: 60 })
  view()
  expect(await screen.findByText(/mindre än du avstår/)).toBeInTheDocument()
  expect(screen.getByText(t.calc.keyMissing)).toBeInTheDocument()
  expect(screen.getByText(/Skatten vid uttag \(60\s%\) är minst lika hög/)).toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: t.tabs.steps }))
  expect(await screen.findByText(t.steps.lose.month)).toBeInTheDocument()
  expect(screen.getByText(t.steps.whyNotText)).toBeInTheDocument()
})

it('says 0 kr, not that an amount is missing, when all of the pension goes to tax', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, withdrawalTaxPct: 100 })
  view()
  await screen.findByDisplayValue(/^72\s500$/)
  expect(amount('per-hundred')).toBe(0)
  expect(screen.queryByText(t.calc.none)).toBeNull()
  expect(document.querySelectorAll('.lv-coin-gone')).toHaveLength(10)
})

it('hides the explanations, but never the warnings', async () => {
  vi.mocked(Store.load).mockResolvedValue({ ...saved, grossSalaryMonthly: 45_000 })
  view()
  await screen.findByText(t.calc.lead, { exact: false })
  await choose('Dölj förklaringar')
  await waitFor(() => expect(screen.queryByText(t.calc.lead, { exact: false })).toBeNull())
  expect(screen.getByText(/ligger under pensionstaket/)).toBeInTheDocument()
  expect(screen.getByText(t.calc.swapNoRoom)).toBeInTheDocument()
})
