import { Bell, ChevronRight } from 'lucide-react'
import { Lead } from '../../components/Explain'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { MonthEntry } from '../../lib/salary-year'
import { monthStatusText, monthTitle } from '../loner-labels'
import { m } from '../Loner.messages'
import MonthDetail, { type MonthTools } from './MonthDetail'
import { sentence } from './shared'
import type { ReminderSettings } from './useReminderSettings'

/** This month, and what still waits from the ones before it. */
export default function NowView({ entry, older, tools, reminder, explain, figure, onGuide, onOpenMonth, onSettings }: {
  /** Null when the months couldn't be read and nothing is sent in for this one. */
  entry: MonthEntry | null
  older: readonly MonthEntry[]
  tools: MonthTools
  reminder: ReminderSettings
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onOpenMonth: (entry: MonthEntry) => void
  onSettings: () => void
}) {
  const t = useMessages(m)
  const { lang } = useLang()
  const { settings, unknown } = reminder
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.now}</Lead>}
      {entry && <MonthDetail {...tools} entry={entry} explain={explain} figure={figure} />}
      {older.length > 0 && (
        <section>
          <div className="view-head"><h2>{t.month.older}</h2></div>
          <ul className="lines">
            {older.map((one) => {
              const status = one.row && tools.transfers.statusOf(one.row)
              return (
                <li key={one.key}>
                  <button type="button" className="line is-button" onClick={() => onOpenMonth(one)}>
                    <span className="lo-dot" aria-hidden="true" />
                    <span className="line-text">
                      <b>{monthTitle(one.view.month, lang)}</b>
                      <small>{one.row ? sentence(one.row, t.transfer) : t.month.waitingHint}</small>
                    </span>
                    <span className="lo-waits">{one.row ? (status?.kind === 'stale' ? t.confirm.confirmNew : t.confirm.awaiting) : monthStatusText(one.view, tools.who.nameOrYou, t.status)}</span>
                    <Icon icon={ChevronRight} size={18} className="line-chevron" />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onSettings}>
            <span className="view-round" aria-hidden="true"><Icon icon={Bell} size={20} className="lo-bell" /></span>
            <span className="line-text">
              <b>{t.menu.settings}</b>
              <small>{!settings ? '\u00a0' : unknown ? t.reminder.unknown : settings.enabled ? t.reminder.on(settings.send_day) : t.reminder.off}</small>
            </span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        </div>
      </section>
    </>
  )
}
