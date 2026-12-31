// AppShell — the authenticated app: the router, AuthGate (and so Supabase),
// Home and the update/persistence banners. Split out of App.tsx (plan 132) so
// App.tsx can branch to the public `#/lon/<token>` page (SalarySubmitPage)
// before any of this renders. Each tool is its own file, see lib/route-pages.ts.
import { createHashRouter,Navigate, Outlet, RouterProvider, ScrollRestoration } from 'react-router-dom'
import { useEffect } from 'react'
import AuthGate from './components/AuthGate'
import Home from './routes/Home'
import PersistenceNotice from './components/PersistenceNotice'
import UpdateNotice from './components/UpdateNotice'
import ErrorBoundary from './components/ErrorBoundary'
import DemoBanner from './components/DemoBanner'
import OfflineBanner from './components/OfflineBanner'
import RouteProgress from './components/RouteProgress'
import ToolSearch from './components/ToolSearch'
import { ConfirmProvider } from './components/useConfirm'
import { SecondFactorProvider } from './components/useSecondFactor'
import BankCallbackHandler from './components/BankCallbackHandler'
import { useMessages } from './components/LanguageProvider'
import { demoMode } from './lib/demo/mode'
import { pageRoute, pages, prefetchPages } from './lib/route-pages'
import { m } from './AppShell.messages'

/** A direct link to a tool, before its code is here. Moving between pages never
 *  shows this: the router keeps the current page until the next one is ready,
 *  with RouteProgress on top. This is shown instead of Layout, so never both. */
function PageLoading() {
  const t = useMessages(m)
  return (
    <main className="page-loading">
      <p role="status">{t.opening}</p>
    </main>
  )
}

/** Inside AuthGate, so nothing is fetched before the user is signed in and has
 *  a household. Outside the router, so an error page doesn't stop it. */
function BackgroundDownload() {
  useEffect(() => prefetchPages(), [])
  return null
}

function Layout() {
  return (
    <>
      <ScrollRestoration getKey={(location) => location.pathname} />
      {/* The demo needs no network, so being offline is no news there. */}
      {demoMode ? <DemoBanner /> : <OfflineBanner />}
      <RouteProgress />
      <Outlet />
      <ToolSearch />
    </>
  )
}

// A data router (not <HashRouter>) so React Router's View Transitions —
// `<Link viewTransition>` + useViewTransitionState — are available (plan 6).
// Still hash-based for GitHub Pages.
const router = createHashRouter([
  {
    element: <Layout />,
    errorElement: <ErrorBoundary />,
    HydrateFallback: PageLoading,
    children: [
      { path: '/', element: <Home /> },
      // The router waits for a page's code before it changes page, so the
      // whoosh lands on the real page and not on a loading message.
      ...Object.entries(pages).map(([path, load]) => ({ path, ...pageRoute(load) })),
      { path: '/vindsplanen', element: <Navigate to="/husplanen" replace /> },
      // Catch-all: unknown hashes (incl. the magic-link `#access_token…`
      // callback, which supabase-js consumes on load) fall back to the hub
      // instead of React Router's error page — plan 16a.
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export default function AppShell() {
  return (
    <>
      <AuthGate>
        <ConfirmProvider>
          <SecondFactorProvider>
            <BackgroundDownload />
            <BankCallbackHandler />
            <RouterProvider router={router} />
            <PersistenceNotice />
          </SecondFactorProvider>
        </ConfirmProvider>
      </AuthGate>
      {/* Outside AuthGate: a stale bundle should offer a reload even from the
          login screen (plan 100). */}
      <UpdateNotice />
    </>
  )
}
