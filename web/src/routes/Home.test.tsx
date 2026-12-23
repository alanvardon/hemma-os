// @vitest-environment jsdom
// Plan 157 — the hub renders fully in one language: sv has no English copy and
// en has no Swedish copy (the page used to mix both).
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import { pages } from '../lib/route-pages'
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
// Mutable so a test can seed a settled month; reset in beforeEach.
const monthEnd = vi.hoisted(() => ({ snapshot: { items: [] as unknown[], payments: [] as unknown[], settings: null as unknown } }))
vi.mock('../lib/manadsavslut-store', () => ({
  cachedSnapshot: () => monthEnd.snapshot,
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
  monthEnd.snapshot = { items: [], payments: [], settings: null }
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
    expect(grid.querySelectorAll('a.app-card').length).toBe(11)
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
    expect(within(grid).queryByText('Student loan')).toBeNull()
    expect(grid.querySelectorAll('a.app-card').length).toBe(11)
    expect(screen.getByText('Hoppa till verktyg')).toBeTruthy()
    expect(screen.getByText(/Kommer snart/)).toBeTruthy()
    expect(document.title).toBe('Hemma·OS — familjens nav')
    expect(screen.getByText(/^God (natt|morgon|dag|kväll)$/)).toBeTruthy()
  })
})

describe('Month-end card settlement line', () => {
  // The card's headline is the countdown to the NEXT close; the transfer shown
  // under it is the LATEST past settlement, so it must say so (it used to read
  // as the upcoming amount).
  function seedSettled() {
    monthEnd.snapshot = {
      items: [],
      payments: [{
        id: 'p1', created_at: '2026-11-30T12:00:00Z', item_ids: ['i1'],
        from_person: 'b', to_person: 'a', amount: 6197.48, period_label: 'november 2026', note: '',
      }],
      settings: { person_a_name: 'Alva', person_b_name: 'Bo' },
    }
  }

  it('labels the transfer as the last settlement in English', () => {
    seedSettled()
    renderHome('en')
    const line = screen.getByText((_, el) => el?.classList.contains('stat-sub') === true && /^Last settled: Bo → Alva · /.test(el.textContent ?? ''))
    expect(line.textContent).toMatch(/6\s197/)
    expect(screen.getByText('Next settlement')).toBeTruthy()
  })

  it('labels the transfer as the last settlement in Swedish', () => {
    seedSettled()
    renderHome('sv')
    expect(screen.getByText((_, el) => el?.classList.contains('stat-sub') === true && /^Senast uppgjort: Bo → Alva · /.test(el.textContent ?? ''))).toBeTruthy()
  })
})

describe('fetching a tool before it is opened (plan 205)', () => {
  const paths = Object.keys(pages)
  const started = () => paths.filter((path) => vi.mocked(pages[path]).mock.calls.length > 0)
  const cards = () => [...document.querySelectorAll<HTMLAnchorElement>('a.app-card')]
  const card = (path: string) => cards().find((a) => a.getAttribute('href') === path)!

  beforeEach(() => {
    for (const path of paths) vi.spyOn(pages, path).mockResolvedValue({ default: () => null })
  })
  afterEach(() => { vi.restoreAllMocks() })

  it.each([
    ['hovering', fireEvent.pointerEnter],
    ['focusing', fireEvent.focus],
    ['touching', fireEvent.touchStart],
  ] as const)('%s a card starts that tool and no other', (_, intend) => {
    renderHome('sv')
    expect(started()).toEqual([])
    intend(card('/konsultkalkyl'))
    expect(started()).toEqual(['/konsultkalkyl'])
    intend(card('/cv'))
    expect(started()).toEqual(['/konsultkalkyl', '/cv/:id?'])
  })

  it('every card has a page to fetch', () => {
    renderHome('sv')
    for (const a of cards()) {
      const before = started().length
      fireEvent.pointerEnter(a)
      expect(started().length, a.getAttribute('href')!).toBe(before + 1)
    }
  })

  it('ignores a failed download; opening the tool tries again', async () => {
    vi.mocked(pages['/loner']).mockRejectedValue(new TypeError('Failed to fetch'))
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    renderHome('sv')
    fireEvent.pointerEnter(card('/loner'))
    await new Promise((resolve) => setImmediate(resolve))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })
})
