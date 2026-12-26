// @vitest-environment jsdom
// Plan 157 — the hub renders fully in one language: sv has no English copy and
// en has no Swedish copy (the page used to mix both).
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createHashRouter, MemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import RouteProgress from '../components/RouteProgress'
import { addDaysISO, todayISO } from '../lib/date'
import { LAST_OPENED_PREFIX } from '../lib/hub-stats'
import type { Lang } from '../lib/i18n/lang'
import { reportRead } from '../lib/read-status'
import { isWaitingForCode, pageRoute, pages } from '../lib/route-pages'
import { reloadApp } from '../lib/version'
import { markVtTransition } from '../lib/viewTransition'
import Home from './Home'

vi.mock('../components/HeroCanvas', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('../components/HouseholdMenu', () => ({ default: () => null }))
vi.mock('../components/FlipClock', () => ({ default: () => null }))
vi.mock('../components/usePersonIdentity', () => ({
  usePersonIdentity: () => ({ personFor: () => null, isMe: () => false }),
}))
vi.mock('@number-flow/react', () => ({
  default: ({ value, locales, format }: { value: number; locales?: string; format?: Intl.NumberFormatOptions }) =>
    <span>{value.toLocaleString(locales, format)}</span>,
}))
vi.mock('../App', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }))
vi.mock('../lib/toolTransition', () => ({ useToolCardActive: () => false }))
vi.mock('../lib/viewTransition', async (original) => ({
  ...(await original<typeof import('../lib/viewTransition')>()),
  markVtTransition: vi.fn(),
}))
vi.mock('../lib/version', async (original) => ({
  ...(await original<typeof import('../lib/version')>()),
  reloadApp: vi.fn(),
}))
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
// Mutable so a test can seed a loan; reset in beforeEach.
const mortgage = vi.hoisted(() => ({
  saved: { loan_parts: [] as unknown[], payments: [] as unknown[], valuations: [] as unknown[] } as {
    loan_parts: unknown[]; payments: unknown[]; valuations: unknown[]; mortgages?: unknown[]; rate_periods?: unknown[]
  },
  read: () => {},
}))
vi.mock('../lib/mortgage-store', () => ({
  cachedSnapshot: () => ({ mortgages: [], rate_periods: [], ...mortgage.saved }),
  listMortgages: async () => mortgage.saved.mortgages ?? [],
  listRatePeriods: async () => mortgage.saved.rate_periods ?? [],
  listLoanParts: async () => { mortgage.read(); return mortgage.saved.loan_parts },
  listPayments: async () => mortgage.saved.payments,
  listValuations: async () => mortgage.saved.valuations,
}))
// Mutable so a test can seed a settled month; reset in beforeEach.
const monthEnd = vi.hoisted(() => ({ snapshot: { items: [] as unknown[], payments: [] as unknown[], settings: null as unknown } }))
vi.mock('../lib/manadsavslut-store', () => ({
  cachedSnapshot: () => monthEnd.snapshot,
  listItems: () => Promise.resolve([]),
  listPayments: () => Promise.resolve([]),
  getSettings: () => Promise.resolve(null),
}))
// Mutable so a test can seed the calendar; reset in beforeEach.
const calendar = vi.hoisted(() => ({ items: [] as unknown[], read: () => {} }))
vi.mock('../lib/huskalendern-store', () => ({
  cachedSnapshot: () => ({ items: calendar.items }),
  listItems: async () => { calendar.read(); return calendar.items },
}))

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  sessionStorage.clear()
  monthEnd.snapshot = { items: [], payments: [], settings: null }
  mortgage.saved = { loan_parts: [], payments: [], valuations: [] }
  mortgage.read = () => {}
  calendar.items = []
  calendar.read = () => {}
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

describe('Mortgage card when the loans cannot be read (plan 204)', () => {
  const LOANS = ['mortgage_loan_parts', 'mortgage_payments']
  const part = { id: 'p1', created_at: '', label: 'Del 1', loan_number: '', start_balance: 2_000_000, start_date: '2024-01-01', archived: false }
  const payment = { id: 'pay1', created_at: '', loan_part_id: 'p1', date: '2026-01-31', kind: 'amortization', amount: 5_000, balance_after: 1_500_000 }
  const debt = () => document.querySelector('a.app-card[href="/bolanekoll"] .stat-value')?.textContent?.replace(/\s/g, ' ') ?? null
  const read = (source: 'cloud' | 'failed') => () => LOANS.forEach((resource) => reportRead(resource, source))
  afterEach(read('cloud'))

  it('shows no debt when the payments are missing', async () => {
    mortgage.saved = { loan_parts: [part], payments: [], valuations: [] }
    mortgage.read = read('failed')
    renderHome('sv')
    await act(async () => {})
    expect(debt()).toBeNull()
  })

  it('shows the debt of a loan without payments when the read was good', async () => {
    mortgage.saved = { loan_parts: [part], payments: [], valuations: [] }
    mortgage.read = read('cloud')
    renderHome('sv')
    await act(async () => {})
    expect(debt()).toContain('2 000 000')
  })

  it('shows the saved debt after a failed read', async () => {
    mortgage.saved = { loan_parts: [part], payments: [payment], valuations: [] }
    mortgage.read = read('failed')
    renderHome('sv')
    await act(async () => {})
    expect(debt()).toContain('1 500 000')
  })
})

describe('Huskalendern card with rate dates (plan 210)', () => {
  const inDays = (days: number) => addDaysISO(todayISO(), days)!
  const card = () => document.querySelector('a.app-card[href="/huskalendern"] .card-stat')?.textContent ?? null
  const SOURCES = ['mortgages', 'mortgage_loan_parts', 'mortgage_rate_periods', 'house_items']
  afterEach(() => SOURCES.forEach((resource) => reportRead(resource, 'cloud')))

  const pastLog = { id: '1', created_at: '', type: 'log', title: 'Nytt tak', category: 'underhåll', date: '2025-01-01', cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null }
  function seedRate(days: number) {
    mortgage.saved = {
      mortgages: [{ id: 'm', created_at: '', bank_id: 'b', label: 'Bolån', start_date: '2024-01-15', archived: false, end_date: null }],
      loan_parts: [{ id: 'p1', created_at: '', label: 'Del 1', loan_number: '', start_balance: 1_000_000, start_date: '2024-01-15', archived: false, mortgage_id: 'm' }],
      rate_periods: [{ id: 'r1', created_at: '', loan_part_id: 'p1', start_date: '2024-01-15', end_date: inDays(days), rate: 3.5, rate_type: 'bunden' }],
      payments: [], valuations: [],
    }
  }

  it('counts a rate date that is close, already from the saved copy', () => {
    seedRate(30)
    renderHome('sv')
    expect(card()).toContain('Behöver ses över')
    expect(card()).toContain('1 sak')
  })

  it.each([
    ['sv', 'Villkorsändringsdag · om 100 dagar'],
    ['en', 'Rate reset date · in 100 days'],
  ] as const)('shows the short title as the next date (%s)', async (lang, text) => {
    seedRate(100)
    renderHome(lang)
    await act(async () => {})
    expect(card()).toContain(text)
    expect(card()).not.toContain('Del 1')
  })

  it('says that nothing is planned after a good read', async () => {
    calendar.items = [pastLog]
    renderHome('sv')
    await act(async () => {})
    expect(card()).toContain('Inget planerat')
  })

  it.each(['mortgages', 'mortgage_loan_parts', 'mortgage_rate_periods'])('shows no stat when %s could not be read and is not saved', async (resource) => {
    calendar.items = [pastLog]
    mortgage.read = () => reportRead(resource, 'failed')
    renderHome('sv')
    await act(async () => {})
    expect(card()).toBeNull()
  })

  it('shows no stat when nothing at all could be read', async () => {
    mortgage.read = () => SOURCES.slice(0, 3).forEach((resource) => reportRead(resource, 'failed'))
    calendar.read = () => reportRead('house_items', 'failed')
    renderHome('sv')
    await act(async () => {})
    expect(card()).toBeNull()
  })

  it('still says that nothing is planned from saved copies after a failed read', async () => {
    calendar.items = [pastLog]
    // A saved agreement and part, without an end date.
    seedRate(30)
    mortgage.saved.rate_periods = [{ id: 'r1', created_at: '', loan_part_id: 'p1', start_date: '2024-01-15', end_date: null, rate: 3.5, rate_type: 'rörlig' }]
    mortgage.read = () => SOURCES.slice(0, 3).forEach((resource) => reportRead(resource, 'failed'))
    renderHome('sv')
    await act(async () => {})
    expect(card()).toContain('Inget planerat')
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

describe('opening a tool from its card (plan 205)', () => {
  const PAN_MS = 760
  const toolPaths = Object.keys(pages)

  /** What happened, in order: a tool's code asked for or arrived, the
   *  transition marked, the router told to go somewhere. */
  let events: string[]
  let requests: Array<{ path: string; arrive: () => void; fail: () => void }>
  let here: Set<string>
  let shifted: boolean
  let router: ReturnType<typeof createHashRouter>

  const line = () => screen.queryByRole('progressbar')
  const card = (path: string) => document.querySelector<HTMLAnchorElement>(`a.app-card[href="#${path}"]`)!
  // React renders at the end of each `act`, so a wait past the end of the pan
  // is taken in two steps: the line's clock starts with the second.
  const wait = async (ms: number) => {
    for (const step of ms > PAN_MS ? [PAN_MS, ms - PAN_MS] : [ms]) await act(() => vi.advanceTimersByTimeAsync(step))
  }
  const tap = (path: string) => act(async () => { fireEvent.click(card(path)) })
  const arrive = (path: string) => act(async () => requests.find((r) => r.path === path)!.arrive())
  const fail = (path: string) => act(async () => requests.find((r) => r.path === path)!.fail())
  const at = () => router.state.location.pathname
  const went = () => events.filter((e) => e.startsWith('go'))
  const openedNotes = () => vi.mocked(Storage.prototype.setItem).mock.calls
    .map(([key]) => key).filter((key) => key.startsWith(LAST_OPENED_PREFIX))
    .map((key) => key.slice(LAST_OPENED_PREFIX.length))

  /** The address changes without the router's doing: the browser's back button,
   *  a plain `#/…` link, or the bank callback. */
  const addressChangesTo = (hash: string) => act(async () => {
    window.history.pushState(null, '', hash)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })

  function openHome() {
    window.history.replaceState(null, '', '/#/')
    router = createHashRouter([{
      element: <><RouteProgress /><Outlet /></>,
      errorElement: <h1>Fel</h1>,
      children: [
        { path: '/', element: <Home /> },
        ...toolPaths.map((path) => ({ path, ...pageRoute(pages[path]) })),
      ],
    }])
    let to = router.state.navigation.location?.pathname
    router.subscribe(({ navigation }) => {
      if (navigation.location && navigation.location.pathname !== to) events.push(`go ${navigation.location.pathname}`)
      to = navigation.location?.pathname
    })
    return render(<LanguageProvider initial="sv"><RouterProvider router={router} /></LanguageProvider>)
  }

  /** A phone or reduced motion: no pan before the opening. */
  function withoutPan(query: string) {
    const { matchMedia } = window
    window.matchMedia = (q: string) => ({ ...matchMedia(q), matches: q === query })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    events = []
    requests = []
    here = new Set()
    shifted = false
    vi.mocked(reloadApp).mockReset()
    vi.mocked(markVtTransition).mockReset().mockImplementation((path, dir) => { events.push(`mark ${path} ${dir}`) })
    vi.spyOn(Storage.prototype, 'setItem')
    vi.spyOn(console, 'warn').mockImplementation(() => {}) // jsdom has no view transitions
    for (const path of toolPaths) {
      const page = { default: () => <h1>{`Sidan ${path}`}</h1> }
      vi.spyOn(pages, path).mockImplementation(() => {
        if (here.has(path)) return Promise.resolve(page)
        return new Promise((resolve, reject) => requests.push({
          path,
          arrive: () => { here.add(path); events.push(`arrived ${path}`); resolve(page) },
          fail: () => reject(new TypeError('Failed to fetch dynamically imported module')),
        }))
      })
    }
    // jsdom has no Web Animations. This one keeps its end position until it is
    // cancelled, like the real one with `fill: 'forwards'`.
    HTMLElement.prototype.animate = (_frames, options) => {
      shifted = true
      let cancel = () => {}
      const finished = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, (options as KeyframeAnimationOptions).duration as number)
        cancel = () => { clearTimeout(timer); shifted = false; reject(new DOMException('cancelled', 'AbortError')) }
      })
      return { finished, cancel: () => cancel() } as unknown as Animation
    }
  })

  afterEach(() => {
    router.dispose()
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('waits for the code, then marks the transition, then goes there', async () => {
    openHome()
    await tap('/loner')
    await wait(PAN_MS + 3000) // longer than the mark lasts
    expect(events).toEqual([])
    expect(at()).toBe('/')

    await arrive('/loner')
    expect(events).toEqual(['arrived /loner', 'mark /loner forward', 'go /loner'])
    expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
    expect(openedNotes()).toEqual(['/loner'])
  })

  it.each(['(max-width: 600px)', '(prefers-reduced-motion: reduce)'])('goes at once when the code is already here (%s)', async (query) => {
    withoutPan(query)
    here.add('/loner')
    openHome()
    await tap('/loner') // no time passes
    expect(events).toEqual(['mark /loner forward', 'go /loner'])
    expect(at()).toBe('/loner')
  })

  it('goes as soon as the pan is done when the code is already here, with no line', async () => {
    here.add('/loner')
    openHome()
    await tap('/loner')
    await wait(PAN_MS - 1)
    expect(at()).toBe('/')
    expect(line()).toBeNull() // the pan is not a wait
    await wait(1)
    expect(at()).toBe('/loner')
    await wait(1000)
    expect(line()).toBeNull()
  })

  it('shows the line once the code has kept the user waiting for 150 ms', async () => {
    openHome()
    await tap('/loner')
    await wait(PAN_MS + 149)
    expect(line()).toBeNull()
    await wait(1)
    expect(line()).toBeInTheDocument()

    await arrive('/loner')
    expect(at()).toBe('/loner')
    expect(line()).toBeNull()
  })

  it('opens only the first card tapped, during the pan and during the wait', async () => {
    openHome()
    await tap('/loner')
    await tap('/loner')
    await tap('/huskalendern')
    await wait(PAN_MS)
    await tap('/loner')
    await tap('/huskalendern')
    await wait(PAN_MS)
    expect(requests.map((r) => r.path)).toEqual(['/loner'])

    await arrive('/loner')
    await wait(PAN_MS)
    expect(went()).toEqual(['go /loner'])
    expect(at()).toBe('/loner')
    expect(openedNotes()).toEqual(['/loner'])
  })

  it('ignores a tap while the page is changing', async () => {
    // The browser first takes its picture of the home page, still in place.
    let takePicture = () => {}
    document.startViewTransition = ((update: () => Promise<void>) => ({
      finished: new Promise<void>((resolve) => { takePicture = () => { void update().then(resolve) } }),
      skipTransition: () => {},
    })) as unknown as typeof document.startViewTransition
    try {
      withoutPan('(max-width: 600px)')
      here.add('/loner')
      openHome()
      await tap('/loner')
      expect(at()).toBe('/loner')
      expect(isWaitingForCode()).toBe(false) // or the new page's picture could have the line in it
      await tap('/loner')
      await tap('/huskalendern')
      await act(async () => takePicture())
      expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
      expect(went()).toEqual(['go /loner'])
      expect(openedNotes()).toEqual(['/loner'])
    } finally {
      delete (document as Partial<Document>).startViewTransition
    }
  })

  it('leaves a tap for a new tab to the browser, also while opening', async () => {
    openHome()
    await tap('/loner')
    expect(fireEvent.click(card('/huskalendern'))).toBe(false) // ignored, so the link must not work either
    document.addEventListener('click', (e) => { e.stopPropagation() }, { once: true }) // jsdom can't open tabs
    expect(fireEvent.click(card('/huskalendern'), { metaKey: true })).toBe(true)
  })

  describe('when the user goes somewhere else instead', () => {
    // Before and after the pan is done.
    it.each([PAN_MS / 2, PAN_MS + 500])('stays there, after %i ms (bank callback to a slow page)', async (ms) => {
      openHome()
      await tap('/loner')
      await wait(ms)
      await addressChangesTo('#/manadsavslut')
      expect(shifted).toBe(false)

      here.add('/loner')
      requests.find((r) => r.path === '/loner')?.arrive()
      await wait(PAN_MS + 5000)
      expect(at()).toBe('/')
      expect(line()).toBeInTheDocument() // the other page is still on its way

      await arrive('/manadsavslut')
      await wait(5000)
      expect(at()).toBe('/manadsavslut')
      expect(went()).toEqual(['go /manadsavslut'])
      expect(markVtTransition).not.toHaveBeenCalled()
      expect(line()).toBeNull()
    })

    it('keeps the line in place when the other page is slow too', async () => {
      openHome()
      await tap('/loner')
      await wait(PAN_MS + 150)
      const before = line()
      expect(before).toBeInTheDocument()
      await addressChangesTo('#/manadsavslut')
      expect(line()).toBe(before)
    })

    it('stays there when that page opens at once', async () => {
      openHome()
      await tap('/loner')
      await wait(PAN_MS + 500)
      here.add('/manadsavslut')
      await addressChangesTo('#/manadsavslut')
      expect(line()).toBeNull()
      await arrive('/loner')
      await wait(5000)
      expect(at()).toBe('/manadsavslut')
      expect(events).toEqual(['go /manadsavslut', 'arrived /loner'])
    })

    it.each([
      { ms: PAN_MS / 2, asked: [] },
      { ms: PAN_MS + 500, asked: ['/loner'] },
    ])('gives the home page back when that is where the link goes, after $ms ms', async ({ ms, asked }) => {
      openHome()
      await tap('/loner')
      await wait(ms)
      expect(shifted).toBe(true)
      await addressChangesTo('#/')
      expect(shifted).toBe(false)
      expect(line()).toBeNull()
      await wait(5000)
      expect(line()).toBeNull()
      expect(requests.map((r) => r.path)).toEqual(asked)
      expect(openedNotes()).toEqual(asked)
      requests[0]?.arrive()
      await wait(5000)
      expect(went()).toEqual([])

      here.add('/loner')
      await tap('/loner')
      await wait(PAN_MS)
      expect(at()).toBe('/loner')
    })

    it.each([PAN_MS / 2, PAN_MS + 100])('does nothing more once the app is gone, after %i ms', async (ms) => {
      const { unmount } = openHome()
      await tap('/loner')
      await wait(ms)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
      requests[0]?.arrive()
      await wait(5000)
      expect(at()).toBe('/')
      expect(markVtTransition).not.toHaveBeenCalled()
    })

    it.each([PAN_MS / 2, PAN_MS + 500])('is usable when the browser shows it again from memory, after %i ms', async (ms) => {
      openHome()
      await tap('/loner')
      await wait(ms)
      const show = (persisted: boolean) => act(async () => {
        window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
      })
      await show(false) // the first show of a page that is still loading
      expect(shifted).toBe(true)
      await show(true)
      expect(shifted).toBe(false)
      expect(line()).toBeNull()

      here.add('/huskalendern')
      await tap('/huskalendern')
      await wait(PAN_MS)
      expect(went()).toEqual(['go /huskalendern'])
    })
  })

  describe('when the code cannot be loaded', () => {
    it('goes there once, and the router shows the error page', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {}) // React reports the caught error
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
      openHome()
      await tap('/loner')
      await wait(PAN_MS + 500)
      await fail('/loner')
      expect(went()).toEqual(['go /loner'])
      expect(markVtTransition).toHaveBeenCalledOnce()
      expect(openedNotes()).toEqual(['/loner'])

      requests.shift()
      await fail('/loner') // the router's own attempt
      await wait(5000)
      expect(screen.getByRole('heading', { name: 'Fel' })).toBeInTheDocument()
      expect(went()).toEqual(['go /loner'])
      expect(line()).toBeNull()
      expect(reloadApp).not.toHaveBeenCalled()
    })

    it('is usable while the router tries again, with one line for both', async () => {
      openHome()
      await tap('/loner')
      await wait(PAN_MS + 150)
      const before = line()
      expect(before).toBeInTheDocument()
      await fail('/loner')
      expect(line()).toBe(before)
      expect(shifted).toBe(false)

      requests.shift()
      await fail('/loner') // now the app reloads; until it does, nothing is stuck
      expect(reloadApp).toHaveBeenCalledOnce()
      expect(line()).toBe(before)

      here.add('/huskalendern')
      await tap('/huskalendern')
      await wait(PAN_MS)
      expect(at()).toBe('/huskalendern')
      expect(line()).toBeNull()
    })

    it('opens the tool on the next tap if the reload never happens', async () => {
      openHome()
      await tap('/loner')
      await wait(PAN_MS)
      await fail('/loner')
      requests.shift()
      await fail('/loner')
      expect(reloadApp).toHaveBeenCalledOnce() // stopped by the user, say

      here.add('/loner')
      await tap('/loner')
      await wait(PAN_MS)
      expect(at()).toBe('/loner')
      expect(line()).toBeNull()
    })

    it('is not left locked and shifted if the router never gets there', async () => {
      const real = await vi.importActual<typeof import('../lib/viewTransition')>('../lib/viewTransition')
      vi.mocked(markVtTransition).mockImplementation(real.markVtTransition)
      openHome()
      vi.mocked(pages['/loner']).mockResolvedValueOnce({ default: () => null }) // the router's own request hangs
      await tap('/loner')
      await wait(PAN_MS)
      expect(at()).toBe('/')
      expect(shifted).toBe(true)
      await wait(2500) // as long as the transition's mark lasts
      expect(shifted).toBe(false)

      here.add('/huskalendern')
      await tap('/huskalendern')
      await wait(PAN_MS)
      expect(at()).toBe('/huskalendern')
    })

    it('opens the tool if the second attempt works', async () => {
      openHome()
      await tap('/loner')
      await wait(PAN_MS)
      await fail('/loner')
      requests.shift()
      await arrive('/loner')
      expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
      expect(went()).toEqual(['go /loner'])
      expect(reloadApp).not.toHaveBeenCalled()
    })
  })
})
