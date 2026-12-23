import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react'
import AppShell from './AppShell'
import { LanguageProvider } from './components/LanguageProvider'
import { matchLinkToken, SALARY_LINK, TRANSFER_LINK } from './routes/linkToken'

// The public salary page is the rare path, so it is lazy-loaded; the
// authenticated app's shell and home page are in the first file, and its tools
// load as they are opened (lib/route-pages.ts). The page's own module graph
// never reaches `lib/supabase`, the Zustand store or any `*-store.ts`
// (asserted by SalarySubmitPage.import-boundary.test.ts), and the branch below
// never renders <AppShell/>, so the page never talks to the authenticated
// client (plan 132, D7).
const SalarySubmitPage = lazy(() => import('./routes/SalarySubmitPage'))
// Plan 172: the same rules for the payer's transfer-confirmation page
// (TransferConfirmPage.import-boundary.test.ts).
const TransferConfirmPage = lazy(() => import('./routes/TransferConfirmPage'))

// `#/lon/<token>` — the public salary-submission link emailed to each person
// (plan 132) — and `#/overforing/<token>` — the payer's "I made the transfer"
// link (plan 172). Checked before AuthGate/the router render at all. Each page
// moves its token into sessionStorage on mount and rewrites the URL to the
// token-free `#/lon` / `#/overforing` (review S12, routes/linkToken.ts); a
// reload of that tab finds the stored token here. A token-free hash with no
// stored token (e.g. reopened from history in a new tab) still renders the
// page, which then shows its invalid-link state instead of the app.

type Theme = 'light' | 'dark'
const THEME_KEY = 'bostadskalkyl_theme'

interface ThemeCtx {
  theme: Theme
  toggleTheme: () => void
}

export const ThemeContext = createContext<ThemeCtx>({ theme: 'light', toggleTheme: () => {} })
export const useTheme = () => useContext(ThemeContext)

function getInitialTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  // Read once at mount: a hash-router navigation never changes which branch
  // this page is (the token page is never linked to from inside the app, and
  // the app is never linked to from this page without a full reload).
  const [salaryLink] = useState(() => matchLinkToken(SALARY_LINK, window.location.hash))
  const [transferLink] = useState(() => matchLinkToken(TRANSFER_LINK, window.location.hash))

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* private mode */ }
  }, [theme])

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {/* Outside the salary-token branch so the public page shares the choice. */}
      <LanguageProvider>
        {salaryLink
          ? (
            <Suspense fallback={<div className="auth-splash" aria-hidden="true" />}>
              <SalarySubmitPage token={salaryLink.token} />
            </Suspense>
          )
          : transferLink
            ? (
              <Suspense fallback={<div className="auth-splash" aria-hidden="true" />}>
                <TransferConfirmPage token={transferLink.token} />
              </Suspense>
            )
            : <AppShell />}
      </LanguageProvider>
    </ThemeContext.Provider>
  )
}
