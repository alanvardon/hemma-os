import { useState } from 'react'
import { demoMode, setDemoMode } from '../lib/demo/mode'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

/** The switch for demo mode in the household dialog. Changing it reloads the app.
 *  Turning it off asks first, like DemoBanner: it shows the real figures. */
export default function DemoSection() {
  const all = useMessages(m)
  const t = all.demo
  const [asking, setAsking] = useState(false)
  const [failed, setFailed] = useState(false)

  function change(on: boolean) {
    try { setDemoMode(on) } catch { setFailed(true) }
  }

  return (
    <section className="hh-section">
      <p className="const-group-title">{t.title}</p>
      <label className="hh-demo-row">
        <span>{t.toggle}</span>
        <input
          type="checkbox" role="switch" checked={demoMode && !asking} aria-describedby="hh-demo-note"
          onChange={() => { if (demoMode) setAsking(!asking); else change(true) }}
        />
      </label>
      <p className="modal-note hh-demo-note" id="hh-demo-note">{t.note}</p>
      {asking && (
        <div className="hh-demo-confirm" role="group" aria-label={t.exitTitle}>
          <p className="modal-note">{t.exitMessage}</p>
          <button type="button" className="btn btn-primary" onClick={() => change(false)}>{t.exitConfirm}</button>
          <button type="button" className="btn btn-ghost" onClick={() => setAsking(false)}>{all.common.cancel}</button>
        </div>
      )}
      {failed && <p className="auth-error hh-error" role="alert">{t.failed}</p>}
    </section>
  )
}
