// The app's typed sv/en message layer (plan 155). Pure — no React, no browser
// APIs — so `lib/` text builders can take a resolved messages object as a
// parameter (`warningText(w, t)`) and stay testable. The React side lives in
// components/LanguageProvider.tsx.
//
// A namespace is `defineMessages({ sv: {...}, en: {...} })`. Swedish is the
// source shape; English must match it exactly: a missing OR an extra English
// key is a type error, so `npm run build` fails until both languages agree.
// Interpolation and plurals are plain functions — no key strings, no parser.

export type Lang = 'sv' | 'en'
export const LANGS: readonly Lang[] = ['sv', 'en']
export const LANG_KEY = 'hemma_lang'

/**
 * Off until plans 156–159 translate every route; flip to true in one line
 * (owner request 2026-12-03). While false the toggle is hidden and the app is
 * always Swedish (a stored `hemma_lang` is kept, not deleted). index.html's
 * pre-paint script receives this value at build time via vite.config.ts.
 */
export const LANGUAGE_SWITCH_ENABLED = false

/** Widen literal string leaves to `string`, keep function leaves' signatures. */
export type Messages<T> = {
  [K in keyof T]: T[K] extends (...a: infer A) => string ? (...a: A) => string
    : T[K] extends string ? string
    : Messages<T[K]>
}

/**
 * `U` restricted to exactly the keys of `T`, recursively: a key of `U` that
 * `T` lacks maps to `never`. A plain `Messages<T>` annotation only reports
 * missing keys; excess-property checks don't reliably reach nested objects
 * passed through a generic, so extra keys are rejected explicitly here.
 */
type Exact<T, U> = T extends string | ((...a: never[]) => unknown)
  ? T
  : { [K in keyof U]: K extends keyof T ? Exact<T[K], U[K]> : never }

export type Dict<T> = { sv: T; en: Messages<T> }

export const defineMessages = <T, E extends Messages<T>>(
  d: { sv: T; en: E & Exact<Messages<T>, E> },
): Dict<T> => d

export const pick = <T>(d: Dict<T>, lang: Lang): Messages<T> => d[lang] as Messages<T>

/** First-visit default: stored choice, else browser language, else Swedish. */
export function resolveLang(stored: string | null, navLangs: readonly string[]): Lang {
  if (stored === 'sv' || stored === 'en') return stored
  for (const l of navLangs) {
    const base = l.toLowerCase().split('-')[0]
    if (base === 'sv') return 'sv'
    if (base === 'en') return 'en'
  }
  return 'sv'
}
