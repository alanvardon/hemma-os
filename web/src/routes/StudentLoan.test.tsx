// @vitest-environment jsdom
// Studielån as somebody uses it: the saved figures come first, the answer and the reason
// follow them, a change is saved a moment later, and what goes wrong with either is seen.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import PersistenceNotice from '../components/PersistenceNotice'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import { reportRead } from '../lib/read-status'
import { computeStudentLoan, defaultStudentLoanInputs, type StudentLoanInputs } from '../lib/studentloan'
import * as Store from '../lib/studentloan-store'
import { tips } from '../lib/studentloan-view'
import { installNativeDialog } from '../test/nativeDialog'
import StudentLoan from './StudentLoan'
import { m } from './StudentLoan.messages'

vi.mock('../lib/studentloan-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

const t = m.sv
const RESOURCE = 'tool_state:studentloan'
/** Written off in 2040 with a lot left: cheapest to let it run. */
const saved: StudentLoanInputs = {
  balance_gbp: 30_500, interest_rate: 4.25, rate_stress: 0.5, first_due_year: 2015, current_year: 2026, income_sek: 610_000,
  fx_sek_per_gbp: 13.4, salary_growth_pct: 2.5, se_threshold_gbp: 27_300, hold_threshold_flat: true, opportunity_rate_pct: 4.5, slc_monthly_gbp: 456,
}
/** Paid off by itself long before that, at a higher rate than the money earns. */
const small: StudentLoanInputs = { ...saved, balance_gbp: 9_000, opportunity_rate_pct: 2 }

const user = userEvent.setup({ delay: null })
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name })
const plain = (text: string | null | undefined) => (text ?? '').replace(/\s/g, ' ').trim()
const text = (name: string) => plain(field(name).value)
const pounds = (amount: number) => '£' + String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
/** Without what floats beside it for a moment: by how much it changed. */
const figure = (id: string) => plain(screen.getByTestId(id).firstChild!.textContent)
const view = (path = '/student-loan') => {
  const router = createMemoryRouter([{ path: '/', element: <p>start</p> }, { path: '/student-loan', element: <StudentLoan /> }], { initialEntries: [path] })
  return { router, ...render(<LanguageProvider initial="sv"><RouterProvider router={router} /><PersistenceNotice /></LanguageProvider>) }
}
const ready = () => screen.findByTestId('answer')
const load = (inputs: StudentLoanInputs | null) => vi.mocked(Store.load).mockResolvedValue(inputs)
/** The menu under "…". */
const choose = async (name: string) => {
  await user.click(screen.getByRole('button', { name: /^Mer$/ }))
  await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + name) }))
}
const write = async (name: string, value: string) => { await user.clear(field(name)); await user.type(field(name), value) }
const openRules = async () => {
  await user.click(screen.getByRole('button', { name: new RegExp('^' + t.rules.line) }))
  return within(await screen.findByRole('dialog', { name: t.rules.title }))
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) // jsdom can't draw the coins
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  localStorage.clear()
  reportRead(RESOURCE, 'cloud')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T10:00:00+01:00'))
  load(saved)
  vi.mocked(Store.save).mockResolvedValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('shows every saved value once it is read, with the figures to match, and writes nothing', async () => {
  const r = computeStudentLoan(saved)
  view()
  await ready()
  expect([t.calc.balance, t.calc.income, t.calc.earns, t.calc.stress].map(text)).toEqual(['30 500', '610 000', '4,5', '0,5'])
  expect(figure('answer')).toBe(t.ways.run)
  expect(figure('gain')).toBe(pounds(30_500 - r.ride_it_out.pv_gbp))
  expect(screen.queryByText(t.example)).toBeNull()

  const rules = await openRules(), p = t.rules
  expect([p.rate, p.threshold, p.fx, p.growth, p.letter].map((name) => plain(rules.getByRole<HTMLInputElement>('textbox', { name }).value)))
    .toEqual(['4,25', '27 300', '13,4', '2,5', '456'])
  expect(rules.getByRole('combobox', { name: p.firstDue })).toHaveValue('2015')
  expect(rules.getByRole('switch', { name: new RegExp('^' + p.flat) })).toBeChecked()
  expect(Store.save).not.toHaveBeenCalled()
})

it('has nothing to change, and shows no made-up answer, before the saved values are read', async () => {
  let answer!: (value: StudentLoanInputs | null) => void
  vi.mocked(Store.load).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  view()
  expect(screen.getByText(t.reading)).toHaveAttribute('role', 'status')
  expect(screen.queryAllByRole('textbox')).toEqual([])
  expect(screen.queryAllByRole('slider')).toEqual([])
  expect(screen.queryByTestId('answer')).toBeNull()

  await act(async () => { answer(saved) })
  await write(t.calc.balance, '31000')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, balance_gbp: 31_000 }))
})

it('starts with an example that says so and is not saved, until something is changed', async () => {
  load(null)
  view()
  expect(await screen.findByText(t.example)).toBeInTheDocument()
  expect(text(t.calc.balance)).toBe('20 000')
  expect(Store.save).not.toHaveBeenCalled()
  await write(t.calc.balance, '18000')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...defaultStudentLoanInputs('2026-12-28'), balance_gbp: 18_000 }))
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

it('saves once when a slider is dragged, and at once when the page is left', async () => {
  const { unmount } = view()
  await ready()
  for (const value of [28_000, 26_000, 25_000]) fireEvent.change(slider(t.calc.balance), { target: { value } })
  expect(Store.save).not.toHaveBeenCalled()
  await waitFor(() => expect(Store.save).toHaveBeenCalledExactlyOnceWith({ ...saved, balance_gbp: 25_000 }))
  fireEvent.change(slider(t.calc.income), { target: { value: 700_000 } })
  unmount()
  expect(Store.save).toHaveBeenLastCalledWith({ ...saved, balance_gbp: 25_000, income_sek: 700_000 })
})

it('says so when a change is not saved, and keeps it', async () => {
  const error = new PersistenceError('offline')
  vi.mocked(Store.save).mockRejectedValue(error)
  view()
  await ready()
  await write(t.calc.balance, '31000')
  expect(await screen.findByText(persistenceErrorMessage(error, 'sv'))).toBeInTheDocument()
  expect(text(t.calc.balance)).toBe('31000')
  expect(figure('gain')).toBe(pounds(31_000 - computeStudentLoan({ ...saved, balance_gbp: 31_000 }).ride_it_out.pv_gbp))
})

it('does not count with something that is not a number, and says so', async () => {
  view()
  await ready()
  await write(t.calc.income, 'abc')
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(vi.mocked(Store.save).mock.calls.every(([one]) => Number.isFinite(one.income_sek))).toBe(true)
  expect(figure('answer')).toBe(t.ways.run)
})

// ── The answer and why ──

it('says what is written off when that is why it is cheapest to let it run', async () => {
  const r = computeStudentLoan(saved)
  view()
  await ready()
  const left = r.balance_series.at(-1)!.balance_gbp
  expect(plain(document.querySelector('.view-result .sl-says')!.textContent)).toBe(`${pounds(left)} är kvar 2040 och skrivs av.`)
})

it('says that nothing is written off when it is cheapest to pay now', async () => {
  const r = computeStudentLoan(small)
  load(small)
  view()
  await ready()
  expect(figure('answer')).toBe(t.ways.now)
  expect(figure('gain')).toBe(pounds(r.ride_it_out.pv_gbp - 9_000))
  const paidOff = 2026 + Math.floor(r.cleared_month_index! / 12)
  expect(screen.getByText(t.calc.why.nowCleared(paidOff))).toBeInTheDocument()
})

it('says that too much is paid before the rest is written off, when that is why', async () => {
  load({ ...saved, balance_gbp: 20_000, rate_stress: 3 })
  view()
  await ready()
  expect(figure('answer')).toBe(t.ways.now)
  expect(plain(document.querySelector('.view-result .sl-says')!.textContent)).toMatch(/^£[\d ]+ skrivs av 2040, men innan dess har du betalat mer/)
})

it('compares with paying now also when the loan would be paid off by itself', async () => {
  // The money earns more than the loan costs. "Clearing it now would waste £0" was wrong.
  const inputs = { ...small, opportunity_rate_pct: 8 }, r = computeStudentLoan(inputs)
  load(inputs)
  view()
  await ready()
  expect(figure('answer')).toBe(t.ways.run)
  expect(figure('gain')).toBe(pounds(9_000 - r.ride_it_out.pv_gbp))
  expect(9_000 - r.ride_it_out.pv_gbp).toBeGreaterThan(500)
})

it('says what is in a pan when it is pointed at, from the scale or the name under it', async () => {
  const r = computeStudentLoan(small)
  load(small)
  view()
  await ready()
  const tag = () => document.querySelector('.sl-tag')
  const lit = () => document.querySelector('.sl-sides li.is-on')?.getAttribute('data-side')
  const apart = pounds(r.ride_it_out.pv_gbp - 9_000)
  expect(tag()).toBeNull()

  // The mouse shows it while it is over the pan.
  fireEvent.pointerOver(document.querySelector('.sl-pan[data-pile="run"] .sl-coin')!, { pointerType: 'mouse' })
  expect(plain(tag()!.textContent)).toMatch(new RegExp(`^${pounds(r.ride_it_out.pv_gbp)}${t.calc.scale.more(apart)}ett mynt ≈ £[\\d ]+0$`))
  expect(lit()).toBe('run')
  expect(document.querySelector('.sl-scale')).toHaveAttribute('aria-hidden', 'true')
  fireEvent.pointerLeave(document.querySelector('.sl-weigh')!, { pointerType: 'mouse' })
  expect(tag()).toBeNull()

  // A finger taps the name under it, and taps it again to let it go.
  const now = document.querySelector('.sl-sides li[data-side="now"]')!
  fireEvent.pointerUp(now, { pointerType: 'touch' })
  expect(plain(tag()!.textContent)).toContain(t.calc.scale.less(apart))
  expect(lit()).toBe('now')
  fireEvent.pointerUp(now, { pointerType: 'touch' })
  expect(tag()).toBeNull()
})

it.each([
  ['nothing is left', { ...saved, balance_gbp: 0 }, t.calc.nothing],
  ['it should have been written off', { ...saved, first_due_year: 2001 }, t.calc.passed],
])('has no years to compare when %s', async (_, inputs, heading) => {
  load(inputs)
  view()
  await ready()
  expect(figure('answer')).toBe(heading)
  expect(screen.queryByRole('slider', { name: t.when.aria })).toBeNull()
  expect(screen.queryByText(t.tips.title)).toBeNull()
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
  await user.click(screen.getByRole('link', { name: t.tabs.ways }))
  // Not what the income alone would have meant.
  await screen.findByTestId('month')
  expect(figure('month')).toBe('£0')
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

it('tries what would change the answer, and an undo brings it back', async () => {
  const found = tips(saved), income = found.find((tip) => tip.lever === 'income_sek')!
  view()
  await ready()
  expect(screen.getAllByRole('button', { name: /^Prova/ })).toHaveLength(found.length)
  await user.click(screen.getByRole('button', { name: /^Prova: Om du tjänar/ }))
  await waitFor(() => expect(figure('answer')).toBe(t.ways.now))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, income_sek: income.value }))
  await user.keyboard('{Control>}z{/Control}')
  await waitFor(() => expect(figure('answer')).toBe(t.ways.run))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
})

// ── The years ──

it('shows what another year costs, and how it is then paid, without saving it', async () => {
  view()
  await ready()
  const line = slider(t.when.aria), r = computeStudentLoan(saved)
  expect(line).toHaveAttribute('max', '14')
  fireEvent.change(line, { target: { value: 5 } })
  expect(plain(screen.getByTestId('says').textContent)).toMatch(/^Lös lånet 2031: £[\d ]+ i dagens pengar\. £[\d ]+ mer än det billigaste\.$/)
  expect(screen.getByRole('heading', { name: new RegExp('^' + t.when.coins(2031)) })).toBeInTheDocument()
  expect(screen.getByText(pounds(r.balance_series[5].balance_gbp), { normalizer: plain })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: t.when.go }))
  // The handle glides there; the words are there at once.
  await waitFor(() => expect(line).toHaveValue('14'))
  expect(plain(screen.getByTestId('says').textContent)).toMatch(/^Låt lånet löpa: .* Det är billigast\.$/)
  expect(plain(screen.getByTestId('total').textContent)).toMatch(new RegExp('^' + pounds(r.ride_it_out.nominal_gbp)))
  expect(screen.getByRole('button', { name: t.when.there })).toHaveAttribute('aria-disabled', 'true')
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(Store.save).not.toHaveBeenCalled()
})

it('plays the years to the end, and stops when asked to', async () => {
  load({ ...saved, first_due_year: 2003 }) // two years left
  view()
  await ready()
  // The handle glides after; the words say which year it is.
  const says = (way: string) => () => expect(plain(screen.getByTestId('says').textContent)).toMatch(new RegExp('^' + way))
  await user.click(screen.getByRole('button', { name: t.when.play }))
  await waitFor(says('Lös lånet 2027'), { timeout: 2_000 })
  await user.click(screen.getByRole('button', { name: t.when.stop }))
  await new Promise((resolve) => setTimeout(resolve, 900))
  says('Lös lånet 2027')()
  // From the beginning again.
  await user.click(screen.getByRole('button', { name: t.when.play }))
  await waitFor(says(t.names.now))
  await waitFor(says(t.names.run), { timeout: 3_000 })
  expect(await screen.findByRole('button', { name: t.when.play }, { timeout: 2_000 })).toBeInTheDocument()
})

it('keeps "let it run" chosen when that takes another number of years', async () => {
  view()
  await ready()
  await user.click(screen.getByRole('button', { name: t.when.go }))
  const rules = await openRules()
  await user.selectOptions(rules.getByRole('combobox', { name: t.rules.firstDue }), '2010')
  await waitFor(() => expect(slider(t.when.aria)).toHaveValue('9'))
  expect(plain(screen.getByTestId('says').textContent)).toMatch(/^Låt lånet löpa/)
})

// ── Three ways ──

it('puts the ways beside each other, with the year that was chosen', async () => {
  const r = computeStudentLoan(saved)
  view()
  await ready()
  fireEvent.change(slider(t.when.aria), { target: { value: 4 } })
  await user.click(screen.getByRole('link', { name: t.tabs.ways }))
  expect(figure('month')).toBe(pounds(r.monthly_repayment_gbp))
  const rows = [...document.querySelectorAll('.sl-ways > li')].map((row) => plain(row.textContent))
  expect(rows).toHaveLength(3)
  expect(rows[0]).toContain(`${t.names.run}skrivs av 2040${t.calc.scale.cheapest}${pounds(r.ride_it_out.pv_gbp)}${pounds(r.ride_it_out.nominal_gbp)} sammanlagt`)
  expect(rows[1]).toContain(`${t.names.now}${t.calc.scale.now}£30 500£30 500 sammanlagt`)
  expect(rows[2]).toContain(`Lös lånet 2030${t.monthly.chosen}`)
})

it('compares with the letter from SLC', async () => {
  const month = computeStudentLoan(saved).monthly_repayment_gbp
  const { unmount } = view('/student-loan?view=ways')
  expect(await screen.findByText(t.monthly.letterFar)).toBeInTheDocument()
  unmount()
  load({ ...saved, slc_monthly_gbp: Math.round(month) })
  const { unmount: leave } = view('/student-loan?view=ways')
  expect(await screen.findByText(new RegExp(t.monthly.letterClose))).toBeInTheDocument()
  leave()
  load({ ...saved, slc_monthly_gbp: undefined })
  view('/student-loan?view=ways')
  await screen.findByTestId('month')
  expect(screen.queryByText(/^Ditt brev från SLC/)).toBeNull()
})

it('explains why adding up the payments gives another answer', async () => {
  load({ ...small, opportunity_rate_pct: 8 })
  view('/student-loan?view=ways')
  expect(await screen.findByText(t.monthly.insight(t.ways.now, t.ways.run))).toBeInTheDocument()
})

// ── What we count with ──

it('changes the terms of the loan in the panel', async () => {
  view()
  await ready()
  const rules = await openRules(), p = t.rules
  await user.selectOptions(rules.getByRole('combobox', { name: p.firstDue }), '2012')
  expect(rules.getByText(p.firstDueHint(2037))).toBeInTheDocument()
  await user.click(rules.getByRole('switch', { name: new RegExp('^' + p.flat) }))
  await user.clear(rules.getByRole('textbox', { name: p.letter }))
  await user.clear(rules.getByRole('textbox', { name: p.fx }))
  await user.type(rules.getByRole('textbox', { name: p.fx }), '12,75')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith({ ...saved, first_due_year: 2012, hold_threshold_flat: false, fx_sek_per_gbp: 12.75, slc_monthly_gbp: undefined }))
})

it('has a saved year that is not in the list, and never a pound that costs nothing', async () => {
  load({ ...saved, first_due_year: 2004 })
  view()
  await ready()
  const rules = await openRules(), fx = rules.getByRole('textbox', { name: t.rules.fx })
  expect(rules.getByRole('combobox', { name: t.rules.firstDue })).toHaveValue('2004')
  await user.clear(fx)
  expect(fx).toHaveAttribute('aria-invalid', 'true')
  await user.type(fx, '0')
  expect(fx).toHaveAttribute('aria-invalid', 'true')
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(Store.save).not.toHaveBeenCalled()
})

it('resets to the example, and an undo brings every value back, but never over a later change', async () => {
  view()
  await ready()
  await choose(t.menu.reset)
  await waitFor(() => expect(text(t.calc.balance)).toBe('20 000'))
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(defaultStudentLoanInputs('2026-12-28')))
  await user.keyboard('{Control>}z{/Control}')
  await waitFor(() => expect(Store.save).toHaveBeenLastCalledWith(saved))
  expect(text(t.calc.balance)).toBe('30 500')

  await choose(t.menu.reset)
  await write(t.calc.balance, '21000')
  await user.keyboard('{Tab}{Control>}z{/Control}')
  expect(text(t.calc.balance)).toBe('21 000')
})

it('hides the explanations, but never the answer and why', async () => {
  view()
  await screen.findByText(t.calc.lead, { exact: false })
  await choose('Dölj förklaringar')
  await waitFor(() => expect(screen.queryByText(t.calc.lead, { exact: false })).toBeNull())
  expect(screen.getByText(/är kvar 2040 och skrivs av/)).toBeInTheDocument()
})
