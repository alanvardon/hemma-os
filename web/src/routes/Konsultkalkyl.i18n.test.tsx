// @vitest-environment jsdom
// Plan 158 — Konsultkalkyl renders one language at a time. Swedish is the page's
// original Swedish (English glosses gone); English renders statutory terms as
// "English (svenska)" from the glossary.
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import Konsultkalkyl from './Konsultkalkyl'
import { LanguageProvider } from '../components/LanguageProvider'
import * as Store from '../lib/konsult-store'
import type { Lang } from '../lib/i18n/lang'

vi.mock('../lib/konsult-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

async function renderPage(lang: Lang) {
  render(<LanguageProvider initial={lang}><MemoryRouter><Konsultkalkyl /></MemoryRouter></LanguageProvider>)
  await act(async () => {}) // the results show once the saved values are read
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue(null)
  vi.mocked(Store.save).mockResolvedValue()
})

afterEach(() => { vi.useRealTimers() })

describe('Konsultkalkyl copy', () => {
  it('renders statutory terms as "English (svenska)" in English', async () => {
    await renderPage('en')
    expect(screen.getByRole('heading', { name: 'Contractor calculator' })).toBeTruthy()
    expect(screen.getByLabelText('Hourly rate')).toBeTruthy()
    expect(screen.getAllByText('Municipal income tax (kommunalskatt)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Earned income tax credit (jobbskatteavdrag)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Employer social contributions (arbetsgivaravgift)').length).toBeGreaterThan(0)
    expect(screen.getByText('Tax on dividend')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Salary vs dividend split' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy()
    expect(screen.queryByText('Timpris')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Contractor calculator — Hemma·OS'))
  })

  it('renders the original Swedish with no English glosses in Swedish', async () => {
    await renderPage('sv')
    expect(screen.getByRole('heading', { name: 'Konsultkalkyl' })).toBeTruthy()
    expect(screen.getByLabelText('Timpris')).toBeTruthy()
    expect(screen.getAllByText('Jobbskatteavdrag').length).toBeGreaterThan(0)
    expect(screen.getByText('Skatt på utdelning')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Fördelning mellan lön och utdelning' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Återställ' })).toBeTruthy()
    expect(screen.queryByText('Revenue')).toBeNull()
    expect(screen.queryByText('Work tax credit')).toBeNull()
    expect(document.querySelector('.field-en')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Konsultkalkyl — Hemma·OS'))
  })
})
