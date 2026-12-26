import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { markVtTransition } from '../lib/viewTransition'
import LanguageToggle from './LanguageToggle'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

// The shared tool-page header: back-link to the hub (with the view transition),
// title + tagline, the "Saved ✓" flash, and a slot for per-tool action buttons
// (Settings, Reset, and the ThemeToggle). Replaces the near-identical header
// markup that each route hand-wrote. The SV/EN LanguageToggle is appended here
// once so every tool page gets it without touching each call site (plan 155).
export default function PageHeader({ backTo, title, tagline, saveVisible = false, actions }: {
  /** Route path for markVtTransition, e.g. '/bolanekoll'. */
  backTo: string
  title: ReactNode
  tagline: ReactNode
  saveVisible?: boolean
  actions?: ReactNode
}) {
  const t = useMessages(m).pageHeader
  return (
    <header className="page-header">
      <div className="header-brand">
        <Link className="hub-link" to="/" viewTransition aria-label={t.backLabel} onClick={() => markVtTransition(backTo, 'back')}>
          ‹<span className="hide-sm"> {t.back}</span>
        </Link>
        <div>
          <h1>{title}</h1>
          <p className="tagline">{tagline}</p>
        </div>
      </div>
      <div className="header-actions">
        <span className={'save-state' + (saveVisible ? ' show' : '')}>{t.saved}</span>
        {actions}
        <LanguageToggle />
      </div>
    </header>
  )
}
