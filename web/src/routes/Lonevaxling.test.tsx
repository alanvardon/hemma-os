// @vitest-environment jsdom
// The fields must show the saved values, and nothing may be saved before they are read.
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Lonevaxling from './Lonevaxling'
import { lonevaxlingMessages } from './Lonevaxling.messages'
import { LanguageProvider } from '../components/LanguageProvider'
import { computeLonevaxling, defaultInputs, type LonevaxlingInputs } from '../lib/lonevaxling'
import * as Store from '../lib/lonevaxling-store'
import { swedishFigures } from '../lib/yearly-figures'

vi.mock('../lib/lonevaxling-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

const t = lonevaxlingMessages.sv
const { figures } = swedishFigures(2026)
const saved: LonevaxlingInputs = {
  grossSalaryMonthly: 72_500, sacrificeMonthly: 4_500, upliftPct: 6.25, withdrawalTaxPct: 30, municipalTaxPct: 31.5,
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const text = (label: string) => field(label).value.replace(/\s/g, ' ')
const open = () => render(<LanguageProvider initial="sv"><MemoryRouter><Lonevaxling /></MemoryRouter></LanguageProvider>)
const givenUp = () => document.querySelector('.flow-give .flow-val')?.textContent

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
  await screen.findByDisplayValue(/^72\s500$/)
  await userEvent.click(screen.getByRole('button', { name: /Skattesats 2026/ }))
  expect([t.grossMonthly, t.sacrificeMonthly, t.uplift, t.withdrawalTax, t.municipalTax].map(text))
    .toEqual(['72 500', '4 500', '6,25', '30', '31,5'])
  expect(Number(givenUp())).toBeCloseTo(computeLonevaxling(saved, figures).netGivenUp / 12, 6)
  expect(Store.save).not.toHaveBeenCalled()
})

it('cannot be edited, filled in or reset before the saved values are read, so they are never overwritten', async () => {
  let answer!: (value: LonevaxlingInputs | null) => void
  vi.mocked(Store.load).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  open()
  await userEvent.type(field(t.grossMonthly), '9')
  await userEvent.click(screen.getByRole('button', { name: t.suggest }))
  await userEvent.click(screen.getByRole('button', { name: t.reset }))
  expect(Store.save).not.toHaveBeenCalled()
  // No example values either: they would look like the household's own.
  expect(text(t.grossMonthly)).toBe('')
  expect(givenUp()).toBeUndefined()
  expect(screen.getByRole('status').textContent).toBe('Laddar sparade uppgifter…')

  await act(async () => { answer(saved) })
  expect(field(t.grossMonthly).disabled).toBe(false)
  await userEvent.clear(field(t.grossMonthly))
  await userEvent.type(field(t.grossMonthly), '73000')
  expect(Store.save).toHaveBeenLastCalledWith({ ...saved, grossSalaryMonthly: 73_000 })
})

it.each([
  ['nothing is saved', () => Promise.resolve(null)],
  ['the read fails', () => Promise.reject(new Error('read failed'))],
])('shows the example values when %s, and does not save them', async (_, answer) => {
  vi.mocked(Store.load).mockImplementation(answer)
  open()
  await screen.findByDisplayValue(/^60\s000$/)
  expect(field(t.grossMonthly).disabled).toBe(false)
  expect(Store.save).not.toHaveBeenCalled()
})

it('the suggested amount and a reset both change the fields', async () => {
  vi.mocked(Store.load).mockResolvedValue(saved)
  open()
  await screen.findByDisplayValue(/^72\s500$/)
  const sacrificeMonthly = Math.round(computeLonevaxling(saved, figures).suggestedSacrifice)
  expect(sacrificeMonthly).not.toBe(saved.sacrificeMonthly)
  await userEvent.click(screen.getByRole('button', { name: t.suggest }))
  expect(field(t.sacrificeMonthly).value.replace(/\s/g, '')).toBe(String(sacrificeMonthly))
  await userEvent.click(screen.getByRole('button', { name: t.reset }))
  expect(text(t.sacrificeMonthly)).toBe('3 000')
  expect(vi.mocked(Store.save).mock.calls).toEqual([[{ ...saved, sacrificeMonthly }], [defaultInputs()]])
})
