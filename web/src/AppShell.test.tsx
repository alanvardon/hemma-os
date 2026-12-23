// @vitest-environment jsdom
// Plan 205 — the app's own router and login gate, with every tool's download
// replaced: what a direct link shows while its page loads, where a failed load
// ends up, and when the background download may start.
import type { ComponentType } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { createHashRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lang } from './lib/i18n/lang'

const auth = vi.hoisted(() => ({
  session: { user: { id: 'user-1' } } as unknown,
  claim: () => Promise.resolve('household-1') as Promise<string>,
  reload: vi.fn(),
  prefetch: vi.fn(),
  stopPrefetch: vi.fn(),
}))
const routers = vi.hoisted(() => [] as Array<ReturnType<typeof createHashRouter>>)

// The app's real router, kept so a test can steer it and stop it afterwards.
vi.mock('react-router-dom', async (original) => {
  const actual = await original<typeof import('react-router-dom')>()
  return {
    ...actual,
    createHashRouter: (...args: Parameters<typeof createHashRouter>) => {
      const router = actual.createHashRouter(...args)
      routers.push(router)
      return router
    },
  }
})
vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}))
vi.mock('./lib/devAuth', () => ({ maybeDevSignIn: async () => {} }))
vi.mock('./lib/household', () => ({ claimHousehold: () => auth.claim(), signOut: vi.fn() }))
vi.mock('./lib/version', async (original) => ({
  ...(await original<typeof import('./lib/version')>()),
  reloadApp: auth.reload,
}))
vi.mock('./routes/Home', () => ({ default: () => <h1>Hem</h1> }))
// The real mapping and the real lazyPage; only the background download is
// watched instead of run (route-pages.test.ts covers it).
vi.mock('./lib/route-pages', async (original) => ({
  ...(await original<typeof import('./lib/route-pages')>()),
  prefetchPages: () => {
    auth.prefetch()
    return auth.stopPrefetch
  },
}))

type Loaded = { default: ComponentType }

/** Opens the app at an address, like a link from outside. The router is made
 *  when AppShell is first imported, so every test needs its own copy. */
async function openApp(hash: string, load: (path: string) => Promise<Loaded>, lang: Lang = 'sv') {
  vi.resetModules()
  window.history.replaceState(null, '', `/${hash}`)
  const { pages } = await import('./lib/route-pages')
  const paths = Object.keys(pages)
  for (const path of paths) vi.spyOn(pages, path).mockImplementation(() => load(path))
  const { default: AppShell } = await import('./AppShell')
  const { LanguageProvider } = await import('./components/LanguageProvider')
  render(<LanguageProvider initial={lang}><AppShell /></LanguageProvider>)
  await act(async () => {}) // the session and the household
  const router = routers.at(-1)!
  return {
    paths,
    go: (to: string | number) => act(async () => { await router.navigate(to as string) }),
    /** Starts going somewhere without waiting for its code. */
    startGoing: (to: string) => act(async () => { void router.navigate(to) }),
  }
}

const pageFor = (path: string): Loaded => ({ default: () => <h1>{`Sidan ${path}`}</h1> })
const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  auth.session = { user: { id: 'user-1' } }
  auth.claim = () => Promise.resolve('household-1')
  auth.reload.mockClear()
  auth.prefetch.mockClear()
  auth.stopPrefetch.mockClear()
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('scrollTo', () => {})
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  for (const router of routers.splice(0)) router.dispose()
  // React Router reports a missing HydrateFallback, a clashing property and a
  // route without a page through console.warn.
  expect(warn).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('opening a tool by a direct link', () => {
  it.each([['sv', 'Öppnar…'], ['en', 'Opening…']] as const)('shows that it is opening until the page is there (%s)', async (lang, text) => {
    let arrive = (_page: Loaded) => {}
    await openApp('#/konsultkalkyl', () => new Promise((resolve) => { arrive = resolve }), lang)

    expect(await screen.findByText(text)).toHaveAttribute('role', 'status')

    await act(async () => arrive(pageFor('/konsultkalkyl')))
    expect(await screen.findByRole('heading', { name: 'Sidan /konsultkalkyl' })).toBeInTheDocument()
    expect(screen.queryByText(text)).not.toBeInTheDocument()
  })

  it('shows the error page when the page cannot be loaded offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    await openApp('#/konsultkalkyl', gone)
    expect(await screen.findByRole('heading', { name: 'Du är offline' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
    expect(auth.reload).not.toHaveBeenCalled()
  })

  it('reloads once after a deploy, then shows the error page', async () => {
    await openApp('#/konsultkalkyl', gone)
    // The reload is under way: keep saying "opening", not "something went wrong".
    expect(await screen.findByText('Öppnar…')).toBeInTheDocument()
    expect(auth.reload).toHaveBeenCalledOnce()
    cleanup()

    // The page that comes back after the reload, with the file still missing.
    await openApp('#/konsultkalkyl', gone)
    expect(await screen.findByRole('heading', { name: 'Något gick fel' })).toBeInTheDocument()
    expect(auth.reload).toHaveBeenCalledOnce()
  })
})

describe('opening a tool from inside the app', () => {
  it('keeps the current page until the next one is ready', async () => {
    let arrive = (_page: Loaded) => {}
    const load = vi.fn(() => new Promise<Loaded>((resolve) => { arrive = resolve }))
    const { startGoing } = await openApp('#/', load)

    await startGoing('/loner')
    expect(load).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: 'Hem' })).toBeInTheDocument()
    expect(screen.queryByText('Öppnar…')).not.toBeInTheDocument()

    await act(async () => arrive(pageFor('/loner')))
    expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
  })

  it('stays where it is while the one reload is under way', async () => {
    const { startGoing } = await openApp('#/', gone)
    await startGoing('/loner')
    expect(auth.reload).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: 'Hem' })).toBeInTheDocument()
  })

  it('can leave the error page, and shows it again if the tool is still missing', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    const { go } = await openApp('#/', gone)
    for (let attempt = 0; attempt < 2; attempt++) {
      await go('/loner')
      expect(screen.getByRole('heading', { name: 'Du är offline' })).toBeInTheDocument()
      await go('/')
      expect(screen.getByRole('heading', { name: 'Hem' })).toBeInTheDocument()
    }
  })
})

describe('the routes', () => {
  it('opens every page in the list at its own address', async () => {
    const { paths, go } = await openApp('#/', async (path) => pageFor(path))
    for (const path of paths) {
      await go(path.replace(/:id\??/, 'abc'))
      expect(screen.getByRole('heading', { name: `Sidan ${path}` })).toBeInTheDocument()
    }
  })

  it('opens a tool whose address has an optional part left out', async () => {
    await openApp('#/cv', async (path) => pageFor(path))
    expect(await screen.findByRole('heading', { name: 'Sidan /cv/:id?' })).toBeInTheDocument()
  })

  it('still redirects the old Vindsplanen address and unknown ones', async () => {
    const { go } = await openApp('#/vindsplanen', async (path) => pageFor(path))
    expect(await screen.findByRole('heading', { name: 'Sidan /husplanen' })).toBeInTheDocument()
    await go('/no-such-tool')
    expect(await screen.findByRole('heading', { name: 'Hem' })).toBeInTheDocument()
  })

  it('needs no page of its own for the home page', async () => {
    const load = vi.fn(async (path: string) => pageFor(path))
    await openApp('#/', load)
    expect(await screen.findByRole('heading', { name: 'Hem' })).toBeInTheDocument()
    expect(load).not.toHaveBeenCalled()
  })
})

describe('the background download', () => {
  it('starts once the user is signed in with a household, and stops with the app', async () => {
    let claimed = (_id: string) => {}
    auth.claim = () => new Promise((resolve) => { claimed = resolve })
    await openApp('#/', async (path) => pageFor(path))
    expect(auth.prefetch).not.toHaveBeenCalled() // signed in, no household yet

    await act(async () => claimed('household-1'))
    await screen.findByRole('heading', { name: 'Hem' })
    expect(auth.prefetch).toHaveBeenCalledOnce()
    expect(auth.stopPrefetch).not.toHaveBeenCalled()

    cleanup()
    expect(auth.stopPrefetch).toHaveBeenCalledOnce()
  })

  it('does not start on the sign-in screen', async () => {
    auth.session = null
    await openApp('#/', async (path) => pageFor(path))
    expect(await screen.findByRole('heading', { name: 'Logga in' })).toBeInTheDocument()
    expect(auth.prefetch).not.toHaveBeenCalled()
  })

  it('does not start when the household cannot be opened', async () => {
    auth.claim = () => Promise.reject(new TypeError('Failed to fetch'))
    await openApp('#/', async (path) => pageFor(path))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Hushållet kunde inte öppnas' })).toBeInTheDocument())
    expect(auth.prefetch).not.toHaveBeenCalled()
  })
})
