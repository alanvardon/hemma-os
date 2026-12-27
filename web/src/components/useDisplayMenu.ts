import { Globe, Moon, Sun } from 'lucide-react'
import { useTheme } from '../App'
import type { MenuAction } from './ActionMenu'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './ToolBar.messages'

/** Theme and language as menu rows, for the "…" menu of a page with a ToolBar.
 *  The same switches as ThemeToggle and LanguageToggle. */
export function useDisplayMenu(): MenuAction[] {
  const { theme, toggleTheme } = useTheme()
  const { lang, setLang, enabled } = useLang()
  const t = useMessages(m).displayMenu
  const dark = theme === 'dark'
  const other = lang === 'sv' ? 'en' : 'sv'
  return [
    { id: 'theme', label: dark ? t.light : t.dark, icon: dark ? Sun : Moon, onSelect: toggleTheme },
    ...(enabled
      ? [{ id: 'language', label: t.otherLanguage, lang: other, icon: Globe, onSelect: () => setLang(other) } as const]
      : []),
  ]
}
