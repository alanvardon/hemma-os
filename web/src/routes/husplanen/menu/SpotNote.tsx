// The line at the top of a drawer while the 3D view shows a spot ("Show
// where"): what is shown and the way to hide it; after a fix, that it is fixed
// and the way back (plan 152). The same in the problems card, Adjust and the
// building rules.

import { Check, LocateFixed } from 'lucide-react'
import type { Ref } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { m } from '../messages'

export default function SpotNote({ caption, fixed, onUndo, undoRef, onHide, hideRef }: {
  caption: string
  /** What was shown before a fix took it away. */
  fixed: string | null
  /** Left out once the plan has moved on: Undo would take back something else. */
  onUndo?: () => void
  undoRef: Ref<HTMLButtonElement>
  /** Left out where the drawer itself is about the spot. */
  onHide?: () => void
  hideRef?: Ref<HTMLButtonElement>
}) {
  const t = useMessages(m).where
  return (
    <div className={'vp-spot' + (fixed ? ' is-fixed' : '')}>
      {fixed ? <Check size={16} strokeWidth={2} aria-hidden /> : <LocateFixed size={16} strokeWidth={1.75} aria-hidden />}
      <span role="status">{fixed ? t.fixed(fixed) : caption}</span>
      {fixed && onUndo && <button ref={undoRef} type="button" className="vp-text" onClick={onUndo} aria-label={t.undoFixAria}>{t.undo}</button>}
      {onHide && <button ref={hideRef} type="button" className="vp-text" onClick={onHide} title={t.hideTitle}>{t.hide}</button>}
    </div>
  )
}
