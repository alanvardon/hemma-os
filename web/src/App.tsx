import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react'
import AppShell from './AppShell'
import { LanguageProvider } from './components/LanguageProvider'

// The public salary page is the rare path, so it is the one lazy-loaded: the
// authenticated app keeps loading in a single chunk. The page's own module
// graph never reaches `lib/supabase`, the Zustand store or any `*-store.ts`
// (asserted by SalarySubmitPage.import-boundary.test.ts), and the branch below
// never renders <AppShell/>, so the page never talks to the authenticated
// client (plan 132, D7).
const SalarySubmitPage = lazy(() => import('./routes/SalarySubmitPage'))
// Plan 172: the same rules for the payer's transfer-confirmation page
// (TransferConfirmPage.import-boundary.test.ts).
const TransferConfirmPage = lazy(() => import('./routes/TransferConfirmPage'))

// `#/lon/<token>` — the public salary-submission link emailed to each person
// (plan 132). Checked before AuthGate/the router render at all. The token is
// 32 random bytes as base64url (43 chars); `{20,}` only sets a cheap lower
// bound here — the Edge Function is the real validator.
const SALARY_LINK_RE = /^#\/lon\/([A-Za-z0-9_-]{20,})$/

function matchSalaryToken(hash: string): string | null {
  const m = SALARY_LINK_RE.exec(hash)
  return m ? m[1] : null
}

// `#/overforing/<token>` — the payer's "I made the transfer" link (plan 172).
const TRANSFER_LINK_RE = /^#\/overforing\/([A-Za-z0-9_-]{20,})$/

function matchTransferToken(hash: string): string | null {
  const m = TRANSFER_LINK_RE.exec(hash)
  return m ? m[1] : null
}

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
  const [salaryToken] = useState<string | null>(() => matchSalaryToken(window.location.hash))
  const [transferToken] = useState<string | null>(() => matchTransferToken(window.location.hash))

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* private mode */ }
  }, [theme])

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {/* Outside the salary-token branch so the public page shares the choice. */}
      <LanguageProvider>
        {salaryToken
          ? (
            <Suspense fallback={<div className="auth-splash" aria-hidden="true" />}>
              <SalarySubmitPage token={salaryToken} />
            </Suspense>
          )
          : transferToken
            ? (
              <Suspense fallback={<div className="auth-splash" aria-hidden="true" />}>
                <TransferConfirmPage token={transferToken} />
              </Suspense>
            )
            : <AppShell />}
      </LanguageProvider>
    </ThemeContext.Provider>
  )
}
