// Keeps an emailed link's bearer token out of the browser history (plan 172,
// review S12). The public link pages (`#/lon/<token>`, `#/overforing/<token>`)
// move the token into sessionStorage on mount and replace the URL with the
// token-free hash (`#/lon`, `#/overforing`), so the token is not left in the
// history, the address bar or a copied URL. A reload of the same tab still
// works: App.tsx reads the token-free hash and finds the token in
// sessionStorage, which dies with the tab.
//
// No Supabase, store or app-state imports: both public pages import this and
// their import-boundary tests walk it.

export interface LinkTokenRoute {
  /** The token-free hash the page lives at after mount, e.g. `#/overforing`. */
  hash: string
  /** Per-page sessionStorage key. */
  storageKey: string
}

export const SALARY_LINK: LinkTokenRoute = { hash: '#/lon', storageKey: 'hemma.linkToken.lon' }
export const TRANSFER_LINK: LinkTokenRoute = { hash: '#/overforing', storageKey: 'hemma.linkToken.overforing' }

// The token is 32 random bytes as base64url (43 chars); `{20,}` only sets a
// cheap lower bound here — the Edge Function is the real validator.
const TOKEN_RE = /^[A-Za-z0-9_-]{20,}$/

function readStored(route: LinkTokenRoute): string | null {
  try {
    const v = window.sessionStorage.getItem(route.storageKey)
    return v && TOKEN_RE.test(v) ? v : null
  } catch {
    return null
  }
}

/**
 * Which token, if any, this page is for.
 * - `#/overforing/<token>` → `{ token }` (the link as emailed);
 * - `#/overforing` → `{ token: <stored token> }` after a reload, or
 *   `{ token: null }` when this tab holds none (the page shows its
 *   invalid-link state);
 * - anything else → `null` (not this page).
 */
export function matchLinkToken(route: LinkTokenRoute, hash: string): { token: string | null } | null {
  if (hash === route.hash) return { token: readStored(route) }
  const prefix = `${route.hash}/`
  if (!hash.startsWith(prefix)) return null
  const token = hash.slice(prefix.length)
  return TOKEN_RE.test(token) ? { token } : null
}

/**
 * Store the token for this tab and drop it from the URL. If sessionStorage is
 * unavailable the URL is left as it is: stripping it then would break a
 * reload, and the token is already in the history entry anyway.
 */
export function stashLinkToken(route: LinkTokenRoute, token: string): void {
  try {
    window.sessionStorage.setItem(route.storageKey, token)
  } catch {
    return
  }
  if (window.location.hash !== route.hash) {
    const { pathname, search } = window.location
    window.history.replaceState(window.history.state, '', `${pathname}${search}${route.hash}`)
  }
}
