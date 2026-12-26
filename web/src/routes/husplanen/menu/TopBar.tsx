// The two corner bars (plan 212): back and the plan's name on the left;
// problems, undo, redo and the "…" menu on the right. Trouble with saving
// stands between them and is never covered: menus, trays and drawers all open
// below this row.

import { ChevronDown, ChevronLeft, Ellipsis, Redo2, TriangleAlert, Undo2 } from 'lucide-react'
import type { MouseEvent, ReactNode, Ref } from 'react'
import { Link } from 'react-router-dom'
import { useMessages } from '../../../components/LanguageProvider'
import { m as shared } from '../../../components/messages'
import { markVtTransition } from '../../../lib/viewTransition'
import { mu } from '../menuMessages'
import { m } from '../messages'
import type { SaveState } from '../usePlanEditor'
import type { MenuId } from './open'

const ICON = { size: 20, strokeWidth: 1.6, 'aria-hidden': true } as const

export interface TopBarProps {
  planName: string
  /** Stored plans that could not be read: a mark on the name, the words in the menu. */
  invalid: number
  saveState: SaveState
  /** The brief "Saved" after a save. */
  saved: boolean
  onRetry: () => void
  problems: number
  onProblems: (by: HTMLElement) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  menu: MenuId | null
  onMenu: (id: MenuId, by: HTMLElement) => void
  undoRef: Ref<HTMLButtonElement>
  moreRef: Ref<HTMLButtonElement>
  /** What stands in the middle of the row (the spot being shown). */
  middle?: ReactNode
  /** The open menu. */
  children?: ReactNode
}

export default function TopBar(p: TopBarProps) {
  const t = useMessages(mu).bar
  const { stage, stats, variants } = useMessages(m)
  const header = useMessages(shared).pageHeader
  const by = (e: MouseEvent<HTMLElement>) => e.currentTarget
  return (
    <div className="vp-top">
      <div className="vp-corner vp-glass" role="group" aria-label={t.top}>
        <Link className="vp-ic" to="/" viewTransition aria-label={header.backLabel} title={header.backLabel} onClick={() => markVtTransition('/husplanen', 'back')}>
          <ChevronLeft {...ICON} />
        </Link>
        <button type="button" className="vp-planname" aria-expanded={p.menu === 'plan'} onClick={(e) => p.onMenu('plan', by(e))}>
          <span className="vp-sr">{t.planMenu}</span>
          <span className="vp-planname-text">{p.planName}</span>
          {p.invalid > 0 && (
            <span className="vp-unread-mark" title={variants.unreadable(p.invalid)}>
              <TriangleAlert size={16} strokeWidth={1.8} aria-hidden />
              <span className="vp-sr">{variants.unreadable(p.invalid)}</span>
            </span>
          )}
          <ChevronDown size={16} strokeWidth={1.6} aria-hidden />
        </button>
        <span className={'vp-saved' + (p.saved ? ' show' : '')}>{header.saved}</span>
      </div>
      {(p.saveState === 'failed' || p.saveState === 'conflict') && (
        <div className="vp-savepill" role="status">
          <span>{p.saveState === 'failed' ? stats.saveFailed : stats.saveConflict}</span>
          {p.saveState === 'failed' && <button type="button" onClick={p.onRetry}>{stats.retry}</button>}
        </div>
      )}
      {p.middle}
      <div className="vp-corner is-right vp-glass" role="group" aria-label={t.tools}>
        {p.problems > 0 && (
          <>
            <button type="button" className="vp-problems" aria-label={t.problems(p.problems)} title={t.problems(p.problems)} onClick={(e) => p.onProblems(by(e))}>
              <TriangleAlert size={18} strokeWidth={1.6} aria-hidden />
              {p.problems}
              <span>{t.problemWord(p.problems)}</span>
            </button>
            <i className="vp-sep" aria-hidden="true" />
          </>
        )}
        <button ref={p.undoRef} type="button" className="vp-ic" aria-label={t.undo} title={stage.undoTitle} disabled={!p.canUndo} onClick={p.onUndo}><Undo2 {...ICON} /></button>
        <button type="button" className="vp-ic" aria-label={t.redo} title={stage.redoTitle} disabled={!p.canRedo} onClick={p.onRedo}><Redo2 {...ICON} /></button>
        <button ref={p.moreRef} type="button" className="vp-ic" aria-label={t.more} title={t.more} aria-expanded={p.menu === 'more'} onClick={(e) => p.onMenu('more', by(e))}><Ellipsis {...ICON} /></button>
      </div>
      {p.children}
    </div>
  )
}
