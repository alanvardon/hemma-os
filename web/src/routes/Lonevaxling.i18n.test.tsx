// @vitest-environment jsdom
// Plan 158 — Löneväxling renders one language at a time, including the
// warnings built by the pure `buildWarnings` helper.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import Lonevaxling from './Lonevaxling'
import { LanguageProvider } from '../components/LanguageProvider'
import * as Store from '../lib/lonevaxling-store'
import type { Lang } from '../lib/i18n/lang'

vi.mock('../lib/lonevaxling-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

async function renderPage(lang: Lang) {
  render(<LanguageProvider initial={lang}><MemoryRouter><Lonevaxling /></MemoryRouter></LanguageProvider>)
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

describe('Lonevaxling copy', () => {
  it('renders statutory terms as "English (svenska)" in English', async () => {
    await renderPage('en')
    expect(screen.getByRole('heading', { name: 'Salary sacrifice' })).toBeTruthy()
    expect(screen.getByLabelText('Salary sacrifice (löneväxling) / month')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Tax rate 2026/ }))
    expect(await screen.findByLabelText('Municipal income tax (kommunalskatt)')).toBeTruthy()
    expect(screen.getByText('Income pension ceiling (pensionstak) / month')).toBeTruthy()
    expect(screen.getByText('Suggest the optimal amount')).toBeTruthy()
    expect(screen.getByText(/income pension ceiling \(pensionstak\) of/)).toBeTruthy()
    expect(screen.queryByText('Föreslå optimalt belopp')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Salary sacrifice — Hemma·OS'))
  })

  it('renders the original Swedish with no English glosses in Swedish', async () => {
    await renderPage('sv')
    expect(screen.getByRole('heading', { name: 'Löneväxling' })).toBeTruthy()
    expect(screen.getByLabelText('Löneväxling / mån')).toBeTruthy()
    expect(screen.getByText('Föreslå optimalt belopp')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Återställ' })).toBeTruthy()
    expect(screen.getByText(/Lönen efter växling håller sig över pensionstaket/)).toBeTruthy()
    expect(screen.queryByText('Net salary given up')).toBeNull()
    expect(document.querySelector('.field-en')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Löneväxling — Hemma·OS'))
  })
})
