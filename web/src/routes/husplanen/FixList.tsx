// Suggested fixes for the warning shown with "Show where" (plan 152): up to
// three, each a plain description with its effect, Preview (a ghost in the 3D
// view; the camera stays) and Apply (one undo step). Shown under the warning
// in the item editor (or the rules row), and in the pill over the 3D view on
// a phone.

import type { Fix } from '../../lib/husplanen/fixes'
import type { PlanV2 } from '../../lib/husplanen/plan'
import { useMessages } from '../../components/LanguageProvider'
import { fixDescription, fixEffect } from './fixText'
import { m } from './messages'
import { mt } from './textMessages'
import type { FixState } from './useFixes'

export interface FixListProps {
  state: FixState
  /** The plan the fixes were worked out for (their "before"). */
  plan: PlanV2
  /** The fix shown as a ghost now (its key). */
  previewKey: string | null
  onPreview(fix: Fix | null): void
  onApply(fix: Fix): void
  /** Distinguishes the two lists' ids (editor and pill). */
  idPrefix: string
}

export default function FixList({ state, plan, previewKey, onPreview, onApply, idPrefix }: FixListProps) {
  const t = useMessages(m).fixList
  const tt = useMessages(mt)
  if (state.status === 'idle' || (state.status === 'done' && !state.present)) return null
  const head = `${idPrefix}-fixes-h`
  return (
    <section className="vp-fixes" aria-labelledby={head}>
      <h4 id={head} className="vp-fixes-title">{t.title}</h4>
      {state.status === 'searching' ? (
        <p className="vp-note" role="status">{t.searching}</p>
      ) : state.fixes.length === 0 ? (
        <p className="vp-note" role="status">{tt.fix.noFix}</p>
      ) : (
        <ol className="vp-fix-list">
          {state.fixes.map((f, i) => {
            const text = fixDescription(f, plan, tt)
            const effect = fixEffect(f, tt)
            const on = previewKey === f.key
            const id = `${idPrefix}-fix-${i}`
            return (
              <li key={f.key} className={'vp-fix' + (on ? ' is-preview' : '')}>
                <p className="vp-fix-text" id={id}>{text}</p>
                <p className="vp-fix-effect" id={`${id}-e`}>{effect}</p>
                <div className="vp-fix-acts">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-pressed={on}
                    aria-describedby={`${id} ${id}-e`}
                    aria-label={t.previewAria(i + 1)}
                    title={t.previewTitle}
                    onClick={() => onPreview(on ? null : f)}
                  >
                    {t.preview}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    aria-describedby={`${id} ${id}-e`}
                    aria-label={t.applyAria(i + 1)}
                    onClick={() => onApply(f)}
                  >
                    {t.apply}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
