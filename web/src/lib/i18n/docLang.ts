import type { Lang } from './lang'

/**
 * The UI language for code outside React (stores, background reporters).
 * LanguageProvider and index.html's pre-paint script keep `<html lang>` in sync
 * with the active language, so it is the source of truth here.
 */
export function documentLang(): Lang {
  if (typeof document === 'undefined') return 'sv'
  return document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'sv'
}
