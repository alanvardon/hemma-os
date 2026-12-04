// @vitest-environment jsdom
// Plan 157 — Huskalendern renders in English and Swedish; the stored category
// values stay Swedish, only their labels translate.
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import * as Store from '../lib/huskalendern-store'
import Huskalendern from './Huskalendern'

vi.mock('../lib/huskalendern-store')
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
