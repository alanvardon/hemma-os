// The page before there is a plan to show: loading, a read that failed, a plan
// that cannot be read, and no plan yet.

import { useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { examplePlan, type PlanV2 } from '../../lib/husplanen/plan'
import ImportBox from './ImportBox'
import { downloadJson } from './importPlan'
import { m } from './messages'
import type { Phase } from './usePlanEditor'

export default function PageStates({ phase, onReload, onImport, onBegin }: {
  phase: Phase
  onReload: () => void
  onImport: (plan: PlanV2) => void
  onBegin: (plan: PlanV2) => void
}) {
  const t = useMessages(m).states
  const [showImport, setShowImport] = useState(false)
  if (phase.kind === 'error') {
    return (
      <section className="vp-state-card">
        <h2>{t.errorTitle}</h2>
        <p>{t.errorBody}</p>
        <div className="vp-acts">
          <button type="button" className="btn btn-primary" onClick={onReload}>{t.retry}</button>
        </div>
      </section>
    )
  }
  if (phase.kind === 'invalid') {
    return (
      <section className="vp-state-card">
        <h2>{t.invalidTitle}</h2>
        <p>{t.invalidBody}</p>
        <div className="vp-acts">
          <button type="button" className="btn btn-primary" onClick={() => downloadJson('husplanen-raw.json', phase.raw)}>{t.downloadRaw}</button>
        </div>
      </section>
    )
  }
  if (phase.kind === 'empty') {
    return (
      <section className="vp-state-card">
        <h2>{t.emptyTitle}</h2>
        <p>{t.emptyBody}</p>
        <div className="vp-acts">
          <button type="button" className="btn btn-primary" onClick={() => setShowImport((v) => !v)} aria-expanded={showImport}>{t.importPlan}</button>
          <button type="button" className="btn btn-ghost" onClick={() => onBegin(examplePlan())}>{t.startExample}</button>
        </div>
        {showImport && <ImportBox id="vp-import-empty" onImport={onImport} />}
      </section>
    )
  }
  // loading, or ready while the deferred copy the derived numbers follow has not caught up yet (first render)
  return <p className="vp-state" role="status">{t.loading}</p>
}
