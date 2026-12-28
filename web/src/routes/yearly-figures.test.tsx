// @vitest-environment jsdom
// Plan 207: the three tools take their yearly figures from today's date in
// Stockholm, and a saved value stays what it was.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Konsultkalkyl from './Konsultkalkyl'
import Lonevaxling from './Lonevaxling'
import StudentLoan from './StudentLoan'
import { LanguageProvider } from '../components/LanguageProvider'
import * as KonsultStore from '../lib/konsult-store'
import * as LonevaxlingStore from '../lib/lonevaxling-store'
import * as StudentLoanStore from '../lib/studentloan-store'
import { defaultInputs } from '../lib/konsult'
import { swedishFigures } from '../lib/yearly-figures'
import { choose } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../lib/yearly-figures.json', () => import('../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))
vi.mock('../lib/konsult-store')
vi.mock('../lib/lonevaxling-store')
vi.mock('../lib/studentloan-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))
installNativeDialog()

// A minute on each side of midnight in Sweden, when it is still 2026 in UTC.
const LAST_OF_2026 = '2026-12-31T22:59:00Z'
const FIRST_OF_2027 = '2026-12-31T23:01:00Z'

function renderAt(now: string, page: ReactElement, address = '/') {
  vi.setSystemTime(new Date(now))
  return render(<LanguageProvider initial="en"><MemoryRouter initialEntries={[address]}>{page}</MemoryRouter></LanguageProvider>)
}
const digits = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value.replace(/\D/g, '')

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.mocked(KonsultStore.load).mockResolvedValue(null)
  vi.mocked(LonevaxlingStore.load).mockResolvedValue(null)
  vi.mocked(StudentLoanStore.load).mockResolvedValue(null)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Konsultkalkyl', () => {
  const openRates = async () => userEvent.click(await screen.findByRole('button', { name: /What we count with/ }))
  const allowance = () => digits('Dividend allowance (gränsbelopp)')
  const stateTaxYearly = () => Number(screen.getByRole('row', { name: /^State income tax/ }).lastElementChild!.textContent)

  it.each([
    [LAST_OF_2026, '322400'],
    [FIRST_OF_2027, '333600'],
  ])('starts with the allowance of the year at %s', async (now, expected) => {
    renderAt(now, <Konsultkalkyl />)
    await openRates()
    expect(allowance()).toBe(expected)
    expect(KonsultStore.save).not.toHaveBeenCalled()
  })

  // 56 484 × 12 = 677 808: 3 481.60 kr of state tax with the 2026 figures, 1.60
  // with the 2027 ones (worked out in konsult.test.ts).
  it.each([
    [LAST_OF_2026, -3_481.6],
    [FIRST_OF_2027, -1.6],
  ])('keeps an allowance saved in 2026, and taxes the salary by the year at %s', async (now, stateTax) => {
    const saved = { ...defaultInputs(swedishFigures(2026).figures), grossSalaryMonthly: 56_484, lonevaxlingMonthly: 0 }
    vi.mocked(KonsultStore.load).mockResolvedValue(saved)
    renderAt(now, <Konsultkalkyl />, '/?view=steps')
    await userEvent.click(await screen.findByRole('button', { name: /^Every line/ }))
    expect(stateTaxYearly()).toBeCloseTo(stateTax, 6)
    await userEvent.click(screen.getByRole('link', { name: 'Calculate' }))
    await openRates()
    expect(allowance()).toBe('322400')
    expect(KonsultStore.save).not.toHaveBeenCalled()
  })

  it('reset saves the allowance of the current year', async () => {
    vi.mocked(KonsultStore.save).mockResolvedValue()
    renderAt(FIRST_OF_2027, <Konsultkalkyl />)
    await screen.findByText(/These figures are made up/)
    await choose('More', 'Reset to the example')
    await waitFor(() => expect(KonsultStore.save).toHaveBeenCalledExactlyOnceWith(defaultInputs(swedishFigures(2027).figures)))
  })
})

describe('Löneväxling', () => {
  it.each([
    [LAST_OF_2026, /56.087.kr/], // 8.07 × 83 400 / 12 = 56 086.50
    [FIRST_OF_2027, /58.239.kr/], // 8.07 × 86 600 / 12 = 58 238.50
  ])('warns with the pension ceiling of the year at %s', async (now, ceiling) => {
    vi.mocked(LonevaxlingStore.load).mockResolvedValue({
      grossSalaryMonthly: 70_000, sacrificeMonthly: 3_000, upliftPct: 5.76, withdrawalTaxPct: 32, municipalTaxPct: 32.38,
    })
    renderAt(now, <Lonevaxling />)
    expect(await screen.findByText(/stays above the income pension ceiling/)).toHaveTextContent(ceiling)
  })
})

describe('Studielån', () => {
  it('starts with the rate and threshold in force today', async () => {
    renderAt(FIRST_OF_2027, <StudentLoan />)
    await userEvent.click(await screen.findByRole('button', { name: /^What we count with/ }))
    expect(screen.getByLabelText('The loan’s rate')).toHaveValue('4,1')
    expect(digits('Sweden overseas threshold')).toBe('26900')
    expect(StudentLoanStore.save).not.toHaveBeenCalled()
  })
})
