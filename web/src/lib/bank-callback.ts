// Enable Banking sends the browser back to the app ROOT (APP_ORIGIN + '/') with
// `?code=…&state=…` — or `?error=…&error_description=…` when the user cancels —
// in the real query string, i.e. BEFORE the hash router's fragment.
import type { Lang } from './i18n/lang'
import { errorsFor } from './i18n/errors'

export type BankCallback =
  | { kind: 'none' }
  | { kind: 'complete'; code: string; state: string }
  | { kind: 'cancelled' }

/** Pure parser for `location.search`. Anything that is not clearly a bank
    callback (including a lone `code` without `state`) is `none`, so unrelated
    query strings are never consumed. */
export function parseBankCallback(search: string): BankCallback {
  const p = new URLSearchParams(search)
  const state = p.get('state')
  const code = p.get('code')
  if (p.get('error') && state) return { kind: 'cancelled' }
  if (code && state) return { kind: 'complete', code, state }
  return { kind: 'none' }
}

/** The URL with the callback params removed (hash preserved). */
export function stripBankCallbackParams(href: string): string {
  const url = new URL(href)
  for (const k of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(k)
  return url.pathname + url.search + url.hash
}

// One-shot notice handed from the app-shell callback handler to Månadsavslut,
// which may mount after (or be mounted while) the result arrives.
let pending: string | null = null
const listeners = new Set<() => void>()
export function postBankNotice(msg: string): void { pending = msg; listeners.forEach(l => l()) }
export function takeBankNotice(): string | null { const m = pending; pending = null; return m }
export function subscribeBankNotice(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } }

/** Result copy for a finished link (`lang` defaults to Swedish). */
export function linkResultMessage(
  r: { linked: number; renewed: number; skipped: { length: number } },
  lang: Lang = 'sv',
): string {
  const t = errorsFor(lang).bankLink
  const n = r.linked + r.renewed
  const base = n === 0 ? t.none : t.linked(n)
  return r.skipped.length ? base + t.skipped(r.skipped.length) : base
}
