import type { ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { m } from '../Loner.messages'
import type { ReminderSettings } from './useReminderSettings'

/** Which emails there are, and when the reminder is sent. Each is saved as it is changed. */
export default function SettingsPanel({ open, onClose, reminder, toasts }: { open: boolean; onClose: () => void; reminder: ReminderSettings; toasts?: ReactNode }) {
  const messages = useMessages(m)
  const t = messages.reminder
  const { settings, unknown, change } = reminder
  const toggle = (key: 'enabled' | 'notify_partner' | 'email_results', title: string, text: string) => (
    <label className="lo-switch">
      <span><b>{title}</b><small>{text}</small></span>
      <input type="checkbox" role="switch" checked={settings?.[key] ?? false} disabled={!settings} onChange={(event) => void change({ [key]: event.target.checked })} />
    </label>
  )
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={messages.menu.settings} />
      <PanelBody>
        {unknown && <p className="view-note lo-notice" role="status">{t.unknown}</p>}
        <div aria-busy={!settings}>
          {toggle('enabled', t.title, t.sub)}
          <label className="lo-day">
            <span>{t.sendDay}</span>
            <select className="select" value={settings?.send_day ?? ''} disabled={!settings?.enabled} onChange={(event) => void change({ send_day: Number(event.target.value) })}>
              {!settings && <option value="">–</option>}
              {Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
            <span>{t.ofMonth}</span>
          </label>
          {toggle('notify_partner', t.notifyTitle, t.notifySub)}
          {toggle('email_results', t.resultsTitle, t.resultsSub)}
        </div>
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
