// Suggested fixes for the warning shown with "Show where" (plan 152): up to
// three, each a plain description with its effect, Preview (a ghost in the 3D
// view; the camera stays) and Apply (one undo step). Shown under the warning
// in the item editor (or the rules row), and in the pill over the 3D view on
// a phone.

import type { Fix } from '../../lib/vindsplanen/fixes'
import type { PlanV2 } from '../../lib/vindsplanen/plan'
import { fixDescription, fixEffect, NO_FIX_TEXT } from './fixText'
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
  if (state.status === 'idle' || (state.status === 'done' && !state.present)) return null
  const head = `${idPrefix}-fixes-h`
  return (
    <section className="vp-fixes" aria-labelledby={head}>
      <h4 id={head} className="vp-fixes-title">Suggested fixes</h4>
      {state.status === 'searching' ? (
        <p className="vp-note" role="status">Looking for a fix…</p>
      ) : state.fixes.length === 0 ? (
        <p className="vp-note" role="status">{NO_FIX_TEXT}</p>
      ) : (
        <ol className="vp-fix-list">
          {state.fixes.map((f, i) => {
            const text = fixDescription(f, plan)
            const effect = fixEffect(f)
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
                    aria-label={`Preview fix ${i + 1}`}
                    title="Show it in 3D without changing the plan"
                    onClick={() => onPreview(on ? null : f)}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    aria-describedby={`${id} ${id}-e`}
                    aria-label={`Apply fix ${i + 1}`}
                    onClick={() => onApply(f)}
                  >
                    Apply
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
