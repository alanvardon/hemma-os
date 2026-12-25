// @vitest-environment jsdom
// Plan 158 — Studielån renders in both languages. English is the page's original
// copy; Swedish uses the UK-loan glossary terms (no CSN vocabulary).
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import StudentLoan from './StudentLoan'
import { LanguageProvider } from '../components/LanguageProvider'
import * as Store from '../lib/studentloan-store'
import { defaultStudentLoanInputs } from '../lib/studentloan'
import type { Lang } from '../lib/i18n/lang'

vi.mock('../lib/studentloan-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))
vi.mock('../components/charts/StudentLoanChart', () => ({ default: () => <div /> }))

function renderPage(lang: Lang) {
  return render(
    <LanguageProvider initial={lang}><MemoryRouter><StudentLoan /></MemoryRouter></LanguageProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-01T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue(defaultStudentLoanInputs('2026-03-01'))
  vi.mocked(Store.save).mockResolvedValue()
})

afterEach(() => { vi.useRealTimers() })

describe('StudentLoan copy', () => {
  it('keeps the original English', async () => {
    renderPage('en')
    expect(await screen.findByLabelText('Current balance')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Student loan' })).toBeTruthy()
    expect(screen.getByText('Sweden overseas threshold')).toBeTruthy()
    expect(screen.getByText('Interest rate stress test')).toBeTruthy()
    expect(screen.getAllByText('Ride it out').length).toBeGreaterThan(0)
    expect(screen.queryByText('Studielån')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Student loan — Hemma·OS'))
  })

  it('renders Swedish with the glossary UK-loan terms', async () => {
    renderPage('sv')
    expect(await screen.findByLabelText('Nuvarande skuld')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Studielån' })).toBeTruthy()
    expect(screen.getByText('Inkomstgräns för boende i Sverige')).toBeTruthy()
    expect(screen.getByText('Stresstest av räntan')).toBeTruthy()
    expect(screen.getByText('Fastställd månadsbetalning')).toBeTruthy()
    expect(screen.getAllByText('Låt lånet löpa').length).toBeGreaterThan(0)
    expect(screen.getByText('Strategi')).toBeTruthy()
    expect(screen.queryByText('Current balance')).toBeNull()
    expect(document.body.textContent).not.toMatch(/CSN/)
    await waitFor(() => expect(document.title).toBe('Studielån — Hemma·OS'))
  })
})
