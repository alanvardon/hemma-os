// @vitest-environment jsdom
// Plan 205 — the line at the top while a page is on its way: when it shows, when
// it goes, and that the two waits it covers look like one.
import { act, render, screen } from '@testing-library/react'
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lang } from '../lib/i18n/lang'
import { setWaitingForCode } from '../lib/route-pages'
import { LanguageProvider } from './LanguageProvider'
import RouteProgress from './RouteProgress'

const line = () => screen.queryByRole('progressbar')
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const opening = (value: boolean) => act(async () => { setWaitingForCode(value) })

/** A page with a link to a tool whose code arrives when the test says so. */
function renderApp(lang: Lang = 'sv') {
  let arrive = () => {}
  let fail = () => {}
  const router = createMemoryRouter([{
    element: <><RouteProgress /><Outlet /></>,
    errorElement: <h1>Fel</h1>,
    children: [
      { path: '/', element: <Link to="/verktyg">Öppna</Link> },
      {
        path: '/verktyg',
        element: <h1>Verktyg</h1>,
        loader: () => new Promise<null>((resolve, reject) => {
          arrive = () => resolve(null)
          fail = () => reject(new TypeError('Failed to fetch'))
        }),
      },
    ],
  }])
  const view = render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
  return {
    ...view,
    router,
    follow: () => act(async () => screen.getByRole('link', { name: 'Öppna' }).click()),
    arrive: () => act(async () => arrive()),
    fail: () => act(async () => fail()),
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  setWaitingForCode(false)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('an ordinary link to a page whose code is slow', () => {
  it('shows the line after 150 ms, until the page is there', async () => {
    const app = renderApp()
    await app.follow()
    await wait(149)
    expect(line()).toBeNull()
    await wait(1)
    expect(line()).toBeInTheDocument()

    await app.arrive()
    expect(screen.getByRole('heading', { name: 'Verktyg' })).toBeInTheDocument()
    expect(line()).toBeNull()
  })

  it('shows nothing when the page comes sooner', async () => {
    const app = renderApp()
    await app.follow()
    await wait(149)
    await app.arrive()
    await wait(1000)
    expect(line()).toBeNull()
  })

  it('goes when the page cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}) // React reports the caught error
    const app = renderApp()
    await app.follow()
    await wait(500)
    expect(line()).toBeInTheDocument()
    await app.fail()
    expect(screen.getByRole('heading', { name: 'Fel' })).toBeInTheDocument()
    expect(line()).toBeNull()
  })
})

describe('a card being opened, before the router knows', () => {
  it('shows the line after 150 ms, until the wait ends', async () => {
    renderApp()
    await opening(true)
    await wait(149)
    expect(line()).toBeNull()
    await wait(1)
    expect(line()).toBeInTheDocument()
    await opening(false)
    expect(line()).toBeNull()
  })

  it('counts every wait from its own start', async () => {
    renderApp()
    await opening(true)
    await wait(100)
    await opening(false)
    await opening(true)
    await wait(149)
    expect(line()).toBeNull()
    await wait(1)
    expect(line()).toBeInTheDocument()
  })
})

describe('when the router takes over from the card', () => {
  it('keeps the same line, without taking it away in between', async () => {
    const app = renderApp()
    await opening(true)
    await wait(150)
    const before = line()
    expect(before).toBeInTheDocument()

    let removed = 0
    const observer = new MutationObserver((records) => {
      for (const record of records) removed += record.removedNodes.length
    })
    observer.observe(app.container, { childList: true, subtree: true })
    await act(async () => {
      void app.router.navigate('/verktyg')
      setWaitingForCode(false)
    })
    observer.disconnect()
    expect(removed).toBe(0)
    expect(line()).toBe(before)

    await app.arrive()
    expect(line()).toBeNull()
  })

  it('counts them as one wait', async () => {
    const app = renderApp()
    await opening(true)
    await wait(100)
    await act(async () => {
      void app.router.navigate('/verktyg')
      setWaitingForCode(false)
    })
    await wait(49)
    expect(line()).toBeNull()
    await wait(1)
    expect(line()).toBeInTheDocument()
  })
})

describe('for a screen reader', () => {
  it.each([['sv', 'Öppnar…'], ['en', 'Opening…']] as const)('has a name and no made-up value (%s)', async (lang, name) => {
    renderApp(lang)
    await opening(true)
    await wait(150)
    expect(screen.getByRole('progressbar', { name })).not.toHaveAttribute('aria-valuenow')
  })
})

it.each([100, 200])('leaves no timer behind when it goes away after %i ms', async (ms) => {
  const app = renderApp()
  await opening(true)
  await wait(ms)
  app.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
