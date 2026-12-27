// The plan's problems, one at a time (plan 212): what is wrong, how it could
// be solved, and the way to the next one. Which one, and the 3D view standing
// at its spot, belong to the page; the drawer around this names the thing.

import type { ReactNode } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { mu } from '../menuMessages'

export default function ProblemsCard({ name, text, left, fixList, onStep, onAdjust, onList, onRules }: {
  /** The thing it is about; empty when it is gone from the plan. */
  name: string
  /** What is wrong; null once it is solved. */
  text: string | null
  /** How many problems the plan has now, this one included. */
  left: number
  fixList?: ReactNode
  onStep: (by: 1 | -1) => void
  /** Left out when the thing is gone. */
  onAdjust?: () => void
  onList: () => void
  onRules: () => void
}) {
  const t = useMessages(mu).problems
  const others = left > (text === null ? 0 : 1)
  return (
    <>
      <div className="vp-body vp-problem">
        <div aria-live="polite">
          {text !== null ? (
            <p><span className="vp-sr">{`${name}. `}</span>{text}</p>
          ) : left > 0 ? (
            <p>{t.solved(left)}</p>
          ) : (
            <>
              <p>{t.none}</p>
              <p className="vp-quiet">{t.noneUndo}</p>
            </>
          )}
        </div>
        {fixList}
        <div className="vp-problem-more">
          <button type="button" className="vp-text" onClick={onList}>{t.all}</button>
          <button type="button" className="vp-text" onClick={onRules}>{t.rules}</button>
        </div>
      </div>
      {(onAdjust || others) && (
        <footer className="vp-foot">
          {onAdjust && <button type="button" className="vp-pill" onClick={onAdjust}>{t.adjust}</button>}
          {others && (
            <span className="vp-problem-step">
              <button type="button" className="vp-pill" onClick={() => onStep(-1)}>{t.prev}</button>
              <button type="button" className={'vp-pill' + (text === null ? ' is-go' : '')} onClick={() => onStep(1)}>{t.next}</button>
            </span>
          )}
        </footer>
      )}
    </>
  )
}
