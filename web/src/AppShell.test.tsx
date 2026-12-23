// @vitest-environment jsdom
// Plan 205 — the app's own router and login gate, with every tool's download
// replaced: what a direct link shows while its page loads, where a failed load
// ends up, and when the background download may start.
import { useEffect, type ComponentType } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { useNavigate, useParams, type createHashRouter } from 'react-router-dom'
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
// The real mapping and the real pageRoute; only the background download is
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
    router,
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
  vi.useRealTimers()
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

  it('shows no line on top of that text, however long it takes', async () => {
    vi.useFakeTimers()
    await openApp('#/konsultkalkyl', () => new Promise(() => {}))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(screen.getByText('Öppnar…')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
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

  it('shows the line while a page is slow, and takes it away when it is there', async () => {
    vi.useFakeTimers()
    let arrive = (_page: Loaded) => {}
    const { startGoing } = await openApp('#/', () => new Promise((resolve) => { arrive = resolve }))
    await startGoing('/loner')
    await act(() => vi.advanceTimersByTimeAsync(149))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('progressbar', { name: 'Öppnar…' })).toBeInTheDocument()

    await act(async () => arrive(pageFor('/loner')))
    expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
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

describe('opening a tool again after it failed', () => {
  it('opens it once the connection is back', async () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    let here = false
    const { go } = await openApp('#/', async (path) => (here ? pageFor(path) : gone()))
    await go('/loner')
    expect(screen.getByRole('heading', { name: 'Du är offline' })).toBeInTheDocument()
    await go(-1) // the browser's back button: nothing is reloaded
    expect(screen.getByRole('heading', { name: 'Hem' })).toBeInTheDocument()

    online.mockReturnValue(true)
    here = true
    await go('/loner')
    expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
    expect(auth.reload).not.toHaveBeenCalled()
  })

  it.each([
    { file: 'back', here: true, heading: 'Sidan /loner' },
    { file: 'still missing', here: false, heading: 'Något gick fel' },
  ])('ends the wait when the reload never happened (file $file)', async ({ here, heading }) => {
    vi.useFakeTimers()
    let found = false
    const { startGoing } = await openApp('#/', async (path) => (found ? pageFor(path) : gone()))
    await startGoing('/loner')
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(auth.reload).toHaveBeenCalledOnce() // but the user stops it, say
    expect(screen.getByRole('progressbar')).toBeInTheDocument()

    found = here
    await startGoing('/loner')
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(auth.reload).toHaveBeenCalledOnce()
  })
})

describe('a tool whose code is already here', () => {
  it('opens at once, with no line, and is not asked for again', async () => {
    vi.useFakeTimers()
    const load = vi.fn(async (path: string) => pageFor(path))
    const { go } = await openApp('#/', load)
    for (let visit = 0; visit < 2; visit++) {
      await go('/loner') // no time passes
      expect(screen.getByRole('heading', { name: 'Sidan /loner' })).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(1000))
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      await go('/')
    }
    expect(load).toHaveBeenCalledOnce()
  })

  it('still opens with the page transition, from the old page to the new one', async () => {
    const seen: string[] = []
    const heading = () => screen.getByRole('heading').textContent!
    document.startViewTransition = ((update: () => Promise<void>) => {
      const finished = (async () => {
        seen.push(heading())
        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
        await update()
        seen.push(heading())
      })()
      return { finished, skipTransition: () => {} }
    }) as unknown as typeof document.startViewTransition
    try {
      const { router, go } = await openApp('#/', async (path) => pageFor(path))
      await go('/loner')
      await go('/')
      await act(async () => { await router.navigate('/loner', { viewTransition: true }) })
      expect(seen).toEqual(['Hem', 'Sidan /loner'])
    } finally {
      delete (document as Partial<Document>).startViewTransition
    }
  })

  // The calculator is saved from /new to its own address, and a scenario is
  // duplicated from one address to the next, without starting over.
  it.each([
    ['/bostadskalkyl/a', '/bostadskalkyl/b'],
    ['/bostadskalkyl/new', '/bostadskalkyl/a'],
    ['/cv', '/cv/1'],
    ['/cv/1', '/cv/2'],
  ])('stays mounted when only its address changes (%s to %s)', async (from, to) => {
    const mounted = vi.fn()
    const left = vi.fn()
    function Page() {
      useEffect(() => { mounted(); return left }, [])
      return <h1>{`Sidan ${useParams().id}`}</h1>
    }
    const { router, go } = await openApp('#/', async () => ({ default: Page }))
    await go(from)
    await go(to)
    expect(screen.getByRole('heading', { name: `Sidan ${to.split('/')[2]}` })).toBeInTheDocument()
    await go(to)
    await act(() => router.revalidate())
    expect(mounted).toHaveBeenCalledOnce()
    expect(left).not.toHaveBeenCalled()

    await go('/')
    expect(left).toHaveBeenCalledOnce()
  })

  it('can send the user on from an effect, without a stop in the history', async () => {
    const Missing = () => {
      const navigate = useNavigate()
      useEffect(() => { void navigate('/bostadskalkyl', { replace: true }) }, [navigate])
      return <h1>Finns inte</h1>
    }
    const { go } = await openApp('#/', async (path) => (path === '/bostadskalkyl/:id' ? { default: Missing } : pageFor(path)))
    for (let visit = 0; visit < 2; visit++) {
      await go('/bostadskalkyl/borta')
      expect(screen.getByRole('heading', { name: 'Sidan /bostadskalkyl' })).toBeInTheDocument()
      await go(-1)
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
