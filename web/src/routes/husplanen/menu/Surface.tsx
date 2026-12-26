// The frames of what opens over the 3D view (plan 212): a menu under a corner,
// a tray over the dock, a drawer on the right. Each takes focus when it opens;
// useOpen.ts gives it back.

import { X } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { mu } from '../menuMessages'
import { OPEN_ID } from './useOpen'

/**
 * Focus on opening, and again when `again` changes (a page inside it was
 * replaced), unless something in it has taken the focus itself.
 */
function useOpeningFocus(again?: string): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true })
  }, [again])
  return ref
}

export function Menu({ side, label, children }: { side: 'left' | 'right'; label: string; children: ReactNode }) {
  const ref = useOpeningFocus()
  return (
    <section ref={ref} id={OPEN_ID} className={`vp-menu is-${side} vp-glass`} aria-label={label} tabIndex={-1}>
      {children}
    </section>
  )
}

export function Tray({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useOpeningFocus()
  return (
    <section ref={ref} id={OPEN_ID} className={`vp-tray vp-glass ${className}`} aria-label={label} tabIndex={-1}>
      {children}
    </section>
  )
}

export interface DrawerProps {
  title: string
  /** Which of how many, after the title. */
  count?: string
  onClose: () => void
  again?: string
  /** What is in it brings its own scrolling body and the row of buttons under it. */
  own?: boolean
  /** A line under the title that stays put while the rest scrolls. */
  note?: ReactNode
  children: ReactNode
}

export function Drawer({ title, count, onClose, again, own, note, children }: DrawerProps) {
  const t = useMessages(mu).bar
  const ref = useOpeningFocus(again)
  const id = useId()
  return (
    <section ref={ref} id={OPEN_ID} className="vp-drawer vp-glass" aria-labelledby={id} tabIndex={-1}>
      <header>
        <h2 id={id}>{title}{count && <> <small>{count}</small></>}</h2>
        <button type="button" className="vp-ic" aria-label={t.close} title={t.close} onClick={onClose}>
          <X size={20} strokeWidth={1.6} aria-hidden />
        </button>
      </header>
      {note}
      {own ? children : <div className="vp-body">{children}</div>}
    </section>
  )
}

/** A row in a menu: icon, words, and a second line that says what it is for. */
export function MenuRow({ icon, sub, children, ...rest }: {
  icon?: ReactNode
  sub?: string
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  className?: string
  'aria-current'?: 'true'
}) {
  return (
    <button type="button" {...rest} className={'vp-menurow ' + (rest.className ?? '')}>
      {icon}
      <span>
        {children}
        {sub && <small>{sub}</small>}
      </span>
    </button>
  )
}

/** An on/off switch with its name in front. */
export function Switch({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" className="vp-switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      {children}
      <i aria-hidden="true" />
    </button>
  )
}
