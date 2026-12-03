import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { LANG_KEY, pick, resolveLang, type Dict, type Lang, type Messages } from '../lib/i18n/lang'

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
}

const LanguageContext = createContext<LangCtx>({ lang: 'sv', setLang: () => {} })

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

export function LanguageProvider({ initial, children }: { initial?: Lang; children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => initial ?? initialLang())

  useEffect(() => {
    document.documentElement.lang = lang
    try { localStorage.setItem(LANG_KEY, lang) } catch { /* private mode */ }
  }, [lang])

  const value = useMemo(() => ({ lang, setLang }), [lang])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}
