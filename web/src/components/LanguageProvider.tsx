import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { LANGUAGE_SWITCH_ENABLED, LANG_KEY, pick, resolveLang, type Dict, type Lang, type Messages } from '../lib/i18n/lang'

// The site-wide language choice (plan 155). Mirrors ThemeContext in App.tsx.
// Per device: the choice lives in localStorage (`hemma_lang`), no schema.
//
// The context DEFAULT is 'sv' and that is load-bearing: component tests render
// without <App>, and jsdom's navigator reports en-US. Browser-language
// detection happens only inside the provider, so anything rendered outside it
// sees Swedish — exactly what the app showed before this layer existed.

interface LangCtx {
  lang: Lang
  setLang: (lang: Lang) => void
  /** False while the switch is parked: the toggle hides and lang stays 'sv'. */
  enabled: boolean
}

// Without a provider (isolated component tests) there is nothing to switch,
// so no toggle renders and the copy is Swedish.
const LanguageContext = createContext<LangCtx>({
  lang: 'sv',
  setLang: () => {},
  enabled: false,
})

export const useLang = () => useContext(LanguageContext)

/** The namespace's messages in the current language. */
export function useMessages<T>(dict: Dict<T>): Messages<T> {
  return pick(dict, useContext(LanguageContext).lang)
}

function initialLang(): Lang {
  let stored: string | null = null
  try { stored = localStorage.getItem(LANG_KEY) } catch { /* private mode / blocked storage */ }
  let navLangs: readonly string[] = []
  try {
    navLangs = navigator.languages?.length ? navigator.languages : [navigator.language]
  } catch { /* no navigator */ }
  return resolveLang(stored, navLangs.filter((l): l is string => typeof l === 'string'))
}

export function LanguageProvider({ initial, enabled = LANGUAGE_SWITCH_ENABLED, children }: {
  initial?: Lang
  /** Tests pass true; production uses LANGUAGE_SWITCH_ENABLED. */
  enabled?: boolean
  children: ReactNode
}) {
  const [chosen, setLang] = useState<Lang>(() => initial ?? initialLang())
  // Switch parked: Swedish regardless of what is stored, and the stored choice
  // is left untouched so it returns when the flag flips. An explicit `initial`
  // still wins: only tests pass it (to render a page in a given language), and
  // production never does, so the app itself stays Swedish.
  const lang: Lang = enabled || initial !== undefined ? chosen : 'sv'

  useEffect(() => {
    document.documentElement.lang = lang
    if (!enabled) return
    try { localStorage.setItem(LANG_KEY, lang) } catch { /* private mode */ }
  }, [lang, enabled])

  const value = useMemo(() => ({ lang, setLang, enabled }), [lang, enabled])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}
