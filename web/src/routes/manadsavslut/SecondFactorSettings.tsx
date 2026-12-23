import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import type { useSecondFactorSettings } from './useSecondFactorSettings'

/** The "Extra kod för bankköp" part of the settings. Its setup dialog has a form
    of its own, so SettingsDialog renders that one outside its form. */
export default function SecondFactorSettings({ status, busy, error, retry, start, stop }: ReturnType<typeof useSecondFactorSettings>) {
  const t = useMessages(m).secondFactor
  const label = busy === 'checking' ? t.checking : busy === 'preparing' ? t.preparing : busy === 'turningOff' ? t.turningOff
    : status === 'unknown' ? t.retry : status === 'on' ? t.turnOff : t.turnOn
  const problem = error || (status === 'unknown' && busy === null ? t.checkFailed : '')
  return (
    <div className="form-field form-wide">
      <span>{t.label}</span>
      <div className="ma-code-row">
        {status !== 'unknown' && (
          <span className="ma-code-state" role="status">{status === 'checking' ? t.checking : status === 'on' ? t.isOn : t.isOff}</span>
        )}
        {status !== 'checking' && (
          // Not `disabled` while it works: it would lose the focus, and the dialogs
          // could not give it back.
          <button type="button" className={'btn btn-ghost' + (status === 'on' ? ' btn-danger' : '')} aria-busy={busy !== null} aria-disabled={busy !== null}
            onClick={() => void (status === 'unknown' ? retry : status === 'on' ? stop : start)()}>
            {label}
          </button>
        )}
      </div>
      {problem && <p className="form-error" role="alert">{problem}</p>}
      <p className="config-note">{t.note}</p>
    </div>
  )
}
