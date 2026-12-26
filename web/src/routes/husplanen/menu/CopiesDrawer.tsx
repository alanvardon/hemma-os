// "Copies of the plan" (plan 212): the plan saves itself; this is for keeping
// one aside, moving one in, and starting over. The route asks before anything
// is replaced.

import { useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import ImportBox from '../ImportBox'
import { downloadJson } from '../importPlan'
import { mu } from '../menuMessages'
import { m } from '../messages'

export default function CopiesDrawer({ plan, onImport, onReset }: { plan: PlanV2; onImport: (plan: PlanV2) => void; onReset: () => void }) {
  const t = useMessages(mu).copies
  const ts = useMessages(m).save
  const [msg, setMsg] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(plan))
      setMsg(ts.copied)
    } catch {
      setMsg(ts.copyBlocked)
    }
  }
  return (
    <div className="vp-parts">
      <section>
        <h3>{t.keep}</h3>
        <p>{t.keepSub}</p>
        <div className="vp-acts">
          <button type="button" className="vp-pill is-go" onClick={() => downloadJson('husplanen.json', plan)}>{t.download}</button>
          <button type="button" className="vp-pill" onClick={() => void copy()}>{t.copy}</button>
        </div>
        <p className="vp-msg" role="status">{msg}</p>
      </section>
      <section>
        <h3>{t.bring}</h3>
        <p>{t.bringSub}</p>
        <ImportBox onImport={onImport} />
      </section>
      <section>
        <h3>{t.again}</h3>
        <p>{t.againSub}</p>
        <button type="button" className="vp-pill is-danger" onClick={onReset}>{t.againBtn}</button>
      </section>
    </div>
  )
}
