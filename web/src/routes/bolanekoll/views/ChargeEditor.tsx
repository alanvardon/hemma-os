import { useState, type FormEvent } from 'react'
import FormField from '../../../components/FormField'
import { useMessages } from '../../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../../components/PanelParts'
import { parseAmount, type ExpectedCharge, type Payment } from '../../../lib/mortgage'
import { chargeDates, draftOf, editedEntries, type ChargeDraft, type ChargeEditError, type ChargeEntry } from '../chargeEdit'
import { m as bk } from '../messages'
import { fmtMoney } from '../shared'

/** The proposal as a form: what is approved is what is in the fields. */
export default function ChargeEditor({ name, charge, entries, payments, onApprove, onCancel }: {
  name: string
  charge: ExpectedCharge
  entries: ChargeEntry[]
  payments: Payment[]
  onApprove: (entries: ChargeEntry[]) => void
  onCancel: () => void
}) {
  const t = useMessages(bk)
  const dates = chargeDates(charge)
  const e = t.next.editor
  const [draft, setDraft] = useState<ChargeDraft>(() => draftOf(charge, entries, payments))
  const [error, setError] = useState<ChargeEditError | null>(null)
  const has = (kind: ChargeEntry['kind']) => entries.some(x => x.kind === kind)
  const set = (key: keyof ChargeDraft, value: string) => { setDraft(d => ({ ...d, [key]: value })); setError(null) }
  const total = parseAmount(draft.interest) + parseAmount(draft.amortization.trim() || '0')

  function submit(event: FormEvent) {
    event.preventDefault()
    const result = editedEntries(entries, draft)
    if ('error' in result) setError(result.error)
    else onApprove(result.entries)
  }

  const field = (key: 'interest' | 'amortization', label: string) => (
    <FormField label={label}>
      <input type="text" inputMode="decimal" value={draft[key]} aria-invalid={error === key || undefined}
        onChange={event => set(key, event.target.value)} />
    </FormField>
  )
  return (
    <form className="charge-editor" onSubmit={submit} noValidate>
      <PanelHeader title={name} />
      <PanelBody>
        <p className="panel-note">{e.intro}</p>
        <div className="form-grid">
          <FormField label={t.common.date} wide>
            <input type="date" min={dates.first} max={dates.last} value={draft.date} aria-invalid={error === 'date' || undefined} onChange={event => set('date', event.target.value)} />
          </FormField>
          {has('interest') && field('interest', e.interest)}
          {(has('payment') || has('amortization')) && field('amortization', e.amortization)}
        </div>
        {has('payment') && Number.isFinite(total) && <p className="charge-editor-total">{e.total} <b>{fmtMoney(total)}</b></p>}
        {error && <p className="dialog-error" role="alert">{error === 'date' ? e.badDate(dates.first, dates.last) : e[error === 'interest' ? 'badInterest' : 'badAmortization']}</p>}
      </PanelBody>
      <PanelFooter>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>{t.common.cancel}</button>
        <button type="submit" className="btn btn-primary">{t.ledger.approvePart(name)}</button>
      </PanelFooter>
    </form>
  )
}
