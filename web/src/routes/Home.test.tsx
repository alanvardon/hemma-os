// @vitest-environment jsdom
// Plan 157 — the hub renders fully in one language: sv has no English copy and
// en has no Swedish copy (the page used to mix both).
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import Home from './Home'

vi.mock('../components/HeroCanvas', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('../components/HouseholdMenu', () => ({ default: () => null }))
vi.mock('../components/FlipClock', () => ({ default: () => null }))
vi.mock('../components/usePersonIdentity', () => ({
  usePersonIdentity: () => ({ personFor: () => null, isMe: () => false }),
}))
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolCardActive: () => false }))
vi.mock('../lib/riksbank', () => ({
  fetchPolicyRate: () => Promise.resolve(null),
  nextDecision: () => null,
  currentPoint: () => ({ value: 0 }),
}))
vi.mock('../store/useStore', () => {
  const state = { scenarios: [], globalConstants: {}, hydrate: () => {} }
  const useStore = Object.assign((sel: (s: typeof state) => unknown) => sel(state), { getState: () => state })
  return { useStore }
})
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: () => Promise.resolve(null) }))
vi.mock('../lib/mortgage-store', () => ({
  cachedSnapshot: () => ({ loan_parts: [], payments: [], valuations: [] }),
  listLoanParts: () => Promise.resolve([]),
  listPayments: () => Promise.resolve([]),
  listValuations: () => Promise.resolve([]),
}))
vi.mock('../lib/manadsavslut-store', () => ({
  cachedSnapshot: () => ({ items: [], payments: [], settings: null }),
  listItems: () => Promise.resolve([]),
  listPayments: () => Promise.resolve([]),
  getSettings: () => Promise.resolve(null),
}))
vi.mock('../lib/huskalendern-store', () => ({
  cachedSnapshot: () => ({ items: [] }),
  listItems: () => Promise.resolve([]),
}))

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  sessionStorage.clear()
})

function renderHome(lang: Lang) {
  return render(
    <LanguageProvider initial={lang}>
      <MemoryRouter><Home /></MemoryRouter>
    </LanguageProvider>,
  )
}

describe('Home bilingual copy (plan 157)', () => {
  it('renders fully in English', () => {
    renderHome('en')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Everything for the')
    expect(screen.getByText('Tools', { selector: '.apps-label' })).toBeTruthy()
    const grid = document.querySelector('.app-grid') as HTMLElement
    expect(within(grid).getByText('Home purchase calculator')).toBeTruthy()
    expect(within(grid).getByText('House plan')).toBeTruthy()
    expect(within(grid).getByText('Student loan')).toBeTruthy()
    expect(within(grid).queryByText('Bostadskalkyl')).toBeNull()
    expect(within(grid).getAllByText(/^Open/).length).toBe(11)
    expect(within(grid).queryByText(/^Öppna/)).toBeNull()
    expect(screen.getByText('Skip to tools')).toBeTruthy()
    expect(screen.getByText(/Coming soon/)).toBeTruthy()
    expect(document.title).toBe('Hemma·OS — family hub')
    expect(screen.getByText(/^Good (night|morning|day|evening)$/)).toBeTruthy()
  })

  it('renders fully in Swedish', () => {
    renderHome('sv')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Allt för')
    expect(screen.getByText('Verktyg', { selector: '.apps-label' })).toBeTruthy()
    const grid = document.querySelector('.app-grid') as HTMLElement
    expect(within(grid).getByText('Bostadskalkyl')).toBeTruthy()
    expect(within(grid).getByText('Studielån')).toBeTruthy()
    expect(within(grid).getAllByText(/^Öppna/).length).toBe(11)
    expect(within(grid).queryByText(/^Open/)).toBeNull()
    expect(screen.getByText('Hoppa till verktyg')).toBeTruthy()
    expect(screen.getByText(/Kommer snart/)).toBeTruthy()
    expect(document.title).toBe('Hemma·OS — familjens nav')
    expect(screen.getByText(/^God (natt|morgon|dag|kväll)$/)).toBeTruthy()
  })
})
