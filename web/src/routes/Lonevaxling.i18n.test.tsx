// @vitest-environment jsdom
// Löneväxling is in one language at a time, including the warnings, and its English
// explains the Swedish terms.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import Lonevaxling from './Lonevaxling'
import { LanguageProvider } from '../components/LanguageProvider'
import * as Store from '../lib/lonevaxling-store'
import type { Lang } from '../lib/i18n/lang'
import { installNativeDialog } from '../test/nativeDialog'

vi.mock('../lib/lonevaxling-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

async function renderPage(lang: Lang) {
  render(<LanguageProvider initial={lang}><MemoryRouter><Lonevaxling /></MemoryRouter></LanguageProvider>)
  await act(async () => {}) // the results show once the saved values are read
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue(null)
  vi.mocked(Store.save).mockResolvedValue()
})

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Lonevaxling copy', () => {
  it('renders statutory terms as "English (svenska)" in English', async () => {
    await renderPage('en')
    expect(screen.getByRole('heading', { name: 'Salary sacrifice' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Your salary before tax' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /What we count with/ }))
    expect(await screen.findByRole('textbox', { name: 'Municipal income tax (kommunalskatt)' })).toBeTruthy()
    expect(screen.getByText(/above the income pension ceiling \(pensionstak\), which is/)).toBeTruthy()
    expect(screen.getByText(/stays above the income pension ceiling \(pensionstak\) of/)).toBeTruthy()
    expect(screen.queryByText(/pensionstaket/)).toBeNull()
    await waitFor(() => expect(document.title).toBe('Salary sacrifice — Hemma·OS'))
  })

  it('renders Swedish with no English glosses in Swedish', async () => {
    await renderPage('sv')
    expect(screen.getByRole('heading', { name: 'Löneväxling' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Växla till pension varje månad' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Välj det bästa: 3\s913\skr$/ })).toHaveLength(2)
    expect(screen.getByText(/Lönen efter växling håller sig över pensionstaket/)).toBeTruthy()
    expect(screen.queryByText(/pension ceiling|salary/)).toBeNull()
    await waitFor(() => expect(document.title).toBe('Löneväxling — Hemma·OS'))
  })
})
