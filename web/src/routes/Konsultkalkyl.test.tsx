// @vitest-environment jsdom
// The fields must show the saved values, and nothing may be saved before they are read.
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Konsultkalkyl from './Konsultkalkyl'
import { konsultMessages } from './Konsultkalkyl.messages'
import { LanguageProvider } from '../components/LanguageProvider'
import { computeContracting, defaultInputs, type KonsultInputs } from '../lib/konsult'
import { kommunTax } from '../lib/municipal-tax'
import * as Store from '../lib/konsult-store'
import { swedishFigures } from '../lib/yearly-figures'

vi.mock('../lib/konsult-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

const t = konsultMessages.sv
const { figures } = swedishFigures(2026)
const saved: KonsultInputs = {
  rate: 1_250, hoursPerWeek: 37.5, weeksPerYear: 51, holidayWeeks: 7, sickWeeks: 2,
  grossSalaryMonthly: 61_000, lonevaxlingMonthly: 4_000, otherCostMonthly: 7_500,
  employerFeePct: 30.1, sarskildLoneskattPct: 23.5, corporateTaxPct: 19.5,
  municipalTaxPct: 31.25, dividendAllowance: 300_000, dividendTaxPct: 21,
}
/** Label → the text in the field. */
const SHOWN: [string, string][] = [
  [t.rate, '1 250'], [t.hoursPerWeek, '37,5'], [t.weeksPerYear, '51'], [t.holiday, '7'], [t.sick, '2'],
  [t.grossMonthly, '61 000'], [t.lonevaxlingMonthly, '4 000'], [t.otherMonthly, '7 500'],
]
const SHOWN_RATES: [string, string][] = [
  [t.employerFee, '30,1'], [t.sarskild, '23,5'], [t.corpTax, '19,5'],
  [t.municipalTax, '31,25'], [t.dividendAllowance, '300 000'], [t.dividendTax, '21'],
]

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const text = (label: string) => field(label).value.replace(/\s/g, ' ')
const open = () => render(<LanguageProvider initial="sv"><MemoryRouter><Konsultkalkyl /></MemoryRouter></LanguageProvider>)
const openRates = () => userEvent.click(screen.getByRole('button', { name: /Skattesatser 2026/ }))
const monthlyNet = () => document.querySelector('.hero-big')?.textContent

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  vi.mocked(Store.save).mockResolvedValue()
})

afterEach(() => { vi.useRealTimers() })

it('shows every saved value once it is read, with the figures to match, and writes nothing', async () => {
  vi.mocked(Store.load).mockResolvedValue(saved)
  open()
  await screen.findByDisplayValue(/^1\s250$/)
  for (const [label, shown] of SHOWN) expect([label, text(label)]).toEqual([label, shown])
  await openRates()
  for (const [label, shown] of SHOWN_RATES) expect([label, text(label)]).toEqual([label, shown])
  expect(Number(monthlyNet())).toBeCloseTo(computeContracting(saved, figures).totalNetIncome / 12, 6)
  expect(Store.save).not.toHaveBeenCalled()
})

it('cannot be edited or reset before the saved values are read, so they are never overwritten', async () => {
  let answer!: (value: KonsultInputs | null) => void
  vi.mocked(Store.load).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  open()
  await userEvent.type(field(t.rate), '9')
  await userEvent.click(screen.getByRole('button', { name: t.reset }))
  expect(Store.save).not.toHaveBeenCalled()
  // No example values either: they would look like the household's own.
  expect(text(t.rate)).toBe('')
  expect(monthlyNet()).toBeUndefined()
  expect(screen.getByRole('status').textContent).toBe('Laddar sparade uppgifter…')

  await act(async () => { answer(saved) })
  expect(field(t.rate).disabled).toBe(false)
  await userEvent.clear(field(t.rate))
  await userEvent.type(field(t.rate), '1300')
  expect(Store.save).toHaveBeenLastCalledWith({ ...saved, rate: 1_300 })
})

it.each([
  ['nothing is saved', () => Promise.resolve(null)],
  ['the read fails', () => Promise.reject(new Error('read failed'))],
])('shows the example values when %s, and does not save them', async (_, answer) => {
  vi.mocked(Store.load).mockImplementation(answer)
  open()
  await screen.findByDisplayValue(/^1\s000$/)
  expect(field(t.rate).disabled).toBe(false)
  expect(Store.save).not.toHaveBeenCalled()
})

it('keeps a half-typed decimal while typing and tidies it on leaving the field', async () => {
  vi.mocked(Store.load).mockResolvedValue(saved)
  open()
  await screen.findByDisplayValue('37,5')
  await userEvent.clear(field(t.hoursPerWeek))
  await userEvent.type(field(t.hoursPerWeek), '38,')
  expect(text(t.hoursPerWeek)).toBe('38,')
  await userEvent.tab()
  expect(text(t.hoursPerWeek)).toBe('38')
})

it('reset shows the example values and saves them once', async () => {
  vi.mocked(Store.load).mockResolvedValue(saved)
  open()
  await screen.findByDisplayValue(/^1\s250$/)
  await userEvent.click(screen.getByRole('button', { name: t.reset }))
  expect(text(t.rate)).toBe('1 000')
  expect(text(t.hoursPerWeek)).toBe('40')
  expect(vi.mocked(Store.save).mock.calls).toEqual([[defaultInputs(figures)]])
})

it('takes the tax of a kommun, and lets go of it when another is written', async () => {
  vi.mocked(Store.load).mockResolvedValue(saved)
  open()
  await screen.findByDisplayValue(/^1\s250$/)
  await openRates()
  await userEvent.type(screen.getByRole('combobox', { name: 'Din kommun' }), 'göteb{Enter}')
  const next = { ...saved, municipalTaxPct: kommunTax('1480', 2026)!.ratePct, kommun: '1480' }
  expect(Store.save).toHaveBeenLastCalledWith(next)
  expect(Number(monthlyNet())).toBeCloseTo(computeContracting(next, figures).totalNetIncome / 12, 6)
  await userEvent.clear(field(t.municipalTax))
  await userEvent.type(field(t.municipalTax), '31,25')
  expect(vi.mocked(Store.save).mock.lastCall![0]).toStrictEqual(saved)
  expect(screen.getByRole('combobox')).toHaveValue('')
})
