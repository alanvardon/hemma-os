import { useLang, useMessages } from './LanguageProvider'
import { m } from './messages'

// The SV / EN switch (plan 155) beside the theme toggle. Text, not flags, so
// the state never relies on colour or imagery; the aria-label names the
// current language and what pressing does. Fixed width so switching never
// shifts the header.
export default function LanguageToggle() {
  const { lang, setLang, enabled } = useLang()
  const t = useMessages(m).languageToggle
  if (!enabled) return null
  return (
    <button
      type="button"
      className="btn btn-ghost lang-toggle-btn"
      aria-label={t.ariaLabel}
      title={t.ariaLabel}
      onClick={() => setLang(lang === 'sv' ? 'en' : 'sv')}
    >
      {t.label}
    </button>
  )
}
