// @vitest-environment jsdom
// Konsultkalkyl renders one language at a time; English writes statutory terms as
// "English (svenska)" from the glossary.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import * as Store from '../lib/konsult-store'
import { installNativeDialog } from '../test/nativeDialog'
import Konsultkalkyl from './Konsultkalkyl'

vi.mock('../lib/konsult-store')
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
installNativeDialog()

async function renderPage(lang: Lang, address = '/') {
  render(<LanguageProvider initial={lang}><MemoryRouter initialEntries={[address]}><Konsultkalkyl /></MemoryRouter></LanguageProvider>)
  await act(async () => {}) // the results show once the saved values are read
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null) // jsdom can't draw the coins
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  vi.mocked(Store.load).mockResolvedValue(null)
  vi.mocked(Store.save).mockResolvedValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Konsultkalkyl copy', () => {
  it('renders statutory terms as "English (svenska)" in English', async () => {
    await renderPage('en')
    expect(screen.getByRole('heading', { name: 'Contractor calculator' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Hourly rate' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /What we count with/ }))
    expect(await screen.findByRole('textbox', { name: 'Municipal income tax (kommunalskatt)' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Employer social contributions (arbetsgivaravgift)' })).toBeInTheDocument()
    expect(screen.queryByText('Timpris')).toBeNull()
    await waitFor(() => expect(document.title).toBe('Contractor calculator — Hemma·OS'))
  })

  it('has every line of the calculation in English', async () => {
    await renderPage('en', '/?view=steps')
    await userEvent.click(screen.getByRole('button', { name: /^Every line/ }))
    for (const name of [/^Earned income tax credit \(jobbskatteavdrag\)/, /^Tax on dividend −/, /^Retained profit/, /^Total net income/]) {
      expect(screen.getByRole('row', { name })).toBeInTheDocument()
    }
    expect(screen.queryByText(/^Utdelning|^Kvar i bolaget/)).toBeNull()
  })

  it('renders Swedish with no English glosses in Swedish', async () => {
    await renderPage('sv', '/?view=steps')
    expect(screen.getByRole('heading', { name: 'Konsultkalkyl' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Alla rader/ }))
    for (const name of [/^Jobbskatteavdrag/, /^Skatt på utdelning −/, /^Kvar i bolaget \d/, /^Total nettoinkomst/]) {
      expect(screen.getByRole('row', { name })).toBeInTheDocument()
    }
    expect(screen.queryByText(/salary|dividend|Revenue/i)).toBeNull()
    await waitFor(() => expect(document.title).toBe('Konsultkalkyl — Hemma·OS'))
  })
})
