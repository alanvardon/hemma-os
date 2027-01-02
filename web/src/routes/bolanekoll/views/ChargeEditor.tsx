import { useState, type FormEvent } from 'react'
import FormField from '../../../components/FormField'
import { useMessages } from '../../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../../components/PanelParts'
import { chargeDates, interestOf, readEdit, type ChargeDraft, type ChargeEditError } from '../chargeEdit'
import { m as bk } from '../messages'
import { fmtMoney, kindLabel } from '../shared'
import type { MortgageFigures, PendingEntry } from '../useMortgageFigures'
import type { Payment } from '../../../lib/mortgage'

/** One proposed row as a form. Saving changes the proposal; approving is done from the rows. */
export default function ChargeEditor({ entry, figures, payments, onSave, onReset, onBack }: {
  entry: PendingEntry
  figures: MortgageFigures
  payments: Payment[]
  onSave: (draft: ChargeDraft) => void
  onReset: () => void
  onBack: () => void
}) {
  const t = useMessages(bk)
  const e = t.next.editor
  const { charge, kind } = entry
  const entries = figures.pendingEntries.filter(x => x.charge.loan_part_id === charge.loan_part_id)
  const interest = interestOf(charge, entries, payments)
  const dates = chargeDates(charge)
  const [form, setForm] = useState({ date: charge.next_date, amount: String(entry.amount).replace('.', ',') })
  const [error, setError] = useState<ChargeEditError | null>(null)
  const set = (patch: Partial<typeof form>) => { setForm(f => ({ ...f, ...patch })); setError(null) }

  function submit(event: FormEvent) {
    event.preventDefault()
    const result = readEdit(entry, interest, form)
    if ('error' in result) setError(result.error)
    else onSave(result.draft)
  }

  const message = error && {
    date: e.badDate(dates.first, dates.last),
    interest: e.badInterest,
    payment: e.badPayment(fmtMoney(interest)),
    amortization: e.badAmortization,
  }[error]
  return (
    <form className="charge-editor" onSubmit={submit} noValidate>
      <PanelHeader title={kindLabel(kind, t) + ', ' + figures.partNameById(charge.loan_part_id)} />
      <PanelBody>
        <div className="form-grid">
          <FormField label={t.common.amount}>
            <input type="text" inputMode="decimal" value={form.amount} aria-invalid={(error && error !== 'date') || undefined}
              onChange={event => set({ amount: event.target.value })} />
          </FormField>
          <FormField label={t.common.date}>
            <input type="date" min={dates.first} max={dates.last} value={form.date} aria-invalid={error === 'date' || undefined}
              onChange={event => set({ date: event.target.value })} />
          </FormField>
        </div>
        {message && <p className="dialog-error" role="alert">{message}</p>}
        {entries.length > 1 && <p className="panel-note">{kind === 'interest' && entries.some(x => x.kind === 'payment') ? e.sharedInterest : e.sharedDate}</p>}
      </PanelBody>
      <PanelFooter start={entry.edited && <button type="button" className="btn btn-ghost" onClick={onReset}>{e.reset}</button>}>
        <button type="button" className="btn btn-ghost" onClick={onBack}>{t.common.cancel}</button>
        <button type="submit" className="btn btn-primary">{t.common.save}</button>
      </PanelFooter>
    </form>
  )
}
