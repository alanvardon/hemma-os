// The dock at the bottom (plan 212): the five things the page is for.

import { Eye, PaintRoller, Play, Plus, Ruler } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { mu } from '../menuMessages'
import { isOpen, type Open, type OpenThing } from './open'

const ICON = { size: 20, strokeWidth: 1.6, 'aria-hidden': true } as const

export default function Dock({ open, measured, onShow, onToggle, showRef }: {
  open: Open
  measured: { done: number; total: number }
  onShow: () => void
  onToggle: (thing: OpenThing, by: HTMLElement) => void
  showRef: Ref<HTMLButtonElement>
}) {
  const t = useMessages(mu).dock
  const item = (thing: OpenThing, icon: ReactNode, label: string, extra?: ReactNode) => (
    <button type="button" className="vp-d" aria-expanded={isOpen(open, thing)} onClick={(e) => onToggle(thing, e.currentTarget)}>
      {icon}
      <span>{label}</span>
      {extra}
    </button>
  )
  return (
    <nav className="vp-dock vp-glass" aria-label={t.aria}>
      <button ref={showRef} type="button" className="vp-d is-go" title={t.showTitle} onClick={onShow}>
        <Play {...ICON} fill="currentColor" />
        <span>{t.show}</span>
      </button>
      {item({ kind: 'tray', id: 'add' }, <Plus {...ICON} />, t.add)}
      {item({ kind: 'tray', id: 'finishes' }, <PaintRoller {...ICON} />, t.finishes)}
      {item({ kind: 'tray', id: 'view' }, <Eye {...ICON} />, t.view)}
      {item({ kind: 'drawer', id: 'measure' }, <Ruler {...ICON} />, t.measure, (
        <small title={t.measured(measured.done, measured.total)}>
          <span aria-hidden="true">{measured.done}/{measured.total}</span>
          <span className="vp-sr">{t.measured(measured.done, measured.total)}</span>
        </small>
      ))}
    </nav>
  )
}
