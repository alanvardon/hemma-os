// Save tab: export (copy / download JSON), import by paste, and reset to the
// example layout. The plan itself is saved automatically for the household;
// this tab is for keeping a copy and for moving a plan in from the v41 artifact.

import { useState, type ReactNode } from 'react'
import type { PlanV2 } from '../../lib/husplanen/plan'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import type { SaveState } from './usePlanEditor'
import { downloadJson, parsePlanText } from './importPlan'

/** A paste box + "Load plan". Calls `onImport` with a valid plan; shows the reason otherwise. */
export function ImportBox({ onImport, id = 'vp-import' }: { onImport: (plan: PlanV2) => void; id?: string }) {
  const t = useMessages(m).save
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  return (
    <div>
      <label className="vp-note" htmlFor={id}>
        {t.paste}
      </label>
      <textarea id={id} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="vp-actions">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            const r = parsePlanText(text, t)
            if (!r.ok) {
              setMsg(r.message)
              return
            }
            setMsg('')
            setText('')
            onImport(r.plan)
          }}
        >
          {t.load}
        </button>
      </div>
      <p className="vp-msg" role="status">
        {msg}
      </p>
    </div>
  )
}

export default function SavePanel({
  plan, saveState, onImport, onReset, onRetry, onPrint, compare,
}: {
  plan: PlanV2
  /** The "Compare variants" table (plan 149). */
  compare?: ReactNode
  saveState: SaveState
  onImport: (plan: PlanV2) => void
  onReset: () => void
  onRetry: () => void
  onPrint: () => void
}) {
  const t = useMessages(m).save
  const [msg, setMsg] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(plan))
      setMsg(t.copied)
    } catch {
      setMsg(t.copyBlocked)
    }
  }
  return (
    <div className="vp-pane">
      <div className="vp-group">
        <h2>{t.title}</h2>
        <p className="vp-note" role="status">
          {t[saveState]}
        </p>
        {saveState === 'failed' && (
          <div className="vp-actions">
            <button type="button" className="btn btn-primary" onClick={onRetry}>
              {t.retry}
            </button>
          </div>
        )}
        <p className="vp-note">{t.keep}</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => void copy()}>
            {t.copy}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => downloadJson('husplanen.json', plan)}>
            {t.download}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onPrint}>
            {t.print}
          </button>
          <button type="button" className="btn btn-ghost vp-danger" onClick={onReset}>
            {t.reset}
          </button>
        </div>
        <p className="vp-msg" role="status">
          {msg}
        </p>
      </div>
      {compare}
      <div className="vp-group">
        <h2>{t.loadTitle}</h2>
        <p className="vp-note">{t.loadNote}</p>
        <ImportBox onImport={onImport} />
      </div>
    </div>
  )
}
