// @vitest-environment jsdom
// Plan 157 — Huskalendern renders in English and Swedish; the stored category
// values stay Swedish, only their labels translate.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import { reportRead } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import * as Store from '../lib/huskalendern-store'
import Huskalendern from './Huskalendern'

vi.mock('../lib/huskalendern-store')
vi.mock('../lib/version', () => ({ reloadApp: vi.fn() }))
vi.mock('../lib/toolTransition', () => ({ useToolPageActive: () => false }))
vi.mock('../components/ThemeToggle', () => ({ default: () => null }))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.mocked(Store.listItems).mockResolvedValue([])
})

const renderPage = (lang: Lang) =>
  render(<LanguageProvider initial={lang}><MemoryRouter><Huskalendern /></MemoryRouter></LanguageProvider>)

describe('Huskalendern bilingual copy (plan 157)', () => {
  it('shows the English empty state', async () => {
    renderPage('en')
    expect(await screen.findByText("The house's memory, in one place")).toBeTruthy()
    expect(screen.getByText('Drain flushing')).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ Add' })).toBeTruthy()
    expect(screen.queryByText('Avloppsspolning')).toBeNull()
    await waitFor(() => expect(document.title).toBe('House calendar — Hemma·OS'))
  })

  it('shows the Swedish empty state unchanged', async () => {
    renderPage('sv')
    expect(await screen.findByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.getByText('Avloppsspolning')).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ Lägg till' })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Huskalendern — Hemma·OS'))
  })

  it('translates timeline rows and the dialog in English', async () => {
    const today = new Date()
    const iso = (d: Date) => d.toISOString().slice(0, 10)
    const soon = new Date(today.getTime() + 10 * 86400000)
    vi.mocked(Store.listItems).mockResolvedValue([
      { id: '1', created_at: '', type: 'contract', title: 'Elavtal', category: 'avtal', date: iso(soon), cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
    ] as never)
    renderPage('en')
    expect(await screen.findByText(/^Needs attention \(1\)$/)).toBeTruthy()
    expect(screen.getAllByText('in 10 days').length).toBeGreaterThan(0)
    expect(screen.getByText('Expires')).toBeTruthy()
    expect(screen.queryByText(/Behöver/)).toBeNull()
  })
})

describe('Huskalendern when the household cannot be read (plan 204)', () => {
  const answer = (source: 'cloud' | 'failed', items: unknown[] = []) => async () => {
    reportRead('house_items', source)
    return items as never
  }
  afterEach(() => { reportRead('house_items', 'cloud'); vi.mocked(reloadApp).mockClear() })

  it('says so instead of offering the examples, until a later read is good', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed'))
    renderPage('sv')
    expect(await screen.findByText('Kunde inte hämta Huskalendern.')).toBeTruthy()
    expect(screen.queryByText('Husets minne, på ett ställe')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Avloppsspolning' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)

    act(() => { reportRead('house_items', 'cloud') })
    expect(screen.getByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it('says it in English', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed'))
    renderPage('en')
    expect(await screen.findByText('Could not fetch the House calendar.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Drain flushing' })).toBeNull()
  })

  it('shows the normal start screen after a good, empty read', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('cloud'))
    renderPage('sv')
    expect(await screen.findByText('Husets minne, på ett ställe')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it('shows the saved rows after a failed read', async () => {
    vi.mocked(Store.listItems).mockImplementation(answer('failed', [
      { id: '1', created_at: '', type: 'log', title: 'Nytt tak', category: 'underhåll', date: '2025-01-01', cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
    ]))
    renderPage('sv')
    expect(await screen.findByText('Nytt tak')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
  })

  it.each(['cloud', 'failed'] as const)('says that it is loading until its own read is in (earlier read: %s)', async (earlier) => {
    reportRead('house_items', earlier) // on another page
    vi.mocked(Store.listItems).mockReturnValue(new Promise(() => {}))
    renderPage('sv')
    await act(async () => {})
    expect(screen.getByText('Laddar…')).toBeTruthy()
    expect(screen.queryByText('Kunde inte hämta Huskalendern.')).toBeNull()
    expect(screen.queryByText('Husets minne, på ett ställe')).toBeNull()
  })
})
