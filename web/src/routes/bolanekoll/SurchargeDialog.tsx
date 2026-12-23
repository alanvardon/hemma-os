import { useEffect, useRef, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import Segmented from '../../components/Segmented'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { Mortgage } from '../../lib/mortgage'
import { m, saveErrorText } from './messages'

type Choice = 'applies' | 'removed' | 'unknown'

const choiceFor = (stored: boolean | null | undefined): Choice =>
  stored === true ? 'applies' : stored === false ? 'removed' : 'unknown'

const valueFor: Record<Choice, boolean | null> = { applies: true, removed: false, unknown: null }

// Plan 202 — whether the bank still applies the stricter amortisation
// requirement to an agreement. `agreement` is the one the dialog was opened for
// (null = closed): the parent holds that snapshot, so a refresh or a change of
// active agreement cannot redirect the save or reset the choice.
export default function SurchargeDialog({ agreement, onSave, onClose, onLateError }: {
  agreement: Mortgage | null
  onSave: (mortgageId: string, value: boolean | null) => Promise<void>
  onClose: () => void
  /** The save failed after the dialog was closed, so it cannot show the error. */
  onLateError: (error: unknown) => void
}) {
  const t = useMessages(m)
  const { lang } = useLang()
  const s = t.surcharge
  const [choice, setChoice] = useState<Choice>('unknown')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Counts openings and closings, so a save that finishes late can tell that the
  // dialog has been closed, or opened again, since it started.
  const opening = useRef(0)

  // Opening never saves; it resets the form to the stored answer.
  useEffect(() => {
    opening.current += 1
    if (!agreement) return
    setChoice(choiceFor(agreement.income_surcharge))
    setSaving(false)
    setError(null)
  }, [agreement])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!agreement) return
    if (choice === choiceFor(agreement.income_surcharge)) {
      onClose()
      return
    }
    const mine = opening.current
    setSaving(true)
    setError(null)
    try {
      await onSave(agreement.id, valueFor[choice])
      if (opening.current === mine) onClose()
    } catch (err) {
      if (opening.current !== mine) {
        onLateError(err)
        return
      }
      // The dialog stays open with the choice intact and says what failed.
      setError(saveErrorText(err, lang))
      setSaving(false)
    }
  }

  return (
    <DialogShell open={agreement != null} onClose={onClose} className="bk-dialog" ariaLabel={s.title}>
      <form className="dialog-body" onSubmit={submit}>
        <h3 className="dialog-title">{s.title}</h3>

        <p className="form-hint">{s.text}</p>

        <div className="bankprofil-section">
          <Segmented<Choice>
            value={choice}
            ariaLabel={s.title}
            onChange={setChoice}
            options={[
              { v: 'applies', label: s.applies },
              { v: 'removed', label: s.removed },
              { v: 'unknown', label: s.unsure },
            ]}
          />
        </div>

        {error && <p className="dialog-error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t.common.saving : t.common.save}</button>
        </div>
      </form>
    </DialogShell>
  )
}
