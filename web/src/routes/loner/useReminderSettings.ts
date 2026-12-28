import { useEffect, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import * as settingsStore from '../../lib/salary-reminder-settings-store'
import type { SalaryReminderSettings } from '../../lib/salary-reminder-settings-store'
import { m } from '../Loner.messages'

/** When the reminder is sent and which emails there are. Null until it is read;
 *  `unknown` when that failed and these are only the usual ones. */
export function useReminderSettings(showToast: (text: string) => void) {
  const t = useMessages(m).msg
  const [now, setNow] = useState<{ settings: SalaryReminderSettings; unknown: boolean } | null>(null)
  useEffect(() => { void settingsStore.loadSalaryReminderSettings().then(setNow) }, [])
  async function change(patch: Partial<SalaryReminderSettings>) {
    if (!now) return
    const before = now
    const settings = { ...now.settings, ...patch }
    setNow({ settings, unknown: false })
    try {
      await settingsStore.saveSalaryReminderSettings(settings)
    } catch {
      setNow(before)
      showToast('notify_partner' in patch || 'email_results' in patch ? t.settingSaveFailed : t.reminderSaveFailed)
    }
  }
  return { settings: now?.settings ?? null, unknown: now?.unknown ?? false, change }
}
export type ReminderSettings = ReturnType<typeof useReminderSettings>
