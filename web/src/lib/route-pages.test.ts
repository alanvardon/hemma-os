// @vitest-environment jsdom
// Plan 205 — loading a tool's code when it is opened: the one reload after a
// deploy, the path → page mapping, and the background download.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { LAST_OPENED_PREFIX } from './hub-stats'
import { reloadApp } from './version'

vi.mock('./version', async (original) => ({
  ...(await original<typeof import('./version')>()),
  reloadApp: vi.fn(),
}))

const MARKER = 'hemma:reloaded-for-new-version'
const Page = () => null
const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))

/** A fresh module per test: which pages were fetched is kept per page load. */
async function loadModule() {
  vi.resetModules()
  const mod = await import('./route-pages')
  const paths = Object.keys(mod.pages)
  // No test may fetch a real tool; each one says what its loads answer.
  const loads = Object.fromEntries(paths.map((path) => [
    path, vi.spyOn(mod.pages, path).mockImplementation(async () => ({ default: Page })),
  ])) as Record<string, Mock<(typeof mod.pages)[string]>>
  const started = () => paths.filter((path) => loads[path].mock.calls.length > 0)
  return { ...mod, paths, loads, started }
}

function setOnline(value: boolean) {
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(value)
}

/** 'rejected', 'resolved' or 'pending' once everything already queued has run. */
async function settled(promise: Promise<unknown>): Promise<string> {
  let state = 'pending'
  promise.then(() => { state = 'resolved' }, () => { state = 'rejected' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  return state
}

beforeEach(() => {
  vi.mocked(reloadApp).mockClear()
  sessionStorage.clear()
  localStorage.clear()
  setOnline(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pageRoute', () => {
  it('hands the page to the router', async () => {
    const { pageRoute } = await loadModule()
    expect(await pageRoute(async () => ({ default: Page })).loader()).toBe(Page)
    expect(reloadApp).not.toHaveBeenCalled()
  })

  it('asks for the code once, but again after a failure', async () => {
    setOnline(false)
    const { pageRoute } = await loadModule()
    const load = vi.fn(gone as () => Promise<{ default: typeof Page }>)
    const { loader } = pageRoute(load)
    await expect(loader()).rejects.toThrow('Failed to fetch')
    load.mockResolvedValue({ default: Page })
    expect(await loader()).toBe(Page)
    expect(await loader()).toBe(Page)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('reloads once when a file is gone, and throws the second time', async () => {
    const { pageRoute } = await loadModule()

    // First failure: the reload is under way, so the router is kept waiting
    // instead of flashing the error page.
    expect(await settled(pageRoute(gone).loader())).toBe('pending')
    expect(reloadApp).toHaveBeenCalledOnce()

    // The new version still can't load it: the error page, not another reload.
    await expect(pageRoute(gone).loader()).rejects.toThrow('Failed to fetch')
    expect(reloadApp).toHaveBeenCalledOnce()
  })

  it('throws without reloading when offline', async () => {
    setOnline(false)
    const { pageRoute } = await loadModule()
    await expect(pageRoute(gone).loader()).rejects.toThrow('Failed to fetch')
    expect(reloadApp).not.toHaveBeenCalled()
    // The one reload is still available for when the connection is back.
    expect(sessionStorage.getItem(MARKER)).toBeNull()
  })

  it('does not reload when the user has gone somewhere else in the meantime', async () => {
    const { pageRoute } = await loadModule()
    const controller = new AbortController()
    let fail = (_error: Error) => {}
    const slow = () => new Promise<never>((_resolve, reject) => { fail = reject })
    const opened = pageRoute(slow).loader({ request: new Request('http://localhost/', { signal: controller.signal }) })
    controller.abort()
    fail(new Error('Failed to fetch'))
    await expect(opened).rejects.toThrow('Failed to fetch')
    expect(reloadApp).not.toHaveBeenCalled()

    // The one reload is still there for when the page is really opened.
    expect(await settled(pageRoute(gone).loader())).toBe('pending')
    expect(reloadApp).toHaveBeenCalledTimes(1)
  })

  it('may reload again for the next deploy once a page has loaded', async () => {
    const { pageRoute } = await loadModule()
    void pageRoute(gone).loader()
    await vi.waitFor(() => expect(reloadApp).toHaveBeenCalledTimes(1))

    await pageRoute(async () => ({ default: Page })).loader()
    expect(sessionStorage.getItem(MARKER)).toBeNull()

    void pageRoute(gone).loader()
    await vi.waitFor(() => expect(reloadApp).toHaveBeenCalledTimes(2))
  })

  it.each(['getItem', 'setItem'] as const)('throws instead of reloading when sessionStorage.%s is blocked', async (method) => {
    const { pageRoute } = await loadModule()
    vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    // The load's own error, not the storage one.
    await expect(pageRoute(gone).loader()).rejects.toThrow('Failed to fetch')
    await expect(pageRoute(gone).loader()).rejects.toThrow('Failed to fetch')
    expect(reloadApp).not.toHaveBeenCalled()
  })

  it('still opens the page when the marker cannot be cleared', async () => {
    const { pageRoute } = await loadModule()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    expect(await pageRoute(async () => ({ default: Page })).loader()).toBe(Page)
    expect(reloadApp).not.toHaveBeenCalled()
  })

  it('works when sessionStorage itself cannot be reached', async () => {
    const { pageRoute } = await loadModule()
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    expect(await pageRoute(async () => ({ default: Page })).loader()).toBe(Page)
    await expect(pageRoute(gone).loader()).rejects.toThrow('Failed to fetch')
    expect(reloadApp).not.toHaveBeenCalled()
  })
})

describe('loadPageFor', () => {
  it.each([
    ['/bostadskalkyl', '/bostadskalkyl'],
    ['/bostadskalkyl/new', '/bostadskalkyl/new'],
    ['/bostadskalkyl/2f1c7a', '/bostadskalkyl/:id'],
    ['/husplanen', '/husplanen'],
    ['/cv', '/cv/:id?'],
    ['/cv/2f1c7a', '/cv/:id?'],
  ])('%s loads the page behind %s and no other', async (path, route) => {
    const { loadPageFor, started } = await loadModule()
    await loadPageFor(path)
    expect(started()).toEqual([route])
  })

  // '/lon/…' and '/overforing/…' are the public pages, outside this router.
  it.each(['/', '/vindsplanen', '/lon/abc', '/overforing/abc', '/no-such-tool'])('%s has no page of its own and loads nothing', async (path) => {
    const { loadPageFor, started } = await loadModule()
    await expect(loadPageFor(path)).resolves.toBeUndefined()
    expect(started()).toEqual([])
  })

  it('passes a failure on without reloading or using up the one reload', async () => {
    const { loadPageFor, loads } = await loadModule()
    loads['/loner'].mockImplementation(gone)
    await expect(loadPageFor('/loner')).rejects.toThrow('Failed to fetch')
    expect(reloadApp).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(MARKER)).toBeNull()
  })
})

describe('prefetchPages', () => {
  // jsdom has no requestIdleCallback, which is Safari's situation.
  const IDLE_FALLBACK_MS = 2000
  const nextIdle = () => vi.advanceTimersByTimeAsync(IDLE_FALLBACK_MS)

  function opened(path: string, at: number) {
    localStorage.setItem(LAST_OPENED_PREFIX + path, String(at))
  }

  /** Loads that stay open until the test finishes them, in the order they began. */
  function holdLoads(m: Awaited<ReturnType<typeof loadModule>>) {
    const begun: string[] = []
    const open: Array<{ resolve: () => void; reject: () => void }> = []
    for (const path of m.paths) {
      m.loads[path].mockImplementation(() => new Promise((resolve, reject) => {
        begun.push(path)
        open.push({ resolve: () => resolve({ default: Page }), reject: () => reject(new TypeError('Failed to fetch')) })
      }))
    }
    return { begun, finish: () => open.shift()!.resolve(), fail: () => open.shift()!.reject() }
  }

  beforeEach(() => { vi.useFakeTimers() })

  it('fetches one page at a time, the most recently used tool first', async () => {
    opened('/loner', 200)
    opened('/cv', 300)
    opened('/bostadskalkyl', 100)
    const m = await loadModule()
    const { begun, finish } = holdLoads(m)

    m.prefetchPages()
    await vi.advanceTimersByTimeAsync(IDLE_FALLBACK_MS - 1)
    expect(begun).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(begun).toEqual(['/cv/:id?'])

    // Nothing more until that one is done, however long it takes.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(begun).toHaveLength(1)

    finish()
    await nextIdle()
    expect(begun).toEqual(['/cv/:id?', '/loner'])
    finish()
    await nextIdle()
    finish()
    await nextIdle()
    // The scenario list and the calculator are both "Bostadskalkyl" on the home page.
    expect(begun).toEqual(['/cv/:id?', '/loner', '/bostadskalkyl', '/bostadskalkyl/new'])
  })

  it('fetches every page, each only once per page load', async () => {
    const m = await loadModule()
    m.prefetchPages()
    await vi.runAllTimersAsync()
    expect(m.started()).toEqual(m.paths)

    m.prefetchPages()
    await vi.runAllTimersAsync()
    for (const path of m.paths) expect(m.loads[path], path).toHaveBeenCalledOnce()
  })

  it('schedules nothing more after it is stopped, while waiting or while fetching', async () => {
    const m = await loadModule()
    const { begun, finish } = holdLoads(m)

    m.prefetchPages()()
    await vi.runAllTimersAsync()
    expect(begun).toEqual([])

    const stop = m.prefetchPages()
    await nextIdle()
    expect(begun).toHaveLength(1)
    stop()
    finish()
    await vi.runAllTimersAsync()
    expect(begun).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('carries on where it stopped, still one at a time', async () => {
    const m = await loadModule()
    const { begun, finish } = holdLoads(m)
    const stop = m.prefetchPages()
    await nextIdle()
    stop()

    m.prefetchPages()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(begun).toHaveLength(1) // the first download is still running

    finish()
    await nextIdle()
    expect(begun).toEqual(m.paths.slice(0, 2))
  })

  it.each([null, '1'])('ignores failures and never touches the reload marker (%s)', async (marker) => {
    if (marker) sessionStorage.setItem(MARKER, marker)
    const m = await loadModule()
    for (const path of m.paths.slice(0, 3)) m.loads[path].mockImplementation(gone)

    m.prefetchPages()
    await vi.runAllTimersAsync()

    expect(m.started()).toEqual(m.paths)
    expect(reloadApp).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(MARKER)).toBe(marker)
  })

  it('downloads nothing in the background when the device saves data', async () => {
    vi.stubGlobal('navigator', Object.create(window.navigator, { connection: { value: { saveData: true } } }))
    const m = await loadModule()
    m.prefetchPages()
    await vi.runAllTimersAsync()
    expect(m.started()).toEqual([])
  })

  it('waits for the browser to be idle where it can tell', async () => {
    const idle: Array<() => void> = []
    const cancel = vi.fn()
    vi.stubGlobal('requestIdleCallback', (fn: () => void) => idle.push(fn))
    vi.stubGlobal('cancelIdleCallback', cancel)
    const m = await loadModule()

    const stop = m.prefetchPages()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(m.started()).toEqual([])

    idle.shift()!()
    await vi.advanceTimersByTimeAsync(0)
    expect(m.started()).toEqual([m.paths[0]])

    expect(idle).toHaveLength(1) // the next one waits its turn
    stop()
    expect(cancel).toHaveBeenCalledOnce()
  })
})
