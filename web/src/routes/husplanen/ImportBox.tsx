// A box to paste a copied plan in. Calls `onImport` with a valid plan and says
// why otherwise. On the empty page, and in "Copies of the plan".

import { useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import type { PlanV2 } from '../../lib/husplanen/plan'
import { parsePlanText } from './importPlan'
import { m } from './messages'

export default function ImportBox({ onImport, id = 'vp-import' }: { onImport: (plan: PlanV2) => void; id?: string }) {
  const t = useMessages(m).save
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  function load() {
    const r = parsePlanText(text, t)
    if (!r.ok) {
      setMsg(r.message)
      return
    }
    setMsg('')
    setText('')
    onImport(r.plan)
  }
  return (
    <div className="vp-import">
      <label htmlFor={id}>{t.paste}</label>
      <textarea id={id} rows={3} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="vp-pill" onClick={load}>{t.load}</button>
      <p className="vp-msg" role="status">{msg}</p>
    </div>
  )
}
