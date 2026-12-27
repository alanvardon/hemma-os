// route-pages.ts — which code belongs to which address, and when it is fetched
// (plan 205). Each tool is its own file, downloaded when it is opened or in the
// background after sign-in, so the home page doesn't wait for the tools' code.
import { createElement, type ComponentType } from 'react'
import { matchRoutes, useLoaderData, type LoaderFunctionArgs } from 'react-router-dom'
import { orderTools, readLastOpened } from './hub-stats'
import { reloadApp } from './version'

type Load = () => Promise<{ default: ComponentType }>

/** Every page with its own file, by route path. The one list behind the router,
 *  `loadPageFor` and `prefetchPages`: add a tool here and all three know it.
 *  Home is not in it, because it is always needed. */
export const pages: Record<string, Load> = {
  '/bostadskalkyl': () => import('../routes/ScenariosDashboard'),
  '/bostadskalkyl/new': () => import('../routes/Bostadskalkyl'),
  '/bostadskalkyl/:id': () => import('../routes/Bostadskalkyl'),
  '/bolanekoll': () => import('../routes/Bolanekoll'),
  '/manadsavslut': () => import('../routes/Manadsavslut'),
  '/hushallsbudget': () => import('../routes/Hushallsbudget'),
  '/loner': () => import('../routes/Loner'),
  '/konsultkalkyl': () => import('../routes/Konsultkalkyl'),
  '/huskalendern': () => import('../routes/Huskalendern'),
  '/husplanen': () => import('../routes/Husplanen'),
  '/cv/:id?': () => import('../routes/CvEditor'),
  '/lonevaxling': () => import('../routes/Lonevaxling'),
  '/student-loan': () => import('../routes/StudentLoan'),
}

const paths = Object.keys(pages)

// ── Opening a page ───────────────────────────────────────────────────────────

const RELOADED = 'hemma:reloaded-for-new-version'

/** Notes that this tab reloads now. False if it already has, or if that can't
 *  be noted: without the note, a file that stays missing would reload for ever. */
function claimReload(): boolean {
  try {
    if (sessionStorage.getItem(RELOADED)) return false
    sessionStorage.setItem(RELOADED, '1')
    return true
  } catch {
    return false
  }
}

function clearReload(): void {
  try { sessionStorage.removeItem(RELOADED) } catch { /* blocked storage: nothing was noted */ }
}

/** The loader and component of a page's route. The router waits for the code
 *  before it changes page. It is fetched in the loader because that runs again
 *  every time the page is opened: `lazy` would keep the first failure for as
 *  long as the tab is open. */
export function pageRoute(load: Load) {
  let page: ComponentType | undefined
  return {
    loader: async (args?: Pick<LoaderFunctionArgs, 'request'>): Promise<ComponentType> => {
      if (page) return page
      try {
        page = (await load()).default
        clearReload() // the next deploy may need its own reload
        return page
      } catch (error) {
        // A tab from before a deploy asks for files that are gone. Reload once to
        // get the new version. Offline, or if that didn't help: the error page.
        // Never if the user has gone somewhere else: they may be typing there.
        if (!args?.request.signal.aborted && navigator.onLine && claimReload()) {
          reloadApp()
          return new Promise<never>(() => {}) // keep the page as it is until then
        }
        throw error
      }
    },
    Component: LoadedPage,
  }
}

/** One for all routes, so that two of them with the same page (`/bostadskalkyl/new`
 *  and `/:id`) keep it mounted when the user goes from one to the other. */
function LoadedPage() {
  return createElement(useLoaderData() as ComponentType)
}

/** Fetches the code behind an address, such as `/bostadskalkyl/<id>`. Resolves
 *  at once for one without its own page (`/`). Rejects if the download fails,
 *  but never reloads: that is for when the page is really opened. */
export async function loadPageFor(path: string): Promise<void> {
  // The router's own matching, so an address means the same page here as there.
  const match = matchRoutes(paths.map((route) => ({ path: route })), path)?.at(-1)
  if (match) await pages[match.route.path]()
}

// ── Waiting before the router does ───────────────────────────────────────────

// The home page waits for a tool's code before it tells the router to go there,
// so the router can't say that something is loading. RouteProgress shows both.
let waitingForCode = false
const waitingListeners = new Set<() => void>()

export function isWaitingForCode(): boolean {
  return waitingForCode
}

export function setWaitingForCode(value: boolean): void {
  if (waitingForCode === value) return
  waitingForCode = value
  waitingListeners.forEach((fn) => fn())
}

export function subscribeWaitingForCode(fn: () => void): () => void {
  waitingListeners.add(fn)
  return () => { waitingListeners.delete(fn) }
}

// ── The background download ──────────────────────────────────────────────────

const IDLE_MS = 2000

/** Runs `fn` when the browser is idle, or after 2 s: Safari can't tell, and the
 *  home page's 3D scene can keep other browsers busy. Returns a cancel. */
export function whenIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = setTimeout(fn, IDLE_MS)
    return () => clearTimeout(timer)
  }
  const id = window.requestIdleCallback(fn, { timeout: IDLE_MS })
  return () => window.cancelIdleCallback(id)
}

function recentFirst(): string[] {
  // Home notes when a tool was opened under the card's address: `/cv`, not `/cv/:id?`.
  const tools = paths.map((route) => ({ route, path: '/' + route.split('/')[1] }))
  return orderTools(tools, readLastOpened(tools.map((tool) => tool.path))).map((tool) => tool.route)
}

// Kept for as long as the page is loaded, so signing out and in (or React's
// double mount in development) carries on instead of starting over.
const fetched = new Set<string>()
let running: Promise<void> = Promise.resolve()

/** The browser is asked to save data, so nothing is fetched before it is needed. */
export function savesData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
}

/** Fetches every page in the background, one at a time and the most recently
 *  used first, so that tools open at once and offline. A failure is ignored:
 *  opening the tool tries again. Returns a function that stops it. */
export function prefetchPages(): () => void {
  if (savesData()) return () => {}

  const queue = recentFirst()
  let stopped = false
  let cancelIdle = () => {}
  const next = () => {
    const path = queue.find((route) => !fetched.has(route))
    if (stopped || !path) return
    cancelIdle = whenIdle(() => {
      fetched.add(path)
      running = pages[path]().then(() => {}, () => {})
      void running.then(next)
    })
  }
  void running.then(next)
  return () => {
    stopped = true
    cancelIdle()
  }
}
