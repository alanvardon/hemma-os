import { useEffect, useState, type ReactNode } from 'react'
import { Pencil, X } from 'lucide-react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Icon from '../../components/Icon'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { useConfirm } from '../../components/useConfirm'
import { makeLoanPart, parseAmount, todayISO, derivedRate, ratePeriodStatus } from '../../lib/mortgage'
import type { LoanPart, RatePeriod, Payment } from '../../lib/mortgage'
import { fmtPct } from './shared'
import { ratePeriodStatusLabel } from './ratePeriodCopy'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

interface PartDlgProps {
  open: boolean; id: string | null; parts: LoanPart[]; periods: RatePeriod[]; payments: Payment[]
  onSave: (data: Omit<LoanPart, 'id' | 'created_at'>) => void
  onDelete: (id: string) => void; onClose: () => void
  // Plan 127 §2 — the rate-history list no longer owns a nested PeriodDialog.
  // Choosing "edit" (a real periodId) or "+ Lägg till ränteperiod" (null,
  // meaning create) both hand off to the ONE standalone dialog the caller
  // mounts, so a correction and a fresh "Ny räntesats" never stack two
  // dialogs on screen.
  onEditPeriod: (partId: string, periodId: string | null) => void
  onDeletePeriod: (id: string) => void
  /** The page's messages. This dialog stays open after a deleted rate period, and only what is inside it can be used. */
  toasts?: ReactNode
}
export default function PartDialog({ open, id, parts, periods, payments, onSave, onDelete, onClose, onEditPeriod, onDeletePeriod, toasts }: PartDlgProps) {
  const confirm = useConfirm()
  const t = useMessages(m)
  const c = t.common, d = t.partDlg
  const rec = id ? parts.find(p => p.id === id) : null
  const [form, setForm] = useState({ label: '', loan_number: '', start_balance: '', start_date: '', planned_amortization: '', planned_amortization_start: '' })
  useEffect(() => {
    if (open) setForm({
      label: rec?.label || '', loan_number: rec?.loan_number || '',
      start_balance: rec?.start_balance ? String(rec.start_balance) : '', start_date: rec?.start_date || todayISO(),
      planned_amortization: rec?.planned_amortization != null ? String(rec.planned_amortization) : '',
      planned_amortization_start: rec?.planned_amortization_start || '',
    })
  }, [open, id]) // eslint-disable-line react-hooks/exhaustive-deps
  const myPeriods = periods.filter(p => p.loan_part_id === id).sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
  const set = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }))
  function submit(e: React.FormEvent) {
    e.preventDefault()
    onSave(makeLoanPart({
      label: form.label.trim() || t.defaults.loanPart, loan_number: form.loan_number.trim(),
      start_balance: form.start_balance.trim() === '' ? 0 : parseAmount(form.start_balance), start_date: form.start_date.trim(),
      // Plan 105 — an empty declared amortering means "detect from history"; the
      // normaliser turns '' into null. A "Gäller från" without an amount is inert.
      planned_amortization: form.planned_amortization.trim() === '' ? null : parseAmount(form.planned_amortization),
      planned_amortization_start: form.planned_amortization_start.trim() || null,
    }))
  }
  const der = id && rec ? derivedRate(rec, payments) : null
  return (
    <DialogShell variant="panel" open={open} onClose={onClose} className="bk-dialog">
      <form onSubmit={submit}>
        <PanelHeader title={id ? d.edit : d.add} />
        <PanelBody>
          <div className="form-grid">
            <FormField label={d.label} wide><input type="text" placeholder={d.labelPlaceholder} value={form.label} onChange={e => set('label', e.target.value)} /></FormField>
            <FormField label={d.loanNo}><input type="text" placeholder={d.loanNoPlaceholder} value={form.loan_number} onChange={e => set('loan_number', e.target.value)} /></FormField>
            <FormField label={d.startBalance}><input type="text" inputMode="decimal" placeholder="0" value={form.start_balance} onChange={e => set('start_balance', e.target.value)} /></FormField>
            <FormField label={d.asOf}><input type="date" value={form.start_date} onChange={e => set('start_date', e.target.value)} /></FormField>
            <FormField label={d.planned}><input type="text" inputMode="decimal" placeholder={d.plannedPlaceholder} value={form.planned_amortization} onChange={e => set('planned_amortization', e.target.value)} /></FormField>
            <FormField label={d.plannedFrom}><input type="date" value={form.planned_amortization_start} onChange={e => set('planned_amortization_start', e.target.value)} /></FormField>
          </div>
          <p className="form-hint">{d.hintBalance}</p>
          <p className="form-hint">{d.hintPlanned}</p>
          {id && (
            <div className="rate-history">
              <div className="rate-history-head">
                <span>{d.periods}</span>
                <span className="rate-derived">{der != null ? d.derived(fmtPct(der)) : ''}</span>
              </div>
              {myPeriods.length ? (
                <ul className="rate-list">
                  {myPeriods.map(r => {
                    const bunden = r.rate_type === 'bunden'
                    // Plan 127 §5 — an open-ended period has no real end date to
                    // show, so the placeholder is the actual Swedish status
                    // (Aktuell/Kommande) instead of the old "nu · now" stand-in.
                    // A period WITH an end date already communicates via that
                    // date and keeps showing it verbatim.
                    const openEndedStatus = r.end_date ? null : ratePeriodStatusLabel(ratePeriodStatus(r, todayISO()), t)
                    return (
                      <li key={r.id}>
                        <span className="rate-when">{r.start_date || '—'} → {r.end_date || openEndedStatus}</span>
                        <span className="rate-pct">{r.rate != null ? fmtPct(r.rate) : '—'}</span>
                        <span className={'rate-type' + (bunden ? ' is-bunden' : '')}>{bunden ? t.rateTypeCap.bunden : t.rateTypeCap.rörlig}</span>
                        <span className="rate-acts">
                          <button type="button" className="icon-btn" title={c.edit} aria-label={c.edit} onClick={() => onEditPeriod(id!, r.id)}><Icon icon={Pencil} /></button>
                          <button type="button" className="icon-btn" title={c.delete} aria-label={c.delete} onClick={() => onDeletePeriod(r.id)}><Icon icon={X} /></button>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              ) : <ul className="rate-list"><li className="rate-empty">{d.noPeriods}</li></ul>}
              <button type="button" className="btn btn-ghost" id="p-rate-add" onClick={() => onEditPeriod(id!, null)}>{d.addPeriod}</button>
            </div>
          )}
        </PanelBody>
        <PanelFooter start={id && <button type="button" className="btn btn-ghost btn-danger" onClick={async () => { if (await confirm({ title: c.deletePartTitle, message: c.deletePartMessage })) onDelete(id) }}>{c.delete}</button>}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{c.cancel}</button>
          <button type="submit" className="btn btn-primary">{d.save}</button>
        </PanelFooter>
      </form>
      {toasts}
    </DialogShell>
  )
}
