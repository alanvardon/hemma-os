// The caption while a warning's spot is shown in 3D ("Show where"), with the
// way to hide it, and after a fix the way to undo it (plan 152). On a phone it
// also opens the suggested fixes, which stand in a drawer beside the 3D view
// on a computer.

import { Check, LocateFixed } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

export default function WherePill({ caption, fixed, fixCount, fixes, onFixes, undoRef, hideRef, onUndo, onHide }: {
  caption: string
  /** What was shown before a fix took it away: "Fixed" and Undo. */
  fixed: string | null
  /** How many fixes there are; null while there is nothing to offer. */
  fixCount: number | null
  /** The fixes, while they are open here. */
  fixes: ReactNode | null
  onFixes: () => void
  undoRef: Ref<HTMLButtonElement>
  hideRef: Ref<HTMLButtonElement>
  onUndo: () => void
  onHide: () => void
}) {
  const t = useMessages(m).where
  return (
    <div className="vp-where-wrap">
      <div className={'vp-where vp-glass' + (fixed ? ' is-fixed' : '')}>
        <span className="vp-where-text" role="status">
          {fixed ? <Check size={16} strokeWidth={2} aria-hidden /> : <LocateFixed size={16} strokeWidth={1.75} aria-hidden />}
          {fixed ? t.fixed(fixed) : caption}
        </span>
        {fixed ? (
          <button ref={undoRef} type="button" className="vp-pill" onClick={onUndo} aria-label={t.undoFixAria}>{t.undo}</button>
        ) : (
          fixCount !== null && (
            <button type="button" className="vp-pill vp-where-fixes-btn" aria-expanded={!!fixes} aria-controls="vp-where-fixes" onClick={onFixes}>
              {fixCount ? t.fixesCount(fixCount) : t.fixes}
            </button>
          )
        )}
        <button ref={hideRef} type="button" className="vp-pill" onClick={onHide} title={t.hideTitle}>{t.hide}</button>
      </div>
      {fixes && <div id="vp-where-fixes" className="vp-where-fixes vp-glass">{fixes}</div>}
    </div>
  )
}
