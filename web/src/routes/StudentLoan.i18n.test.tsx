// @vitest-environment jsdom
// Studielån renders one language at a time. Swedish uses the glossary's words for UK loans
// and none of CSN's.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import { defaultStudentLoanInputs } from '../lib/studentloan'
import * as Store from '../lib/studentloan-store'
import { installNativeDialog } from '../test/nativeDialog'
import StudentLoan from './StudentLoan'

vi.mock('../lib/studentloan-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

async function renderPage(lang: Lang, address = '/') {
  render(<LanguageProvider initial={lang}><MemoryRouter initialEntries={[address]}><StudentLoan /></MemoryRouter></LanguageProvider>)
  await act(async () => {}) // the results show once the saved values are read
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) // jsdom can't draw the coins
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue({ ...defaultStudentLoanInputs('2026-12-28'), balance_gbp: 30_000, slc_monthly_gbp: 140 })
  vi.mocked(Store.save).mockResolvedValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const SWEDISH = /[åäö]|\b(lånet|betalar|pund|kostar)\b/i
const ENGLISH = /\b(the|loan|paid|money|cheapest|year)\b/i
/** Everything that can be read, without the money. */
const words = () => document.body.textContent!

it('is only in English in English', async () => {
  await renderPage('en')
  expect(screen.getByRole('heading', { name: 'Student loan' })).toBeInTheDocument()
  expect(screen.getByTestId('answer')).toHaveTextContent('let it run')
  await userEvent.click(screen.getByRole('button', { name: /^What we count with/ }))
  expect(await screen.findByRole('textbox', { name: 'Sweden overseas threshold' })).toBeInTheDocument()
  expect(words()).not.toMatch(SWEDISH)
  await waitFor(() => expect(document.title).toBe('Student loan — Hemma·OS'))
})

it('is only in Swedish in Swedish, with the words for a UK loan', async () => {
  await renderPage('sv')
  expect(screen.getByRole('heading', { name: 'Studielån' })).toBeInTheDocument()
  expect(screen.getByTestId('answer')).toHaveTextContent('låta det löpa')
  await userEvent.click(screen.getByRole('button', { name: /^Så räknar vi/ }))
  expect(await screen.findByRole('textbox', { name: 'Inkomstgräns för boende i Sverige' })).toBeInTheDocument()
  expect(words()).not.toMatch(ENGLISH)
  expect(words()).not.toMatch(/CSN/)
  await waitFor(() => expect(document.title).toBe('Studielån — Hemma·OS'))
})

it.each([['en', SWEDISH], ['sv', ENGLISH]] as const)('has the three ways in %s', async (lang, other) => {
  await renderPage(lang, '/?view=ways')
  expect(screen.getByTestId('month')).toHaveTextContent('£144')
  expect(words()).not.toMatch(other)
})
